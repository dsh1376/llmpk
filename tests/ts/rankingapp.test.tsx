import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "ink";
import { cleanup, render } from "ink-testing-library";
import type { LoadResult } from "../../src/data/client.ts";
import { demoStates } from "../../src/data/demo.ts";
import { App } from "../../src/tui/app.tsx";
import type { BoardState } from "../../src/tui/state.ts";
import {
  addLab,
  type ChartCall,
  LAB,
  LAB_ID,
  LAB_ROWS,
  labRow,
  labState,
  recordedCharts,
  SLICES,
} from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());
afterEach(cleanup);

const LEFT = "\x1b[D";
const RIGHT = "\x1b[C";
const DOWN = "\x1b[B";
const ESC = "\x1b";

/** An app that shows the lab board on a terminal of a fixed size. */
function start(
  width: number,
  height: number,
  state: BoardState = labState(),
  props: Partial<Parameters<typeof App>[0]> = {},
) {
  const calls: ChartCall[] = [];
  const opened: string[] = [];
  const states = demoStates();
  states[LAB_ID as `aa/${string}`] = state;
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: width },
    rows: { value: height },
  });
  app.rerender(
    <App
      demo
      initialData={states}
      initialChoice={LAB_ID}
      charts={recordedCharts(calls)}
      opener={async (url) => {
        opened.push(url);
      }}
      {...props}
    />,
  );
  // Terminal mode changes and clipboard writes are frames of their own.
  const frame = () => app.frames.findLast((text) => !text.startsWith("\x1b")) ?? "";
  const lines = () => frame().split("\n");
  const line = (y: number) => lines()[y] ?? "";
  return {
    ...app,
    calls,
    opened,
    frame,
    lines,
    line,
    /** Lines that hold `text`. */
    find: (text: string) => lines().filter((value) => value.includes(text)),
    async keys(...inputs: string[]) {
      for (const input of inputs) {
        await Bun.sleep(30);
        app.stdin.write(input);
      }
      await Bun.sleep(30);
    },
    /** Click the first cell of `text` on the first line that has it, from line `from` on. */
    async click(text: string, from = 0, button = 0) {
      const y = lines().findIndex((value, i) => i >= from && value.includes(text));
      if (y < 0) throw new Error(`no line has ${text}:\n${frame()}`);
      const x = Bun.stringWidth(line(y).slice(0, line(y).indexOf(text)));
      app.stdin.write(`\x1b[<${button};${x + 1};${y + 1}M`);
      await Bun.sleep(30);
    },
  };
}
async function ready(app: ReturnType<typeof start>, text = "Atlas") {
  for (let i = 0; i < 100; i++) {
    if (app.frame().includes(text)) return;
    await Bun.sleep(10);
  }
  throw new Error(`frame did not contain ${text}: ${app.frame()}`);
}

test("m and M cycle the views that the data fills, with their options", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("m");
  expect(app.frame()).toContain("higher is better");
  await app.keys("m");
  expect(app.frame()).toContain("$/M (lower is better, log scale)");
  expect(app.frame()).toContain("a X ‹ $/M ›");
  await app.keys("m");
  expect(app.frame()).toContain("A █ Input  B ▓ Output");
  expect(app.frame()).toContain("b Breakdown ‹ Cost per task ›");
  await app.keys("m");
  expect(app.frame()).toContain("● median");
  expect(app.frame()).toContain("b Measure ‹ Output speed ›");
  await app.keys("m");
  expect(app.frame()).toContain("Intel ↓");
  await app.keys("M");
  expect(app.frame()).toContain("● median");
});

test("the scatter keys change the axis, the scale, the Pareto line and the labels", async () => {
  const app = start(100, 24, labState({ view: "scatter" }));
  await ready(app, "a X ‹ $/M ›");
  await app.keys("a");
  expect(app.frame()).toContain("a X ‹ TTFT ›");
  expect(app.frame()).toContain("First token (lower is better");
  await app.keys("A", "L", "p", "n");
  expect(app.frame()).toContain("$/M (lower is better)");
  expect(app.frame()).toContain("p [ ] Pareto");
  expect(app.frame()).toContain("n [ ] Labels");
  expect(app.calls.at(-1)?.state).toMatchObject({ linear: true, noFrontier: true, noLabels: true });
});

test("Left and Right move over the table columns, and in charts over every metric", async () => {
  const table = start(100, 24, labState({ sort: "speed" }));
  await ready(table);
  await table.keys(RIGHT);
  expect(table.frame()).toContain("Intel ↓");
  cleanup();
  const chart = start(100, 24, labState({ view: "scatter", sort: "speed" }));
  await ready(chart, "a X");
  await chart.keys(RIGHT);
  expect(chart.calls.at(-1)?.state.sort).toBe("firstToken");
  await chart.keys(LEFT, LEFT);
  expect(chart.calls.at(-1)?.state.sort).toBe("price");
});

test("s sorts by a metric that the table lacks, and the table then shows it", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("s");
  expect(app.frame()).toContain("Type to find a metric");
  expect(app.frame()).toContain("Speed median");
  await app.keys("input", "\r");
  expect(app.frame()).not.toContain("Type to find");
  expect(app.frame()).toContain("In cost ↑");
  expect(app.line(2)).toContain("Delta");
  // A click on its header reverses the order.
  await app.click("In cost ↑");
  expect(app.frame()).toContain("In cost ↓");
});

test("f filters by traits, and Esc clears the search, closes, then clears the filters", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("f");
  expect(app.frame()).toContain("Clear all filters");
  expect(app.frame()).toContain("Type to find a value");
  await app.keys(" ");
  expect(app.frame()).toContain("[x] Acme");
  expect(app.frame()).toContain("1/3 of 5 · creator: Acme");
  // All letters and digits are text there, also ones that are keys elsewhere.
  await app.keys("open", "\r");
  expect(app.frame()).toContain("0/0 of 5 · creator: Acme · weights: Open");
  await app.keys(ESC);
  expect(app.frame()).toContain("[x] Open");
  await app.keys(ESC);
  expect(app.frame()).not.toContain("Clear all filters");
  expect(app.frame()).toContain("No rows match the filters");
  await app.keys(ESC);
  expect(app.frame()).not.toContain("of 5");
  expect(app.frame()).toContain("1/5");
});

test("a filter works with / and v and in every view, and its counts follow", async () => {
  const app = start(100, 24, labState({ traits: { weights: ["Open"] } }));
  await ready(app, "Bravo");
  expect(app.frame()).not.toContain("Atlas");
  await app.keys("/", "ce", "\r");
  expect(app.frame()).toContain("1/1 of 5 · weights: Open · filter: ce");
  await app.keys("m");
  expect(app.find("Cedar")).toHaveLength(1);
  expect(app.frame()).not.toContain("Bravo");
  // Esc clears the text first, then the traits.
  await app.keys(ESC);
  expect(app.frame()).toContain("2/2 of 5 · weights: Open");
  await app.keys("v", "f");
  expect(app.frame()).toContain("[x] Open");
  expect(app.frame()).toMatch(/Acme\s+0|Borealis\s+1/);
});

test("filters and the open category hold across reloads, which bring the categories", async () => {
  let loads = 0;
  const load = async (): Promise<LoadResult> => {
    loads++;
    return { rows: LAB_ROWS, slices: SLICES, cached: false };
  };
  const app = start(100, 24, labState(), { demo: false, load });
  await ready(app);
  await app.keys("r");
  expect(loads).toBeGreaterThan(0);
  expect(app.frame()).toContain("t Category ‹ Overall ›");
  await app.keys("t", "f", " ", ESC, "r");
  expect(app.frame()).toContain("t Category ‹ News ›");
  expect(app.frame()).toContain("creator: Borealis");
  expect(app.frame()).not.toContain("Cedar");
});

test("a reload without categories takes them away", async () => {
  const load = async (): Promise<LoadResult> => ({ rows: LAB_ROWS, cached: false });
  const state = labState({ slices: SLICES, slice: "news" });
  const app = start(100, 24, state, { demo: false, load });
  await ready(app, "Bravo");
  await app.keys("r");
  expect(app.frame()).not.toContain("Category");
  expect(app.frame()).toContain("Atlas");
});

test("t, T and S pick a category, and the selection and the marks stay", async () => {
  const app = start(100, 24, labState({ slices: SLICES }));
  await ready(app);
  await app.keys("j", " ", "t");
  expect(app.frame()).toContain("t Category ‹ News ›");
  expect(app.line(3)).toContain("Bravo");
  expect(app.line(3)).toContain("◆");
  await app.keys("T");
  expect(app.frame()).toContain("‹ Overall ›");
  await app.keys("S");
  expect(app.frame()).toContain("Type to find a category");
  await app.keys("stories", "\r");
  expect(app.frame()).toContain("No rows in this category");
  expect(app.frame()).toContain("‹ Stories ›");
  await app.keys("t");
  expect(app.frame()).toContain("‹ Overall ›");
});

test("Space marks up to six rows with a shape in every view, and C clears", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys(" ", "j", " ");
  expect(app.find("◆").length).toBeGreaterThanOrEqual(2);
  await app.keys("m");
  expect(app.find("◆").length).toBeGreaterThanOrEqual(2);
  await app.keys("m");
  expect(app.frame()).toMatch(/Atlas.◆/);
  // The bar of the chosen row shows its cursor, so the selection moves off the marks.
  await app.keys("m", "j");
  expect(app.find("◆")).toHaveLength(2);
  await app.keys("m");
  expect(app.find("◆")).toHaveLength(2);
  await app.keys("C");
  expect(app.frame()).toContain("2 marks cleared");
  expect(app.frame()).not.toContain("◆");
});

test("c compares the marked rows, pages them on narrow screens and closes", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("c");
  expect(app.frame()).toContain("Mark rows with Space");
  await app.keys("j", "c");
  expect(app.frame()).toContain("★ best");
  expect(app.frame()).toMatch(/Atlas max\s+Atlas low|Atlas max\s+Bravo/);
  await app.keys(ESC);
  expect(app.frame()).not.toContain("★ best");
  cleanup();
  const narrow = start(40, 16, labState({ marked: ["atlas-max", "bravo", "cedar", "delta"] }));
  await ready(narrow, "Atlas");
  await narrow.keys("c");
  expect(narrow.frame()).toContain("‹ 2/4 ›");
  await narrow.keys(RIGHT);
  expect(narrow.frame()).toContain("‹ 3/4 ›");
  await narrow.click("›", 1);
  expect(narrow.frame()).toContain("‹ 4/4 ›");
  await narrow.click("‹", 1);
  expect(narrow.frame()).toContain("‹ 3/4 ›");
  await narrow.keys("j", "j", "c");
  expect(narrow.frame()).not.toContain("‹ 3/4 ›");
});

test("w opens the page of the selected row through the opener", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("j", "w");
  expect(app.opened).toEqual(["https://artificialanalysis.ai/models/bravo"]);
  expect(app.frame()).toContain("Opened");
});

test("e saves the chart on screen into the image directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-export-test-"));
  try {
    const app = start(100, 24, labState(), { imageDirectory: directory });
    await ready(app);
    await app.keys("e");
    expect(app.frame()).toContain("No chart to export");
    await app.keys("m", "e");
    await app.keys("e", "m", "e");
    for (let i = 0; i < 100 && (await readdir(directory)).length < 3; i++) await Bun.sleep(10);
    expect((await readdir(directory)).sort()).toEqual([
      "lmboard-aa-test-lab-bars-2.svg",
      "lmboard-aa-test-lab-bars.svg",
      "lmboard-aa-test-lab-scatter.svg",
    ]);
    const bars = await readFile(join(directory, "lmboard-aa-test-lab-bars.svg"), "utf8");
    expect(bars).toContain("Test Lab · Intelligence · artificialanalysis.ai");
    expect(bars).toContain("higher is better");
    const scatter = await readFile(join(directory, "lmboard-aa-test-lab-scatter.svg"), "utf8");
    expect(scatter).toContain("Intelligence vs Price /M");
    expect(scatter).toContain("$/M (lower is better, log scale)");
    expect(app.frame()).toContain("Saved lmboard-aa-test-lab-scatter.svg");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Space is text in the metric list, so a name of several words can be typed", async () => {
  const app = start(100, 24);
  await ready(app);
  await app.keys("s", ..."cost per task");
  expect(app.frame()).toContain("/ cost per task▏");
  expect(app.frame()).toContain("▌  Cost per task");
  expect(app.opened).toEqual([]);
  await app.keys("\r");
  expect(app.frame()).not.toContain("Type to find");
  expect(app.frame()).not.toContain("◆");
  expect(app.frame()).toContain("Cost ↑");
});

test("Ctrl and Alt with the letters of the board do nothing, also in a list", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-export-test-"));
  try {
    const app = start(100, 24, labState({ view: "chart" }), { imageDirectory: directory });
    await ready(app, "higher is better");
    const before = app.frame();
    // Ctrl-E, Ctrl-W, Ctrl-F, Ctrl-S, Alt-W, Alt-M
    await app.keys("\x05", "\x17", "\x06", "\x13", "\x1bw", "\x1bm");
    expect(app.frame()).toBe(before);
    expect(app.opened).toEqual([]);
    expect(await readdir(directory)).toEqual([]);
    await app.keys("s", "\x17", "\x1bw");
    expect(app.frame()).toContain("/ ▏Type to find a metric");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("e right after a key that closes a panel saves the chart behind it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-export-test-"));
  try {
    const app = start(100, 24, labState({ view: "chart" }), { imageDirectory: directory });
    await ready(app, "higher is better");
    await app.keys("j", "c");
    expect(app.frame()).toContain("★ best");
    // Both keys arrive before the comparison is gone from the screen.
    app.stdin.write("c");
    app.stdin.write("e");
    for (let i = 0; i < 100 && !(await readdir(directory)).length; i++) await Bun.sleep(10);
    expect(await readdir(directory)).toEqual(["lmboard-aa-test-lab-bars.svg"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the option line and the category list take clicks", async () => {
  // No side pane at this width, so the options keep their names.
  const app = start(110, 30, labState({ view: "scatter", slices: SLICES }));
  await ready(app, "a X");
  await app.click("›", 1);
  expect(app.frame()).toContain("‹ News ›");
  await app.click("‹", 1);
  expect(app.frame()).toContain("‹ Overall ›");
  await app.click("$/M", 1);
  expect(app.frame()).toContain("a X ‹ TTFT ›");
  await app.click("Log", 1);
  expect(app.calls.at(-1)?.state.linear).toBe(false);
  await app.click("Linear", 1);
  expect(app.calls.at(-1)?.state.linear).toBe(true);
  await app.click("[x] Pareto", 1);
  expect(app.frame()).toContain("[ ] Pareto");
  await app.click("Overall", 1);
  expect(app.frame()).toContain("Type to find a category");
  await app.click("News", 2);
  expect(app.frame()).toContain("‹ News ›");
  expect(app.frame()).not.toContain("Type to find");
});

test("list entries take clicks, and the wheel and scrollbar move the list", async () => {
  const app = start(60, 10);
  await ready(app);
  await app.keys("f");
  await app.click("Borealis");
  expect(app.frame()).toContain("[x] Borealis");
  expect(app.frame()).toContain("Borealis");
  const cursor = () => app.find("▌")[0] ?? "";
  const before = cursor();
  app.stdin.write("\x1b[<65;5;5M");
  await Bun.sleep(30);
  expect(cursor()).not.toBe(before);
  // The last cell of the scrollbar goes to the last entry.
  const bar = app.lines().findLastIndex((text) => /[│┃]$/.test(text.trimEnd()));
  const x = app.line(bar).trimEnd().length;
  app.stdin.write(`\x1b[<0;${x};${bar + 1}M`);
  await Bun.sleep(30);
  expect(cursor()).toContain("image");
});

test("keys that arrive before a render act in order", async () => {
  const app = start(100, 24);
  await ready(app);
  for (const key of ["f", "b", "o", "r", "e", " "]) app.stdin.write(key);
  await Bun.sleep(60);
  expect(app.frame()).toContain("[x] Borealis");
  await app.keys(ESC, ESC, ESC);
  for (const key of ["m", "m", "a", "j", " "]) app.stdin.write(key);
  await Bun.sleep(100);
  expect(app.frame()).toContain("First token (lower is better");
  expect(app.calls.at(-1)?.state.marked).toHaveLength(1);
});

test("details take the keys of marks, the comparison and the web page", async () => {
  const app = start(80, 24);
  await ready(app);
  await app.keys("j", "\r", " ");
  expect(app.frame()).toContain("◆ marked");
  await app.keys("w");
  expect(app.opened).toEqual(["https://artificialanalysis.ai/models/bravo"]);
  await app.keys("c");
  expect(app.frame()).toContain("★ best");
  await app.keys(ESC, DOWN);
  expect(app.frame()).not.toContain("★ best");
});

test("clicks in the charts select rows, sort and scroll", async () => {
  // The median of this range is a column of the table, so its header sorts.
  const { ranges } = LAB;
  LAB.ranges = [
    { key: "speed", label: "Output speed", keys: ["p5", "p25", "speed", "p75", "p95"] },
  ];
  try {
    const app = start(100, 24, labState({ view: "stack" }));
    await ready(app, "A █ Input");
    await app.click("Bravo", 2);
    expect(app.frame()).toContain("Bravo · Cost per task $4.00");
    // The point of a scatter plot, and its label, select the row.
    await app.keys("M");
    await app.click("Delta", 2);
    expect(app.frame()).toContain("Delta · Intelligence 30");
    await app.keys("m", "m");
    // The range view opens in the order of its median, and its header turns the order.
    expect(app.frame()).toContain("Median ↓");
    expect(app.line(4)).toContain("low");
    await app.click("Median", 2);
    expect(app.frame()).toContain("Median ↑");
    expect(app.line(4)).toContain("max");
  } finally {
    LAB.ranges = ranges;
  }
  cleanup();
  const rows = Array.from({ length: 40 }, (_, i) =>
    labRow({ id: `m${i}`, name: `Model ${i}`, creator: "Acme", intelligence: 90 - i, price: 1 }),
  );
  const long = start(60, 12, labState({ rows, view: "stack" }));
  await ready(long, "Model 0");
  // The last cell of the scrollbar goes to the last row.
  const bar = long.lines().findLastIndex((text) => /[│┃]$/.test(text.trimEnd()));
  const x = Bun.stringWidth(long.line(bar).trimEnd());
  long.stdin.write(`\x1b[<0;${x};${bar + 1}M`);
  await Bun.sleep(60);
  expect(long.frame()).toContain("40/40 · Model 39");
});

test("e saves nothing when the chart only says why it is empty", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-export-test-"));
  try {
    // Cedar has no price, so no point can be drawn.
    const state = labState({ view: "scatter", filter: "cedar" });
    const app = start(100, 24, state, { imageDirectory: directory });
    await ready(app, "No rows have both");
    await app.keys("e");
    await Bun.sleep(100);
    expect(app.frame()).toContain("No chart to export");
    expect(await readdir(directory)).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a history loads when its view opens, and Left and Right move over its days", async () => {
  const { history: before } = LAB;
  LAB.history = { metric: "speed", source: "models" };
  try {
    const day = (date: number, value: number) => ({ time: Date.UTC(2026, 11, date), value });
    const asked: string[][] = [];
    let fail = true;
    const loadDays = async (_: unknown, rows: { id: string }[]) => {
      asked.push(rows.map((row) => row.id));
      if (fail) throw new Error("HTTP 500 from test");
      return {
        series: { "atlas-max": [day(20, 71), day(21, 72), day(22, 73)], bravo: [day(22, 150)] },
        note: "last 3 days",
      };
    };
    const app = start(110, 24, labState(), {
      loadDays,
      demo: false,
      load: async () => ({ rows: LAB_ROWS, cached: false }),
    });
    await ready(app);
    expect(asked).toEqual([]);
    await app.keys("M");
    await ready(app, "No history: HTTP 500 from test. r tries again");
    expect(asked).toEqual([LAB_ROWS.map((row) => row.id)]);
    fail = false;
    await app.keys("r");
    await ready(app, "last 3 days");
    expect(asked).toHaveLength(2);
    expect(app.frame()).toContain("Atlas (max) · Speed t/s 73 · 2026-12-22");
    expect(app.frame()).toContain("←→ day");
    await app.keys(LEFT, LEFT, LEFT);
    expect(app.frame()).toContain("Speed t/s 71 · 2026-12-20");
    await app.keys(RIGHT);
    expect(app.frame()).toContain("Speed t/s 72 · 2026-12-21");
    await app.click("Bravo", 2);
    expect(app.frame()).toContain("Bravo · Speed t/s 150 · 2026-12-22");
    // A failed reload keeps the chart.
    fail = true;
    await app.keys("r");
    await ready(app, "Reload failed: HTTP 500 from test");
    expect(app.frame()).toContain("last 3 days");
  } finally {
    LAB.history = before;
  }
});
