import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "ink";
import { cleanup, render } from "ink-testing-library";
import { demoStates } from "../../src/data/demo.ts";
import { App } from "../../src/tui/app.tsx";

afterEach(cleanup);
async function frameUntil(app: Pick<ReturnType<typeof render>, "lastFrame">, text: string) {
  for (let i = 0; i < 40; i++) {
    if (app.lastFrame()?.includes(text)) return;
    await Bun.sleep(10);
  }
  throw new Error(`frame did not contain ${text}: ${app.lastFrame()}`);
}
/** An app on a terminal of a fixed size, with mouse reports. */
function start(width: number, height: number, props: Partial<Parameters<typeof App>[0]> = {}) {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: width },
    rows: { value: height },
  });
  app.rerender(<App demo initialData={demoStates()} {...props} />);
  // Terminal mode changes are written as frames of their own.
  const lastFrame = () => app.frames.findLast((frame) => !frame.startsWith("\x1b[?"));
  const line = (y: number) => lastFrame()?.split("\n")[y] ?? "";
  return {
    ...app,
    lastFrame,
    line,
    /** Type keys one by one, as a person does. */
    async keys(...inputs: string[]) {
      for (const input of inputs) {
        await Bun.sleep(15);
        app.stdin.write(input);
      }
      await Bun.sleep(30);
    },
    /** Click the first cell of `text` in line `y`. */
    click(y: number, text: string, button = 0) {
      const at = line(y).indexOf(text);
      if (at < 0) throw new Error(`line ${y} has no ${text}: ${line(y)}`);
      const x = Bun.stringWidth(line(y).slice(0, at));
      app.stdin.write(`\x1b[<${button};${x + 1};${y + 1}M`);
    },
  };
}
/** Five Slopalytics models with one mode each. A higher score costs more. */
function slopStates() {
  const states = demoStates();
  states.slop.rows = ["A", "B", "C", "D", "E"].map((name, i) => ({
    id: name,
    name: `Model ${name}`,
    model: `Model ${name}`,
    mode: "high",
    modeOrder: 40,
    provider: "Lab",
    metrics: { intelligence: 60 - i * 8, price: 5 - i, time: 500 - i * 90, tokens: 9000 - i * 900 },
    fields: {},
  }));
  return states;
}
const LEFT = "\x1b[D";
const RIGHT = "\x1b[C";

test("arrow keys select rows and the sort metric, and each board keeps its state", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("j");
  expect(app.lastFrame()).toContain(" 2/4");
  await app.keys(RIGHT);
  expect(app.line(1)).toContain("$/M ↑");
  expect(app.lastFrame()).toContain(" 2/4");
  await app.keys("3");
  expect(app.line(1)).toContain("Last seen UTC ↓");
  await app.keys(RIGHT);
  expect(app.line(1)).toContain("Last seen UTC ↓");
  await app.keys("1");
  expect(app.line(1)).toContain("$/M ↑");
  await app.keys(LEFT);
  expect(app.line(1)).toContain("Intel ↓");
  await app.keys("o");
  expect(app.line(1)).toContain("Intel ↑");
  await app.keys("h");
  expect(app.line(1)).toContain("Context ↓");
});

test("Enter keeps a filter, and Esc closes details, then clears it, and never quits", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("/", "qwen");
  expect(app.lastFrame()).toContain("/ qwen▏");
  expect(app.lastFrame()).toContain(" 1/1");
  await app.keys("\r");
  expect(app.lastFrame()).toContain("filter: qwen");
  await app.keys("\r");
  expect(app.lastFrame()).toContain("PRICE / M TOKENS");
  await app.keys("\x1b");
  expect(app.lastFrame()).toContain("filter: qwen");
  await app.keys("\x1b");
  expect(app.lastFrame()).not.toContain("filter:");
  expect(app.line(4)).toMatch(/▌\s+3 ▪ Qwen/);
  // Ink reads Esc and a letter that follow at once as Alt and the letter.
  await app.keys("\x1b");
  await app.keys("j");
  expect(app.line(5)).toMatch(/▌\s+4/);
});

test("Esc in the filter editor clears the filter", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("/", "xxxxx");
  expect(app.lastFrame()).toContain("No rows match");
  await app.keys("\x1b");
  expect(app.lastFrame()).toContain(" 1/4");
  expect(app.lastFrame()).not.toContain("xxxxx");
});

test("Ctrl-U recovers from no matches after closing the filter editor", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("/", "xxxxx", "\r");
  expect(app.lastFrame()).toContain("filter: xxxxx");
  await app.keys("\x15");
  expect(app.lastFrame()).toContain(" 1/4");
});

test("narrowing a filter keeps the selected row when it matches", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("j", "/", "claude");
  expect(app.lastFrame()).toContain(" 2/2");
  expect(app.lastFrame()).toMatch(/▌\s+2 ▪ Claude/);
});

test("Backspace removes a complete grapheme in the filter editor", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("/", "qwen e\u0301");
  expect(app.lastFrame()).toContain("e\u0301▏");
  await app.keys("\x7f");
  expect(app.lastFrame()).toContain("qwen ▏");
});

test("the filter cursor and the newest input stay visible on a narrow screen", async () => {
  const app = start(36, 8);
  await frameUntil(app, " 1/4");
  await app.keys("/", `${"一二三四五六七八九十".repeat(2)}末尾`);
  const frame = app.lastFrame() ?? "";
  expect(frame).toContain("末尾▏");
  expect(frame.split("\n").every((line) => Bun.stringWidth(line) <= 36)).toBe(true);
});

test("m switches chart and table, and arrows change the model and the X axis", async () => {
  const app = start(100, 30, { initialBoard: 1, initialData: slopStates() });
  await frameUntil(app, "m chart");
  await app.keys("m");
  expect(app.lastFrame()).toContain("m pareto");
  expect(app.lastFrame()).toContain("Cost / task");
  expect(app.lastFrame()).toContain("▌Model A");
  await app.keys("j");
  expect(app.lastFrame()).toContain("▌Model B");
  await app.keys(RIGHT);
  expect(app.lastFrame()).toContain("Time / task");
  await app.keys(RIGHT);
  expect(app.lastFrame()).toContain("Tokens / task");
  await app.keys(RIGHT);
  expect(app.lastFrame()).toContain("Cost / task");
  await app.keys("m", "m");
  expect(app.lastFrame()).toMatch(/▌\s+2 Model B/);
});

test("Slopalytics cycles through Pareto and carries the chosen mode back to the table", async () => {
  const app = start(100, 30, { initialBoard: 1 });
  await frameUntil(app, "m chart");
  await app.keys("m", RIGHT);
  expect(app.lastFrame()).toContain("m pareto");
  await app.keys("m");
  expect(app.lastFrame()).toContain("Pareto frontier");
  expect(app.lastFrame()).toMatch(/Claude Opus 5\.5\s+low\s+\$0\.551\d*\s+42\.31/);
  expect(app.lastFrame()).toContain(" 2/2");
  await app.keys(LEFT);
  expect(app.lastFrame()).toContain(" 1/2");
  await app.keys("o", "v", "m");
  expect(app.line(1)).toContain("Intel ↓");
  expect(app.lastFrame()).toMatch(/▌\s+2 ▪ Claude Opus 5\.5\s+low/);
  expect(app.lastFrame()).toContain(" 2/3");
  await app.keys("m");
  expect(app.lastFrame()).toContain("Time / task");
});

test("v shows the best mode of each model and keeps the model selected", async () => {
  const app = start(120, 24);
  await frameUntil(app, " 1/4");
  await app.keys("j", "v");
  expect(app.lastFrame()).toContain(" 1/3");
  expect(app.lastFrame()).toContain("v all modes");
  expect(app.line(2)).toMatch(/▌\s+1 ▪ Claude Opus 5\.5\s+max/);
  await app.keys("v");
  expect(app.lastFrame()).toContain("/4");
});

test("removed keys and letters do nothing", async () => {
  const app = start(120, 24);
  await frameUntil(app, " 1/4");
  const before = app.lastFrame();
  await app.keys("i", "p", "s", "c", "z", "d", "t", "u", "a", "f");
  expect(app.lastFrame()).toBe(before ?? "");
});

test("arrows move between sections and between months with events", async () => {
  const daily = start(80, 24, { initialBoard: 4 });
  await frameUntil(daily, "▌  1");
  await daily.keys(RIGHT);
  expect(daily.lastFrame()).toContain("▌  3  Kling");
  await daily.keys(LEFT);
  expect(daily.lastFrame()).toContain("▌  1");
  cleanup();
  const resets = start(80, 24, { initialBoard: 5 });
  await frameUntil(resets, "October 2026");
  await resets.keys(LEFT);
  expect(resets.lastFrame()).toContain("September 2026");
  expect(resets.lastFrame()).toContain("▌2026-09-30");
});

test("a wide pane takes the arrow keys after Enter and keeps the list", async () => {
  const app = start(120, 16, { initialBoard: 4 });
  await frameUntil(app, "▌  1");
  await app.keys("\r");
  expect(app.lastFrame()).toContain("↑↓ scroll");
  expect(app.lastFrame()).toContain("▌  1");
  await app.keys(RIGHT);
  expect(app.lastFrame()).toContain("▌  2");
  await app.keys("\x1b");
  expect(app.lastFrame()).not.toContain("↑↓ scroll");
});

test("read adjacent stories in details and return to the same story", async () => {
  const app = start(60, 12, { initialBoard: 4 });
  await frameUntil(app, "▌  1");
  await app.keys("\r", "G");
  expect(app.lastFrame()).toContain("Original URL");
  await app.keys(RIGHT);
  expect(app.line(1)).toContain("MiniMax 开放");
  await app.keys(LEFT);
  expect(app.line(1)).toContain("月之暗面");
  await app.keys(RIGHT, "\r");
  expect(app.lastFrame()).toMatch(/▌\s+2 {2}MiniMax/);
});

test("clicks open tabs, sort by header, and select rows and dates", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys();
  app.click(1, "$/M");
  await frameUntil(app, "$/M ↑");
  app.click(1, "$/M");
  await frameUntil(app, "$/M ↓");
  // Dragging over a header does not sort again.
  app.click(1, "$/M", 32);
  await app.keys();
  expect(app.line(1)).toContain("$/M ↓");
  app.click(4, "Qwen");
  await frameUntil(app, " 3/4");
  app.click(0, "6 Resets");
  await frameUntil(app, "October 2026");
  const day = app.line(4).includes("8◆") ? 4 : 5;
  app.click(day, "8◆");
  await frameUntil(app, "▌2026-10-08");
  app.click(1, "‹");
  await frameUntil(app, "September 2026");
});

test("clicking the last tab opens Resets on a narrow terminal", async () => {
  const app = start(36, 8);
  await frameUntil(app, " 1 AA ");
  await app.keys();
  app.click(0, "6");
  await frameUntil(app, "6 Resets");
});

test("a click on a chart label selects its model", async () => {
  const app = start(100, 30, { initialBoard: 1, initialData: slopStates() });
  await frameUntil(app, "m chart");
  await app.keys("m");
  const y =
    app
      .lastFrame()
      ?.split("\n")
      .findIndex((line) => line.includes(" Model C")) ?? -1;
  app.click(y, "Model C");
  await frameUntil(app, "▌Model C");
});

test("a fresh full snapshot clears the earlier rate-limit and partial-history warning", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-warning-test-"));
  const originalCache = process.env.XDG_CACHE_HOME;
  const blockedFetch = Object.assign(
    async () => new Response("blocked test request", { status: 403 }),
    { preconnect: globalThis.fetch.preconnect },
  );
  const request = spyOn(globalThis, "fetch").mockImplementation(blockedFetch);
  try {
    process.env.XDG_CACHE_HOME = directory;
    await mkdir(join(directory, "lmboard"));
    await Bun.write(
      join(directory, "lmboard", "codex-resets.json"),
      await Bun.file(new URL("../fixtures/aihot_codex_resets.json", import.meta.url)).text(),
    );
    const states = demoStates();
    states.resets.partial = true;
    states.resets.warning = "Recent events only; full history rate limited";
    const app = render(<App mouse={false} initialBoard={5} initialData={states} />);
    await frameUntil(app, " cached");
    expect(app.lastFrame()).not.toContain("rate limited");
    expect(app.lastFrame()).toContain("90 days");
  } finally {
    cleanup();
    request.mockRestore();
    if (originalCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = originalCache;
    await rm(directory, { recursive: true, force: true });
  }
});

test("keys and wheel reports that arrive together each count", async () => {
  const app = start(120, 30, { initialBoard: 1, initialData: slopStates() });
  await frameUntil(app, "m chart");
  await app.keys("m", "\x1b[B\x1b[B\x1b[B");
  expect(app.lastFrame()).toContain(" 4/5");
  await app.keys("\x1b[<64;9;9M\x1b[<64;9;9M");
  expect(app.lastFrame()).toContain(" 2/5");
  await app.keys("jj");
  expect(app.lastFrame()).toContain(" 4/5");
  await app.keys("m", "m", "kkk");
  expect(app.lastFrame()).toContain(" 1/5");
});

test("moving the pointer during a click keeps the clicked item", async () => {
  const app = start(36, 8, { initialBoard: 4 });
  await frameUntil(app, "▌  1");
  await app.keys("j", "j", "j");
  const y =
    app
      .lastFrame()
      ?.split("\n")
      .findIndex((line) => line.includes("   5  ")) ?? -1;
  app.click(y, "5");
  await frameUntil(app, "▌  5");
  await app.keys(`\x1b[<32;11;${y + 1}M`, `\x1b[<32;12;${y + 1}M`);
  expect(app.lastFrame()).toContain("▌  5");
});

test("a scrollbar drag keeps the bar when the pointer leaves its column", async () => {
  const app = start(36, 8, { initialBoard: 4 });
  await frameUntil(app, "▌  1");
  await app.keys("\x1b[<0;36;2M", "\x1b[<32;20;30M");
  expect(app.lastFrame()).toContain("▌  8");
  await app.keys("\x1b[<0;36;2m", "\x1b[<32;20;2M");
  expect(app.lastFrame()).toContain("▌  8");
});

test("modifier keys do not turn letters or the wheel into other commands", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  const before = app.lastFrame();
  await app.keys("\x0c", "\x0f", "\x16", "\x11", "\x1bq", "\x1bm");
  expect(app.lastFrame()).toBe(before);
  const x = app.line(1).indexOf("$/M") + 1;
  await app.keys(`\x1b[<69;${x};2M`);
  expect(app.line(1)).toContain("Intel ↓");
  expect(app.lastFrame()).toContain(" 2/4");
});

test("a key on an empty filter result keeps the selection", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("j", "j", "/", "xxxxx", "\r", "j", "\x15");
  expect(app.lastFrame()).toContain(" 3/4");
});

test("the side pane follows its scrollbar and shows a clicked item from the top", async () => {
  const app = start(120, 16, { initialBoard: 4 });
  await frameUntil(app, "▌  1");
  await app.keys("\x1b[<0;120;14M");
  expect(app.lastFrame()).toContain("↑↓ scroll");
  expect(app.line(1)).not.toContain("│ 月之暗面");
  app.click(3, "MiniMax");
  await frameUntil(app, "▌  2");
  expect(app.line(1)).toContain("┃ MiniMax 开放");
});

test("board keys work while details are open", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("\r", "2");
  expect(app.line(1)).toContain("$/task");
});

test("a click on the bar chart header reverses the order", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("m", "v");
  expect(app.line(1)).toMatch(/Mode Intelligence ↓/);
  app.click(1, "Intelligence");
  await frameUntil(app, "Intelligence ↑");
});
