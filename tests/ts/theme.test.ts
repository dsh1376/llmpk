import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { detectTheme, parseBackground } from "../../src/tui/background.ts";
import { BACKGROUNDS, contrast, resolveInk, type Theme, type Tone } from "../../src/tui/theme.ts";

const LIGHT = "\x1b]11;rgb:ffff/ffff/ffff\x07";
const DA1 = "\x1b[?62;4c";

describe("parseBackground", () => {
  test.each<[string, Theme | undefined]>([
    ["\x1b]11;rgb:ffff/ffff/ffff\x07", "light"],
    ["\x1b]11;rgb:0000/0000/0000\x1b\\", "dark"],
    ["\x1b]11;rgb:FDFD/F6F6/E3E3\x1b\\", "light"],
    ["\x1b]11;rgb:28/2c/34\x07", "dark"],
    ["\x1b]11;rgb:f/f/f\x07", "light"],
    ["\x1b]11;rgb:fff/fff/fff\x07", "light"],
    // Channels scale by their own digit count: 00ff is near zero, ff is full.
    ["\x1b]11;rgb:00ff/00ff/00ff\x07", "dark"],
    ["\x1b]11;rgba:ffff/ffff/ffff/8000\x07", "light"],
    // Luminance 0.175 and 0.184, on either side of the equal contrast point.
    ["\x1b]11;rgb:74/74/74\x07", "dark"],
    ["\x1b]11;rgb:77/77/77\x07", "light"],
    // Saturated blue is dark and green is light at the same channel value.
    ["\x1b]11;rgb:00/00/ff\x07", "dark"],
    ["\x1b]11;rgb:00/ff/00\x07", "light"],
    ["\x1b]11;rgb:ffff/ffff/ffff", undefined],
    ["\x1b]11;rgb:ffff/ffff\x07", undefined],
    ["\x1b]11;rgb:fffff/0/0\x07", undefined],
    ["\x1b]10;rgb:ffff/ffff/ffff\x07", undefined],
    ["\x1b[?62;4c", undefined],
    ["", undefined],
  ])("%j is %p", (reply, theme) => {
    expect(parseBackground(reply)).toBe(theme);
  });
});

class Input extends PassThrough {
  isTTY = true;
  isRaw = false;
  modes: boolean[] = [];
  setRawMode(mode: boolean) {
    this.isRaw = mode;
    this.modes.push(mode);
    return this;
  }
  ref() {}
  unref() {}
}
function terminal() {
  const stdin = new Input();
  const stdout = Object.assign(new PassThrough(), { isTTY: true });
  const query = () => (stdout.read() ?? "").toString();
  const detect = (timeout: number) =>
    detectTheme(
      stdin as unknown as NodeJS.ReadStream,
      stdout as unknown as NodeJS.WriteStream,
      timeout,
    );
  const listeners = () => stdin.eventNames().map((name) => [name, stdin.listenerCount(name)]);
  // Read the way Ink does and keep every chunk that would reach its parser.
  const attach = () => {
    const chunks: string[] = [];
    stdin.setEncoding("utf8");
    stdin.on("readable", () => {
      for (let chunk = stdin.read(); chunk !== null; chunk = stdin.read()) chunks.push(chunk);
    });
    return chunks;
  };
  return { stdin, stdout, query, detect, listeners, attach };
}

describe("detectTheme", () => {
  test("reads a split reply, consumes it and restores the stream", async () => {
    const { stdin, query, detect, listeners, attach } = terminal();
    const before = listeners();
    const theme = detect(5000);
    expect(stdin.isRaw).toBe(true);
    expect(query()).toBe("\x1b]11;?\x07\x1b[c");
    for (const chunk of ["\x1b", "]11;rgb:ff", "ff/ffff/ffff\x1b", "\\\x1b[?6", "2;4c"]) {
      stdin.write(chunk);
      await Bun.sleep(1);
    }
    expect(await theme).toBe("light");
    expect(stdin.modes).toEqual([true, false]);
    expect(listeners()).toEqual(before);
    const chunks = attach();
    stdin.write("q");
    await Bun.sleep(5);
    expect(chunks.join("")).toBe("q");
  });
  test("a device attributes reply alone ends the wait as dark", async () => {
    const { stdin, detect } = terminal();
    const theme = detect(60_000);
    stdin.write(DA1);
    expect(await theme).toBe("dark");
    expect(stdin.isRaw).toBe(false);
    // Nothing more can arrive, so no filter stays in front of the app.
    expect(Object.hasOwn(stdin, "read")).toBe(false);
  });
  test("silence is dark and keeps a raw mode that was already on", async () => {
    const { stdin, detect, listeners } = terminal();
    const before = listeners();
    stdin.isRaw = true;
    expect(await detect(10)).toBe("dark");
    expect(stdin.isRaw).toBe(true);
    expect(listeners()).toEqual(before);
  });
  test("a stream that is not a terminal gets no query", async () => {
    for (const end of ["stdin", "stdout"] as const) {
      const streams = terminal();
      streams[end].isTTY = false;
      expect(await streams.detect(60_000)).toBe("dark");
      expect(streams.query()).toBe("");
      expect(streams.stdin.modes).toEqual([]);
    }
  });
  test("keys typed during the wait, Ctrl-C included, reach the app", async () => {
    const { stdin, detect, attach } = terminal();
    const theme = detect(5000);
    stdin.write("j\x03");
    await Bun.sleep(1);
    stdin.write(`${LIGHT}k${DA1}`);
    expect(await theme).toBe("light");
    const chunks = attach();
    await Bun.sleep(5);
    expect(chunks.join("")).toBe("j\x03k");
  });
  test("Escape pressed during a silent wait reaches the app", async () => {
    const { stdin, detect, attach } = terminal();
    const theme = detect(10);
    stdin.write("\x1b");
    await theme;
    const chunks = attach();
    await Bun.sleep(100);
    expect(chunks.join("")).toBe("\x1b");
  });
  test.each([
    ["whole", [LIGHT + DA1]],
    ["split", ["\x1b", "]11;rgb:ffff/ff", "ff/ffff\x1b", "\\", "\x1b[?62", ";4c"]],
  ])("a late %s reply never reaches the app", async (_, late) => {
    const { stdin, detect, attach } = terminal();
    expect(await detect(5)).toBe("dark");
    const chunks = attach();
    stdin.write("a");
    for (const chunk of late) {
      stdin.write(chunk);
      await Bun.sleep(1);
    }
    stdin.write("b");
    await Bun.sleep(5);
    expect(chunks.join("")).toBe("ab");
  });
  test("a reply cut off by the timeout is still consumed", async () => {
    const { stdin, detect, attach } = terminal();
    const theme = detect(10);
    stdin.write(LIGHT.slice(0, 12));
    expect(await theme).toBe("dark");
    const chunks = attach();
    // Longer than any key flush delay.
    await Bun.sleep(100);
    stdin.write(`${LIGHT.slice(12)}${DA1}q`);
    await Bun.sleep(5);
    expect(chunks.join("")).toBe("q");
  });
  test("an unanswered query does not hold back keys", async () => {
    const { stdin, detect, attach } = terminal();
    await detect(5);
    const chunks = attach();
    for (const key of ["\x1b", "\x1b[A", "\x1b]", "\x1b[<0;5;5M", "\x1b[?0u"]) {
      chunks.length = 0;
      stdin.write(key);
      await Bun.sleep(60);
      expect(chunks.join("")).toBe(key);
    }
  });
});

describe("resolveInk", () => {
  const themes: Theme[] = ["dark", "light"];
  const text: Tone[] = ["text", "strong", "muted", "good", "warn", "info", "error"];
  test.each(themes)("%s tones are readable", (theme) => {
    for (const background of BACKGROUNDS[theme])
      for (const tone of text)
        expect(contrast(resolveInk(tone, theme), background)).toBeGreaterThanOrEqual(4.5);
    const pairs: [Tone, Tone][] = [
      ["onTab", "tab"],
      ["strong", "selected"],
      ["muted", "selected"],
    ];
    for (const [front, back] of pairs)
      expect(contrast(resolveInk(front, theme), resolveInk(back, theme))).toBeGreaterThanOrEqual(
        4.5,
      );
  });
  test.each(themes)("grays without a %s value become the text color", (theme) => {
    for (const dark of ["#000000", "#0a0a0a", "#808080", "#ffffff"])
      expect(resolveInk({ dark }, theme)).toBe(resolveInk("text", theme));
  });
  test.each(themes)("saturated dark colors reach 3:1 on %s backgrounds", (theme) => {
    for (const dark of ["#1521a9", "#2243e6", "#023c3e"])
      for (const background of BACKGROUNDS[theme])
        expect(contrast(resolveInk({ dark }, theme), background)).toBeGreaterThanOrEqual(3);
  });
  test("a swatch with its own light value keeps its gray", () => {
    const swatch = { dark: "#b8b8b8", light: "#555555" };
    expect(resolveInk(swatch, "dark")).toBe("#b8b8b8");
    expect(resolveInk(swatch, "light")).toBe("#555555");
  });
});
