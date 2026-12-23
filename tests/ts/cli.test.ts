import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { sourceUrl } from "../../src/data/aa.ts";
import { boardById, DIRECTORY } from "../../src/directory.ts";
import { BOARDS, type Board } from "../../src/model.ts";
import { resolveInk, type Theme, type Tone } from "../../src/tui/theme.ts";

function cli(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, "run", "src/cli.tsx", ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode,
    output: result.stdout.toString(),
    error: result.stderr.toString(),
  };
}

// These tests start real processes, which can be slow on a shared machine.
setDefaultTimeout(30_000);

/** Poll until the condition holds or 10 seconds pass; the caller asserts the result. */
async function until(condition: () => boolean) {
  const deadline = performance.now() + 10_000;
  while (!condition() && performance.now() < deadline) await Bun.sleep(10);
}

// Project Ink's cursor and erase sequences onto cells to check the visible frame.
class Viewport {
  x = 0;
  y = 0;
  pending = "";
  cells: string[][];
  constructor(
    public width: number,
    public height: number,
  ) {
    this.cells = Array.from({ length: height }, () => Array<string>(width).fill(" "));
  }
  resize(width: number, height: number) {
    this.cells = Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x) => this.cells[y]?.[x] ?? " "),
    );
    this.width = width;
    this.height = height;
    this.x = Math.min(this.x, width - 1);
    this.y = Math.min(this.y, height - 1);
  }
  linefeed() {
    if (++this.y === this.height) {
      this.cells.shift();
      this.cells.push(Array<string>(this.width).fill(" "));
      this.y--;
    }
  }
  write(chunk: string) {
    const input = this.pending + chunk;
    this.pending = "";
    for (let i = 0; i < input.length; ) {
      if (input[i] === "\x1b") {
        const match = /^\[([\d;?]*)([A-Za-z])/u.exec(input.slice(i + 1));
        if (!match) {
          this.pending = input.slice(i);
          break;
        }
        i += match[0].length + 1;
        const args = (match[1] ?? "").replace("?", "").split(";").map(Number);
        const n = args[0] || 1;
        const command = match[2] ?? "";
        if (!"ABCDEFGHfJKmhl".includes(command))
          throw new Error(`unsupported terminal sequence: ${JSON.stringify(match[0])}`);
        if (command === "A") this.y = Math.max(0, this.y - n);
        if (command === "B" || command === "E") this.y = Math.min(this.height - 1, this.y + n);
        if (command === "C") this.x = Math.min(this.width - 1, this.x + n);
        if (command === "D") this.x = Math.max(0, this.x - n);
        if (command === "E" || command === "F") this.x = 0;
        if (command === "F") this.y = Math.max(0, this.y - n);
        if (command === "G") this.x = Math.min(this.width - 1, n - 1);
        if (command === "H" || command === "f") {
          this.y = Math.min(this.height - 1, n - 1);
          this.x = Math.min(this.width - 1, (args[1] || 1) - 1);
        }
        if (command === "J" && args[0] === 2) for (const line of this.cells) line.fill(" ");
        if (command === "J" && args[0] === 0) {
          this.cells[this.y]?.fill(" ", Math.min(this.x, this.width - 1));
          for (let y = this.y + 1; y < this.height; y++) this.cells[y]?.fill(" ");
        }
        if (command === "K")
          this.cells[this.y]?.fill(" ", args[0] === 2 ? 0 : Math.min(this.x, this.width - 1));
        if (!"mhl".includes(command)) this.x = Math.min(this.x, this.width - 1);
        continue;
      }
      const character = String.fromCodePoint(input.codePointAt(i) ?? 0);
      i += character.length;
      if (character === "\r") {
        this.x = 0;
        continue;
      }
      if (character === "\n") {
        this.linefeed();
        continue;
      }
      const width = Bun.stringWidth(character);
      if (!width) continue;
      if (this.x + width > this.width) {
        this.x = 0;
        this.linefeed();
      }
      const line = this.cells[this.y];
      if (!line) throw new Error(`terminal row out of bounds: ${this.y}`);
      line[this.x] = character;
      for (let offset = 1; offset < width; offset++) line[this.x + offset] = "";
      this.x += width;
    }
  }
  lines() {
    return this.cells.map((line) => line.join("").trimEnd());
  }
}

test("interactive resize repaints displaced rows without keyboard input", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-resize-test-"));
  const viewport = new Viewport(160, 24);
  const decoder = new TextDecoder();
  let received = 0;
  let lastData = 0;
  const terminal = new Bun.Terminal({
    cols: 160,
    rows: 24,
    data(_, data) {
      received += data.byteLength;
      lastData = performance.now();
      viewport.write(decoder.decode(data, { stream: true }));
    },
  });
  const child = Bun.spawn(
    [process.execPath, "run", resolve("src/cli.tsx"), "--demo", "--no-mouse", "--theme", "dark"],
    {
      cwd: directory,
      terminal,
      env: {
        ...process.env,
        CI: "false",
        CONTINUOUS_INTEGRATION: "false",
        TERM: "xterm-256color",
        NO_COLOR: "1",
        FORCE_COLOR: "0",
        XDG_CACHE_HOME: join(directory, "cache"),
      },
    },
  );
  /** Output can pause before the frame is complete, so wait for the frame and then for quiet. */
  const checkFrame = async (width: number, height: number, previous: number) => {
    const snapshot = cli("--demo", "--snapshot", "--width", `${width}`, "--height", `${height}`);
    expect(snapshot.code).toBe(0);
    const frame = stripVTControlCharacters(snapshot.output)
      .trimEnd()
      .split("\n")
      .map((line) => line.trimEnd());
    await until(
      () =>
        received > previous &&
        performance.now() - lastData > 100 &&
        Bun.deepEquals(viewport.lines(), frame),
    );
    expect(received).toBeGreaterThan(previous);
    expect(viewport.pending).toBe("");
    expect(viewport.lines()).toEqual(frame);
  };
  try {
    await checkFrame(160, 24, 0);
    for (const [width, height] of [
      [80, 24],
      [36, 8],
      [160, 40],
      [160, 24],
    ] as const) {
      const previous = received;
      viewport.resize(width, height);
      terminal.resize(width, height);
      // The private PTY has no foreground process group to receive the resize signal.
      child.kill("SIGWINCH");
      await checkFrame(width, height, previous);
    }
    terminal.write("q");
    expect(await child.exited).toBe(0);
  } finally {
    child.kill();
    await child.exited;
    terminal.close();
    await rm(directory, { recursive: true, force: true });
  }
});

const QUERY = "\x1b]11;?\x07\x1b[c";
/** Run the app in a private terminal, collecting its raw output. */
async function launch(onOutput?: (terminal: Bun.Terminal, output: string) => void) {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-theme-test-"));
  const decoder = new TextDecoder();
  const app = { output: "", lastData: 0 };
  const terminal = new Bun.Terminal({
    cols: 100,
    rows: 24,
    data(terminal, data) {
      app.output += decoder.decode(data, { stream: true });
      app.lastData = performance.now();
      onOutput?.(terminal, app.output);
    },
  });
  const { NO_COLOR: _, ...env } = process.env;
  const child = Bun.spawn(
    [process.execPath, "run", resolve("src/cli.tsx"), "--demo", "--no-mouse"],
    {
      cwd: directory,
      terminal,
      env: {
        ...env,
        CI: "false",
        CONTINUOUS_INTEGRATION: "false",
        TERM: "xterm-256color",
        FORCE_COLOR: "3",
        XDG_CACHE_HOME: join(directory, "cache"),
      },
    },
  );
  return {
    app,
    child,
    terminal,
    /** Wait for the footer, which ends the first frame, then for output to stop. */
    async ready() {
      const drawn = () => stripVTControlCharacters(app.output).includes("? help");
      await until(() => drawn() && performance.now() - app.lastData > 100);
      if (!drawn()) throw new Error(`app did not start: ${JSON.stringify(app.output)}`);
    },
    async close() {
      child.kill();
      await child.exited;
      terminal.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("a light terminal background selects the light palette", async () => {
  let answered = false;
  const session = await launch((terminal, output) => {
    if (answered || !output.includes(QUERY)) return;
    answered = true;
    terminal.write("\x1b]11;rgb:ffff/ff");
    setTimeout(() => terminal.write("ff/ffff\x1b\\\x1b[?62;4c"), 20);
  });
  try {
    await session.ready();
    const tones: Tone[] = ["text", "muted", "rule", "selected", "tab"];
    const used = (theme: Theme) =>
      tones.filter((tone) => {
        const [r, g, b] = Buffer.from(resolveInk(tone, theme).slice(1), "hex");
        return session.app.output.includes(`8;2;${r};${g};${b}m`);
      });
    expect(answered).toBe(true);
    expect(session.app.output).not.toContain("rgb:");
    expect(used("light")).not.toEqual([]);
    expect(used("dark")).toEqual([]);
    session.terminal.write("q");
    expect(await session.child.exited).toBe(0);
  } finally {
    await session.close();
  }
});

test("a background reply after the timeout does not type into the filter or quit", async () => {
  const session = await launch();
  try {
    await session.ready();
    expect(session.app.output).toContain(QUERY);
    session.terminal.write("/");
    await Bun.sleep(100);
    // A lone ESC that Ink flushes as the Escape key would leave the filter and then quit.
    for (const chunk of ["\x1b]11;rgb:ffff/ff", "ff/ffff\x1b", "\\\x1b[?62;4c"]) {
      session.terminal.write(chunk);
      await Bun.sleep(60);
    }
    session.terminal.write("zq");
    await until(() => stripVTControlCharacters(session.app.output).includes("zq"));
    expect(session.app.output).not.toContain("rgb:");
    expect(stripVTControlCharacters(session.app.output)).toContain("zq");
    expect(session.child.exitCode).toBeNull();
    session.terminal.write("\x03");
    expect(await session.child.exited).toBe(0);
  } finally {
    await session.close();
  }
});

test("Ctrl-C while the background query waits exits cleanly", async () => {
  let interrupted = false;
  const session = await launch((terminal, output) => {
    if (interrupted || !output.includes(QUERY)) return;
    interrupted = true;
    terminal.write("\x03");
  });
  try {
    expect(await session.child.exited).toBe(0);
    expect(interrupted).toBe(true);
    expect(session.app.output).toContain("\x1b[?1049l");
  } finally {
    await session.close();
  }
});

test("CLI offers terminal-free help, version and fixture snapshots", () => {
  expect(cli("--version")).toEqual({ code: 0, output: "0.8.0\n", error: "" });
  expect(cli("--help").output).toContain("--no-mouse");
  const snapshot = cli(
    "--demo",
    "--snapshot",
    "--board",
    "resets",
    "--width",
    "36",
    "--height",
    "8",
  );
  expect(snapshot.code).toBe(0);
  expect(snapshot.output).toContain("demo data");
  expect(snapshot.output).toContain("Usage");
  expect(snapshot.output.trimEnd().split("\n")).toHaveLength(8);
});
test("CLI rejects invalid options and noninteractive launch before fetching", () => {
  expect(cli("--board", "unknown").error).toContain("--board must be");
  expect(cli("--demo", "--snapshot", "--width", "0").code).toBe(1);
  expect(cli("--demo").error).toContain("interactive terminal required");
});
test("CLI documents and validates the theme option", () => {
  expect(cli("--help").output).toContain("--theme <dark|light>");
  expect(cli("--theme", "blue")).toEqual({
    code: 1,
    output: "",
    error: "lmboard: --theme must be dark or light; see --help\n",
  });
});

test("--view picks the view of a snapshot", () => {
  const shot = (...args: string[]) => cli("--demo", "--snapshot", "--width", "100", ...args);
  const bars = shot("--view", "bars");
  expect(bars.code).toBe(0);
  expect(bars.output).toContain("higher is better");
  expect(shot("--view", "scatter").output).toContain("a X ‹");
  expect(shot("--view", "table").output).toContain("Intel ↓");
});

test("--view names the views of the board when it lacks the one asked for", () => {
  const shot = (...args: string[]) => cli("--demo", "--snapshot", ...args);
  const missing = shot("--view", "pie");
  expect([missing.code, missing.output]).toEqual([1, ""]);
  expect(missing.error).toContain("lmboard: aa has no pie view; available: table, bars");
  expect(shot("--board", "tracker", "--view", "bars").error).toBe(
    "lmboard: tracker has no bars view; available: table\n",
  );
  expect(shot("--board", "slop", "--view", "bars").error).toContain("--link opens its charts");
  expect(cli("--demo", "--view", "bars").error).toContain("--view needs --snapshot");
  expect(cli("--help").output).toContain("--view <name>");
});

test("--list-boards prints every tab and directory board once, without a terminal", () => {
  const { code, output, error } = cli("--list-boards");
  expect({ code, error }).toEqual({ code: 0, error: "" });
  const rows = output
    .trimEnd()
    .split("\n")
    .map((line) => line.split("\t"));
  // The first directory board is the AA tab.
  expect(rows).toHaveLength(BOARDS.length + DIRECTORY.length - 1);
  expect(new Set(rows.map(([id]) => id)).size).toBe(rows.length);
  expect(rows.filter((row) => row.length !== 3)).toEqual([]);
  expect(rows).toContainEqual(["aa", "Models", "AA"]);
  expect(rows).toContainEqual(["slop", "", "Slopalytics"]);
  expect(rows).toContainEqual(["aa/tau3-banking", "Older evaluations", "τ³-Banking"]);
  expect(cli("--help").output).toContain("--list-boards");
  expect(cli("--help").output).toContain("aa/<slug>");
});

test("--board opens a directory board, and an unknown ID gets close ones", () => {
  const size = ["--width", "80", "--height", "24"];
  const snapshot = cli("--demo", "--snapshot", "--board", "aa/tau3-banking", ...size);
  expect(snapshot.code).toBe(0);
  expect(snapshot.output).toContain("AA › τ³-Banking");
  expect(cli("--board", "aa/tau3-banking").error).toContain("interactive terminal required");
  const near = cli("--board", "aa/frontiercode-2");
  expect(near).toMatchObject({ code: 1, output: "" });
  expect(near.error).toContain("unknown board aa/frontiercode-2; did you mean aa/frontiercode-2-0");
  expect(near.error.match(/aa\//g)?.length).toBeLessThanOrEqual(4);
  expect(cli("--board", "aa/tau").error).toContain("aa/tau2-bench, aa/tau3-banking");
  expect(cli("--board", "aa/scicod").error).toContain("did you mean aa/scicode");
  const far = cli("--board", "aa/qqqqqqqqqqqqqqqqqqqq");
  expect(far.error).toContain("--list-boards");
  expect(far.error).not.toContain("did you mean");
});

test("a live snapshot of a directory board requests only that board", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-board-test-"));
  try {
    const log = join(directory, "requests");
    const preload = join(directory, "fetch.ts");
    await Bun.write(
      preload,
      `import { appendFileSync } from "node:fs";
const real = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input, init) => {
    // Ink's layout engine loads its WASM with fetch.
    if (String(input).startsWith("data:")) return real(input, init);
    appendFileSync(${JSON.stringify(log)}, input + "\\n");
    return new Response("blocked test request", { status: 403 });
  },
  { preconnect() {} },
);
`,
    );
    // The dead proxy keeps the test offline even if the preload does not apply.
    const proxy = "http://127.0.0.1:9";
    const result = Bun.spawnSync(
      [
        process.execPath,
        "run",
        "--preload",
        preload,
        "src/cli.tsx",
        "--board",
        "aa/tau3-banking",
        "--snapshot",
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, XDG_CACHE_HOME: directory },
      },
    );
    expect(result.stderr.toString()).toContain("HTTP 403");
    expect(result.exitCode).toBe(1);
    expect((await readFile(log, "utf8")).trim().split("\n")).toEqual([
      sourceUrl(boardById("aa/tau3-banking") as Board),
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
