import { contrast, type Theme } from "./theme.ts";

/** Ask for the background color, then for device attributes, which every terminal answers. */
const QUERY = "\x1b]11;?\x07\x1b[c";
const COLOR_REPLY = "\\x1b\\]11;[^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)";
const REPLY = new RegExp(`${COLOR_REPLY}|\\x1b\\[\\?[\\d;]*c`, "g");
/** The start of either reply at the end of a chunk. */
const PARTIAL =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Terminal replies start with ESC.
  /\x1b(?:\](?:1(?:1(?:;(?:[\da-frgb:/]{0,32}\x1b?)?)?)?)?|\[(?:\?[\d;]*)?)?$/i;
/** A held ESC, ESC [ or ESC ] can also be a key, so it is released after this delay. */
const KEY_DELAY = 20;
const isKey = (held: string) => held.length > 0 && held.length <= 2;

/** Parse an OSC 11 reply. Light means black text contrasts better than white text. */
export function parseBackground(reply: string): Theme | undefined {
  const match =
    // biome-ignore lint/suspicious/noControlCharactersInRegex: OSC 11 starts and ends with controls.
    /^\x1b\]11;(?:rgb:([\da-f/]+)|rgba:([\da-f/]+)\/[\da-f]{1,4})(?:\x07|\x1b\\)$/i.exec(reply);
  const channels = (match?.[1] ?? match?.[2] ?? "").split("/");
  if (channels.length !== 3 || channels.some((channel) => !/^[\da-f]{1,4}$/i.test(channel)))
    return undefined;
  const hex = `#${channels
    .map((channel) =>
      Math.round((Number.parseInt(channel, 16) / (16 ** channel.length - 1)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
  return contrast(hex, "#000000") > contrast(hex, "#ffffff") ? "light" : "dark";
}

/** Separates the two replies from typed input, across chunk boundaries. */
class Replies {
  theme: Theme | undefined;
  /** Terminals answer in order, so nothing follows the device attributes. */
  done = false;
  held = "";
  /** Take a chunk and return the part that is not a reply. */
  push(chunk: string): string {
    const rest = (this.held + chunk).replace(REPLY, (reply) => {
      if (reply.endsWith("c")) this.done = true;
      else this.theme = parseBackground(reply);
      return "";
    });
    this.held = PARTIAL.exec(rest)?.[0] ?? "";
    return rest.slice(0, rest.length - this.held.length);
  }
  release(): string {
    const held = this.held;
    this.held = "";
    return held;
  }
}

/**
 * Drop replies that arrive while Ink reads `stdin`. Ink splits an OSC reply into keys and text:
 * it can switch boards, type into the filter, or quit when the final ESC arrives alone.
 */
function dropLateReplies(stdin: NodeJS.ReadStream, replies: Replies) {
  const read = stdin.read;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let released = "";
  stdin.read = (size?: number) => {
    // Node calls read(0) to start a read; it carries no data.
    if (size === 0) return read.call(stdin, size);
    clearTimeout(timer);
    for (;;) {
      const chunk: string | null = read.call(stdin, size);
      if (chunk === null) break;
      const key = released;
      released = "";
      const input = key + replies.push(chunk.slice(key.length));
      if (replies.done) {
        stdin.read = read;
        return input + replies.release() || read.call(stdin, size);
      }
      if (input) return input;
    }
    if (isKey(replies.held))
      timer = setTimeout(() => {
        released = replies.release();
        stdin.unshift(released);
      }, KEY_DELAY);
    return null;
  };
}

/** Ask the terminal for its background. No answer within `timeout` milliseconds means dark. */
export function detectTheme(
  stdin: NodeJS.ReadStream,
  stdout: NodeJS.WriteStream,
  timeout = 200,
): Promise<Theme> {
  if (!stdin.isTTY || !stdout.isTTY) return Promise.resolve("dark");
  return new Promise((resolve) => {
    const raw = stdin.isRaw;
    const replies = new Replies();
    let typed = "";
    const finish = () => {
      clearTimeout(timer);
      stdin.off("readable", onReadable);
      stdin.setRawMode(raw);
      stdin.unref();
      if (replies.done || isKey(replies.held)) typed += replies.release();
      // Keys typed during the wait, Ctrl-C included, go to the app.
      if (typed) stdin.unshift(typed);
      if (!replies.done) dropLateReplies(stdin, replies);
      resolve(replies.theme ?? "dark");
    };
    const onReadable = () => {
      for (let chunk = stdin.read(); chunk !== null; chunk = stdin.read())
        typed += replies.push(chunk);
      if (replies.done) finish();
    };
    const timer = setTimeout(finish, timeout);
    // Raw mode comes first, so the terminal does not echo the reply.
    stdin.setEncoding("utf8");
    stdin.ref();
    stdin.setRawMode(true);
    stdin.on("readable", onReadable);
    stdout.write(QUERY);
  });
}
