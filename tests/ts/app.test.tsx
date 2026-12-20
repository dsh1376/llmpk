import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "ink";
import { cleanup, render } from "ink-testing-library";
import { demoStates } from "../../src/data/demo.ts";
import { App } from "../../src/tui/app.tsx";

afterEach(cleanup);
async function frameUntil(app: ReturnType<typeof render>, text: string) {
  for (let i = 0; i < 40; i++) {
    if (app.lastFrame()?.includes(text)) return;
    await Bun.sleep(10);
  }
  throw new Error(`frame did not contain ${text}: ${app.lastFrame()}`);
}

test("keyboard state, board-local search and complete details", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "● Ready · 4/4");
  await Bun.sleep(20);
  app.stdin.write("j");
  await frameUntil(app, "2/4 · artificialanalysis.ai");
  app.stdin.write("p");
  await frameUntil(app, "$/M ↑");
  expect(app.lastFrame()).toContain("2/4 · artificialanalysis.ai");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write("qwen");
  await frameUntil(app, "1/1 · artificialanalysis.ai");
  app.stdin.write("\r");
  await frameUntil(app, "Filter: qwen");
  app.stdin.write("\r");
  await frameUntil(app, "details");
  expect(app.lastFrame()).toContain("Input /M");
  app.stdin.write("\x1b");
  await frameUntil(app, "table");
  app.stdin.write("4");
  await frameUntil(app, "Last seen UTC ↓ · table");
  expect(app.lastFrame()).toContain("release");
  app.stdin.write("\x1b[D");
  await Bun.sleep(30);
  expect(app.lastFrame()).toContain("Last seen UTC ↓");
  app.stdin.write("1");
  await frameUntil(app, "● Ready · 1/4 · $/M ↑");
  expect(app.lastFrame()).toContain("Qwen3.5");
});

test("clicking the visible seventh tab opens Resets on a narrow terminal", async () => {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: 36 },
    rows: { value: 8 },
  });
  app.rerender(<App demo initialData={demoStates()} />);
  await frameUntil(app, " 1 AA ");
  const tabs = app.lastFrame()?.split("\n")[0] ?? "";
  expect(tabs).toContain(" 7");
  app.stdin.write(`\x1b[<0;${tabs.indexOf(" 7") + 2};1M`);
  await frameUntil(app, "Codex Resets");
});

test("the chart hint switches back to table", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "Intelligence ↓ · table");
  expect(app.lastFrame()).toContain("m chart");
  await Bun.sleep(20);
  app.stdin.write("m");
  await frameUntil(app, "Intelligence ↓ · chart");
  expect(app.lastFrame()).toContain("m table");
});

test("reset calendar toggles to a status table and back", async () => {
  const app = render(<App demo mouse={false} initialBoard={6} initialData={demoStates()} />);
  await frameUntil(app, "Announced UTC ↓ · calendar");
  expect(app.lastFrame()).toContain("m table");
  await Bun.sleep(20);
  app.stdin.write("m");
  await frameUntil(app, "Announced UTC ↓ · table");
  expect(app.lastFrame()).toContain("Status");
  expect(app.lastFrame()).toContain("likely");
  expect(app.lastFrame()).toContain("m calendar");
  app.stdin.write("m");
  await frameUntil(app, "Announced UTC ↓ · calendar");
  expect(app.lastFrame()).toContain("m table");
});

test("a fresh full snapshot clears the earlier rate-limit and partial-history warning", async () => {
  const directory = await mkdtemp(join(tmpdir(), "llmpk-warning-test-"));
  const originalCache = process.env.XDG_CACHE_HOME;
  const blockedFetch = Object.assign(
    async () => new Response("blocked test request", { status: 403 }),
    { preconnect: globalThis.fetch.preconnect },
  );
  const request = spyOn(globalThis, "fetch").mockImplementation(blockedFetch);
  try {
    process.env.XDG_CACHE_HOME = directory;
    await mkdir(join(directory, "llmpk"));
    await Bun.write(
      join(directory, "llmpk", "codex-resets.json"),
      await Bun.file(new URL("../fixtures/aihot_codex_resets.json", import.meta.url)).text(),
    );
    const states = demoStates();
    states.resets.partial = true;
    states.resets.warning = "Recent events only; full history rate limited";
    const app = render(<App mouse={false} initialBoard={6} initialData={states} />);
    await frameUntil(app, "● Cached");
    expect(app.lastFrame()).not.toContain("rate limited");
    expect(app.lastFrame()).toContain("90d:");
  } finally {
    cleanup();
    request.mockRestore();
    if (originalCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = originalCache;
    await rm(directory, { recursive: true, force: true });
  }
});
test("clearing a finished search keeps its selected match in context", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "4/4");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write("qwen");
  await frameUntil(app, "1/1");
  app.stdin.write("\r");
  await frameUntil(app, "Filter:");
  app.stdin.write("\x15");
  await frameUntil(app, "3/4 · artificialanalysis.ai");
  const frame = app.lastFrame() ?? "";
  expect(frame).toMatch(/▌\s+3 Qwen/);
  expect(frame).not.toContain("Filter:");
});
test("narrowing a filter keeps the selected row when it matches", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "4/4");
  app.stdin.write("j");
  await frameUntil(app, "2/4 · artificialanalysis.ai");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write("claude");
  await frameUntil(app, "2/2 · artificialanalysis.ai");
  const frame = app.lastFrame() ?? "";
  expect(frame).toMatch(/▌\s+2 Claude/);
});
test("Ctrl-U recovers from no matches after closing the filter editor", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "4/4");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write("xxxxx");
  await frameUntil(app, "No rows match");
  app.stdin.write("\r");
  await frameUntil(app, "Filter:");
  app.stdin.write("\x15");
  await frameUntil(app, "4/4");
});
test("Backspace removes a complete grapheme in the filter editor", async () => {
  const app = render(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "4/4");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write("qwen e\u0301");
  await frameUntil(app, "e\u0301▏");
  app.stdin.write("\x7f");
  await frameUntil(app, "qwen ▏");
});
test("the filter cursor and the newest input stay visible on a narrow screen", async () => {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, { columns: { value: 36 }, rows: { value: 8 } });
  app.rerender(<App demo mouse={false} initialData={demoStates()} />);
  await frameUntil(app, "4/4");
  app.stdin.write("/");
  await frameUntil(app, " / ▏");
  app.stdin.write(`${"一二三四五六七八九十".repeat(2)}末尾`);
  await frameUntil(app, "末尾▏");
  const frame = app.lastFrame() ?? "";
  expect(frame.split("\n").every((line) => Bun.stringWidth(line) <= 36)).toBe(true);
});

test("a click on the news order header reverses the list and i restores it", async () => {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: 80 },
    rows: { value: 24 },
  });
  app.rerender(<App demo initialBoard={5} initialData={demoStates()} />);
  await frameUntil(app, "Order ↑");
  const header = app.lastFrame()?.split("\n")[2] ?? "";
  const x = header.indexOf("# ↑");
  expect(x).toBeGreaterThan(0);
  app.stdin.write(`\x1b[<0;${x + 1};3M`);
  await frameUntil(app, "Order ↓");
  expect(app.lastFrame()?.split("\n")[3]).toContain("Uber");
  app.stdin.write("i");
  await frameUntil(app, "Order ↑");
  expect(app.lastFrame()?.split("\n")[3]).toContain("月之暗面");
});

test("read adjacent stories in details and return to the same story", async () => {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    columns: { value: 60 },
    rows: { value: 12 },
  });
  app.rerender(<App demo mouse={false} initialBoard={5} initialData={demoStates()} />);
  await frameUntil(app, "Order ↑");
  app.stdin.write("\r");
  await frameUntil(app, "Esc close");
  app.stdin.write("G");
  await frameUntil(app, "LINK");
  app.stdin.write("\x1b[C");
  await frameUntil(app, "MiniMax 开放");
  expect(app.lastFrame()).toContain("Esc close");
  app.stdin.write("\x1b[D");
  await frameUntil(app, "月之暗面");
  app.stdin.write("\x1b[C");
  await frameUntil(app, "MiniMax 开放");
  app.stdin.write("\r");
  await frameUntil(app, "2/8 · aihot.news");
  expect(app.lastFrame()).toMatch(/▌\s+MiniMax/);
});
