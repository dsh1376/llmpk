import { afterAll, beforeAll, expect, test } from "bun:test";
import { demoStates } from "../../src/data/demo.ts";
import { col } from "../../src/model.ts";
import { openList } from "../../src/tui/listpanel.ts";
import { type ScreenProps, screenView } from "../../src/tui/screen.tsx";
import type { BoardState } from "../../src/tui/state.ts";
import type { Action, Hit, Line } from "../../src/tui/text.ts";
import { addLab, LAB, LAB_ID, LAB_ROWS, labRow, labState, recordedCharts, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const textOf = (line: Line) => line.map((part) => part.text).join("");
function screen(
  width: number,
  height: number,
  state: BoardState,
  props: Partial<ScreenProps> = {},
) {
  const states = demoStates();
  states[LAB_ID as `aa/${string}`] = state;
  const view = screenView({
    width,
    height,
    active: 0,
    choice: LAB_ID,
    states,
    ...props,
  });
  const text = view.lines.map(textOf);
  return { ...view, text, footer: text.at(-1) ?? "" };
}
/** Text of the cells that a click target covers. */
function hitText(lines: string[], hit: Hit): string {
  let x = 0;
  let text = "";
  for (const { segment } of new Intl.Segmenter().segment(lines[hit.y] ?? "")) {
    if (x >= hit.x && x < hit.x + hit.width) text += segment;
    x += Bun.stringWidth(segment);
  }
  return text;
}
const hitsOf = (view: ReturnType<typeof screen>, type: Action["type"]) =>
  view.hits.filter((hit) => hit.action.type === type).map((hit) => hitText(view.text, hit));

const marked = ["atlas-max", "bravo", "cedar", "delta"];
const listOf = (kind: "filters" | "metrics" | "categories", state: BoardState) => ({
  list: openList(LAB, state, kind),
});
const SIZES = [
  [36, 8],
  [47, 11],
  [80, 24],
  [115, 30],
  [116, 16],
  [160, 40],
] as const;

test("every view, list and panel fits every size", () => {
  const state = labState({ slices: SLICES, marked, traits: { weights: ["Open", "Closed"] } });
  const frames: [BoardState, Partial<ScreenProps>][] = [
    ...(["table", "chart", "scatter", "stack", "range"] as const).map(
      (view): [BoardState, Partial<ScreenProps>] => [{ ...state, view }, {}],
    ),
    [state, listOf("filters", state)],
    [state, listOf("metrics", state)],
    [state, listOf("categories", state)],
    [state, { panel: "compare" }],
    [state, { panel: "compare", compareFrom: 2, panelOffset: 99 }],
    [state, { panel: "details" }],
    [state, { panel: "help" }],
    [{ ...state, filter: "zzz" }, {}],
    [{ ...state, slice: "story" }, {}],
  ];
  for (const [width, height] of SIZES)
    for (const [shown, props] of frames) {
      const view = screen(width, height, shown, props);
      const where = `${width}x${height} ${shown.view} ${props.panel ?? props.list?.kind ?? ""}`;
      expect(view.text, where).toHaveLength(height);
      expect(
        view.text.filter((line) => Bun.stringWidth(line) > width),
        where,
      ).toEqual([]);
      expect(view.text.join("\n"), where).not.toMatch(/undefined|NaN|\[object/);
      for (const hit of view.hits) {
        expect(hit.y, where).toBeGreaterThanOrEqual(0);
        expect(hit.y, where).toBeLessThan(height);
        expect(hit.x + hit.width, where).toBeLessThanOrEqual(width);
      }
    }
});

test("click targets cover the text that they act on", () => {
  const state = labState({ slices: SLICES, view: "scatter" });
  const scatter = screen(110, 30, state);
  // The name of the axis steps to the next one, as its right arrow does.
  const options = ["‹", "›", "‹", "$/M", "›", "Linear", "Log", "[x] Pareto", "[x] Labels"];
  expect(hitsOf(scatter, "board")).toEqual(options);
  expect(hitsOf(scatter, "list")).toEqual(["Overall"]);
  // The narrow option line keeps its targets on its text.
  const narrow = screen(36, 8, state);
  expect(hitsOf(narrow, "list")).toEqual(["Overall"]);
  for (const text of hitsOf(narrow, "board")) expect(["‹", "›", "$/M", "Log"]).toContain(text);
  const filters = screen(80, 24, labState(), listOf("filters", labState()));
  // The cursor marker is part of its entry.
  const entries = hitsOf(filters, "pick").map((text) => text.replace(/▌|\s+/g, " ").trim());
  expect(entries.map((text) => text.replace(/ +/g, " "))).toEqual([
    "Clear all filters",
    "[ ] Acme 3",
    "[ ] Borealis 1",
    "[ ] Cirrus 1",
    "[ ] Closed 3",
    "[ ] Open 2",
    "[ ] Large 3",
    "[ ] Small 2",
    "[ ] text 5",
    "[ ] image 1",
  ]);
  const compare = screen(40, 16, labState({ marked }), { panel: "compare" });
  expect(hitsOf(compare, "page")).toEqual(["‹", "›"]);
});

test("the footer offers the keys of the view, the list or the panel", () => {
  // Wide enough for every hint.
  const footer = (state: BoardState, props: Partial<ScreenProps> = {}) =>
    screen(230, 40, state, props).footer;
  const table = footer(labState());
  for (const hint of ["/ find", "f filter", "Enter details", "m bars", "? help", "q quit"])
    expect(table).toContain(hint);
  for (const hint of ["Space mark", "c compare", "w web", "s sort", "v best modes"])
    expect(table).toContain(hint);
  expect(table).not.toMatch(/X axis|breakdown|measure|category|clear marks|e export/);
  const scatter = footer(labState({ view: "scatter", marked: ["bravo"], slices: SLICES }));
  for (const hint of ["m stack", "a X axis", "e export", "t category", "C clear marks"])
    expect(scatter).toContain(hint);
  expect(footer(labState({ view: "stack" }))).toContain("b breakdown");
  expect(footer(labState({ view: "range" }))).toContain("b measure");
  // The space hint says what Space does to the selected row.
  expect(footer(labState({ marked: ["atlas-max"] }))).toContain("Space unmark");
  expect(footer(labState({ traits: { weights: ["Open"] } }))).toContain("Esc clear");
  const filters = footer(labState(), listOf("filters", labState()));
  expect(filters).toBe(" ↑↓ move  Space toggle  Esc close  Type search  Ctrl-C quit");
  expect(footer(labState(), listOf("metrics", labState()))).toContain("Enter sort");
  expect(
    footer(labState({ slices: SLICES }), listOf("categories", labState({ slices: SLICES }))),
  ).toContain("Enter open");
  expect(footer(labState({ marked }), { panel: "compare" })).toBe(
    " Esc close  C clear marks  ? help  q quit",
  );
  expect(screen(40, 16, labState({ marked }), { panel: "compare" }).footer).toContain("←→ models");
});

test("the footer stays complete at 36x8", () => {
  const footer = (state: BoardState, props: Partial<ScreenProps> = {}) =>
    screen(36, 8, state, props).footer;
  expect(footer(labState())).toBe(" d boards  / find  ? help  q quit");
  expect(footer(labState(), listOf("filters", labState()))).toBe(
    " ↑↓ move  Space toggle  Esc close",
  );
  expect(footer(labState({ marked }), { panel: "compare" })).toBe(
    " ↑↓ scroll  ←→ models  Esc close",
  );
  const empty = labState({ traits: { weights: ["Open"], creator: ["Acme"] } });
  expect(footer(empty)).toBe(" Esc clear  f filter  q quit");
});

test("the status line says what filters the rows and how many remain", () => {
  const status = (state: BoardState, width = 100) => screen(width, 24, state).text.at(-2) ?? "";
  expect(status(labState())).toContain("1/5");
  expect(status(labState())).not.toContain(" of ");
  expect(status(labState({ traits: { weights: ["Open"] } }))).toContain("1/2 of 5 · weights: Open");
  const two = { creator: ["Acme"], size: ["Small"] };
  expect(status(labState({ traits: two }))).toContain("1/1 of 5 · creator: Acme · size: Small");
  expect(status(labState({ traits: two, filter: "del" }))).toContain("size: Small · filter: del");
  const many = { creator: ["Acme", "Borealis", "Cirrus"] };
  expect(status(labState({ traits: many }))).toContain("creator: 3 selected");
});

test("the active metric shows in the table and the bars, also an extra one", () => {
  for (const view of ["table", "chart"] as const)
    for (const [width, height] of SIZES) {
      const shown = screen(width, height, labState({ view, sort: "cost", ascending: true }));
      const where = `${view} ${width}x${height}`;
      expect(shown.text.join("\n"), where).toMatch(/Cost[^\n]*↑/);
      expect(shown.text.join("\n"), where).toContain("$1.00");
    }
});

test("bars scale to the rows that the trait filters leave", () => {
  const bars = (state: BoardState) =>
    screen(80, 24, { ...state, view: "chart" }).text.find((line) => line.includes("Bravo")) ?? "";
  const cells = (line: string) => line.match(/█/g)?.length ?? 0;
  // Without the filters, Atlas with 60 is the longest bar.
  expect(cells(bars(labState({ traits: { weights: ["Open"] } })))).toBeGreaterThan(
    cells(bars(labState())) + 3,
  );
});

test("chart status shows, and a wide list keeps the table beside it", () => {
  expect(screen(80, 24, labState({ view: "scatter" })).text.at(-2)).toContain(
    "1/5 · Atlas (max) · Intelligence 60 · $/M $9.00",
  );
  const state = labState();
  const wide = screen(160, 40, state, listOf("filters", state));
  expect(wide.text[2]).toContain("Atlas");
  expect(wide.text[2]).toContain("┃ Clear all filters");
});

test("a chart of rows has its scrollbar where the table has it, also beside the pane", () => {
  const rows = Array.from({ length: 60 }, (_, i) =>
    labRow({
      id: `m${i}`,
      name: `Model ${i}`,
      creator: "Acme",
      intelligence: 90 - i,
      price: i + 1,
    }),
  );
  const show = (view: BoardState["view"], width: number, height: number) =>
    screen(width, height, labState({ rows, view }));
  const column = (view: ReturnType<typeof screen>) =>
    view.hits.find((hit) => hit.action.type === "scroll")?.x;
  for (const [width, height] of [
    [80, 24],
    [160, 40],
  ] as const)
    for (const view of ["stack", "range"] as const) {
      const table = show("table", width, height);
      const chart = show(view, width, height);
      expect(column(chart), `${view} ${width}x${height}`).toBe(column(table) as number);
    }
  // With no scrollbar, the divider of the pane keeps its column.
  const divider = (view: BoardState["view"]) =>
    screen(160, 40, labState({ view })).text[10]?.indexOf("│");
  expect(divider("stack")).toBe(divider("table") as number);
  // The scrollbar stays out of an exported image.
  const stack = show("stack", 80, 24);
  expect(stack.chart?.map(textOf).join("\n")).not.toContain("┃");
});

test("the scale and Pareto options show exactly where the chart can use them", () => {
  const { axes, extra } = LAB;
  LAB.extra = [
    ...(extra ?? []),
    col("released", "Released", "day", false),
    col("share", "Share", "percent", false),
    col("delta", "Delta score", "number", false),
    col("gain", "Gain", "number", false),
    col("fee", "Fee", "money", true),
  ];
  LAB.axes = ["released", "share", "delta", "gain", "fee"];
  // `delta` has a negative value and `fee` a free row: only an amount keeps its log scale, and
  // only an amount starts with it.
  const rows = LAB_ROWS.map((row, i) => ({
    ...row,
    metrics: {
      ...row.metrics,
      released: Date.UTC(2026, i, 1),
      share: (i + 1) / 10,
      delta: i - 2,
      gain: 1 + i * 10,
      fee: i * 3,
    },
  }));
  try {
    for (const xKey of LAB.axes) {
      // Wide enough for every option and hint.
      const view = screen(230, 30, labState({ rows, view: "scatter", xKey }));
      const drawn = (linear?: boolean) =>
        screen(230, 30, labState({ rows, view: "scatter", xKey, linear }))
          .text.slice(2, -2)
          .join("\n")
          .includes("log scale");
      expect(drawn(), xKey).toBe(xKey === "fee");
      expect(drawn(true), xKey).toBe(false);
      const offered = xKey === "gain" || xKey === "fee";
      expect(drawn(false), xKey).toBe(offered);
      expect(view.text[1]?.includes("L Linear Log"), xKey).toBe(offered);
      expect(view.footer.includes("L linear"), xKey).toBe(xKey === "fee");
      expect(view.footer.includes("L log"), xKey).toBe(xKey === "gain");
      // A date has no better end, so it has no Pareto line.
      expect(view.text[1]?.includes("Pareto"), xKey).toBe(xKey !== "released");
      expect(view.footer.includes("p Pareto"), xKey).toBe(xKey !== "released");
    }
  } finally {
    LAB.axes = axes;
    LAB.extra = extra;
  }
});

test("an option with one choice shows its name without its key", () => {
  const { axes, stacks, ranges } = LAB;
  LAB.axes = ["price"];
  LAB.stacks = stacks?.slice(0, 1);
  LAB.ranges = ranges?.slice(0, 1);
  try {
    const cases = [
      ["scatter", "X $/M", "X axis"],
      ["stack", "Breakdown Cost per task", "b breakdown"],
      ["range", "Measure Output speed", "b measure"],
    ] as const;
    for (const [view, name, hint] of cases) {
      const drawn = screen(230, 30, labState({ view }));
      expect(drawn.text[1], view).toContain(name);
      expect(drawn.text[1], view).not.toMatch(/[‹›]/);
      expect(drawn.footer, view).not.toContain(hint);
    }
  } finally {
    LAB.axes = axes;
    LAB.stacks = stacks;
    LAB.ranges = ranges;
  }
});

test("v shows only where the rows can be grouped", () => {
  expect(screen(230, 30, labState()).footer).toContain("v best modes");
  const { variants, hideProvider } = LAB;
  LAB.variants = false;
  LAB.hideProvider = true;
  try {
    const rows = LAB_ROWS.map(({ traits, ...row }) => row);
    expect(screen(230, 30, labState({ rows })).footer).not.toMatch(/ v (best|all)/);
    // A grouping that is on can still be turned off.
    const grouped = labState({ rows, bestCreators: true });
    expect(screen(230, 30, grouped).footer).toContain("v all rows");
  } finally {
    LAB.variants = variants;
    LAB.hideProvider = hideProvider;
  }
});

test("a chart line of the full width keeps the edge, also beside the focused pane", () => {
  const stack: ScreenProps["charts"] = {
    ...recordedCharts([]),
    stack: (_board, _state, width, height) => ({
      lines: Array.from({ length: height }, () => [
        { text: " ".repeat(width - 6) },
        { text: "legend" },
      ]),
      hits: [],
    }),
  };
  for (const [panel, edge] of [
    [undefined, "│"],
    ["details", "┃"],
  ] as const) {
    const view = screen(160, 40, labState({ view: "stack" }), { panel, charts: stack });
    expect(view.text[6], String(panel)).toContain(`legen${edge}`);
    expect(Bun.stringWidth(view.text[6] ?? "")).toBe(160);
  }
});

test("bars of a metric without a better end say no direction, and days start at the first one", () => {
  const { extra } = LAB;
  LAB.extra = [
    ...(extra ?? []),
    col("size", "Parameters", "number", null),
    col("released", "Release date", "day", null),
  ];
  const rows = LAB_ROWS.map((row, i) => ({
    ...row,
    metrics: { ...row.metrics, size: 10 + i, released: Date.UTC(2026, i, 1) },
  }));
  try {
    const bars = (sort: string) =>
      screen(100, 24, labState({ rows, view: "chart", sort, ascending: false })).text;
    expect(bars("size").join("\n")).not.toContain("is better");
    expect(bars("intelligence").join("\n")).toContain("higher is better");
    const days = bars("released").slice(1, -2);
    expect(days[0]).toContain("Release date ↓   from 2026-01-01");
    expect(days.join("\n")).not.toContain("00:00");
    const filled = days
      .slice(1, 6)
      .map((line) => [...line.slice(8)].filter((c) => c === "█").length);
    expect(filled).toEqual(filled.toSorted((a, b) => b - a));
    expect(new Set(filled).size).toBe(5);
    expect(filled.at(-1)).toBe(0);
  } finally {
    LAB.extra = extra;
  }
});
