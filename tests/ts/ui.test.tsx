import { expect, test } from "bun:test";
import { renderToString } from "ink";
import { demoStates } from "../../src/data/demo.ts";
import { boardById, DIRECTORY } from "../../src/directory.ts";
import {
  BOARDS,
  type Board,
  type BoardId,
  formatValue,
  type Row,
  type TabId,
  visibleRows,
} from "../../src/model.ts";
import { BODY_TOP, sidePaneWidth } from "../../src/tui/layout.ts";
import { Screen, type ScreenProps, screenView } from "../../src/tui/screen.tsx";
import {
  type BoardState,
  groupStep,
  initialState,
  mouseDecoder,
  resetStats,
  rowsFor,
  selectedIndex,
  setBest,
  toggleDeprecated,
} from "../../src/tui/state.ts";

const SIZES = [36, 47, 48, 60, 72, 80, 100, 120, 160, 220];
const HEIGHTS = [8, 11, 12, 16, 24, 40];
type Options = Partial<ScreenProps> & { state?: Partial<BoardState> };
function props(id: TabId, width: number, height: number, options: Options = {}): ScreenProps {
  const { state, ...rest } = options;
  const states = options.states ?? demoStates();
  states[id] = { ...states[id], ...state };
  return { width, height, active: BOARDS.findIndex((board) => board.id === id), ...rest, states };
}
function frame(id: TabId, width: number, height: number, options?: Options): string {
  return renderToString(<Screen {...props(id, width, height, options)} />, { columns: width });
}
/** Text of the cells that a click target covers. */
function hitText(frame: string, hit: { x: number; y: number; width: number }): string {
  let x = 0;
  let text = "";
  for (const { segment } of new Intl.Segmenter().segment(frame.split("\n")[hit.y] ?? "")) {
    if (x >= hit.x && x < hit.x + hit.width) text += segment;
    x += Bun.stringWidth(segment);
  }
  return text;
}
const model = (id: string, extra: Partial<Row>): Row => ({
  id,
  name: id,
  provider: "Lab",
  metrics: {},
  fields: {},
  ...extra,
});

test("every board, view and panel fits every supported size", () => {
  const states = demoStates();
  for (const width of SIZES)
    for (const height of HEIGHTS)
      for (const board of BOARDS)
        for (const view of board.views)
          for (const panel of [undefined, "details", "help"] as const) {
            const options = { states, state: { view }, panel, demo: true };
            const { lines } = screenView(props(board.id, width, height, options));
            const output = lines.map((line) => line.map((part) => part.text).join(""));
            expect(output).toHaveLength(height);
            expect(output.every((line) => Bun.stringWidth(line) <= width)).toBe(true);
            const text = output.join("\n");
            expect(text).toContain(board.short);
            expect(text).toContain("demo data");
            expect(text).toContain("q quit");
            expect(text).not.toContain("undefined");
          }
});

test("every click target lies inside the frame and its tab names its board", () => {
  for (const width of SIZES)
    for (const [active, board] of BOARDS.entries()) {
      const output = frame(board.id, width, 24);
      const { hits } = screenView(props(board.id, width, 24));
      for (const hit of hits) {
        expect(hit.x).toBeGreaterThanOrEqual(0);
        expect(hit.x + hit.width).toBeLessThanOrEqual(width);
        expect(hit.y).toBeLessThan(24);
      }
      const tabs = hits.filter((hit) => hit.action.type === "tab");
      expect(tabs.map((hit) => hitText(output, hit).trim()[0])).toEqual([..."123456"]);
      const tab = tabs[active];
      expect(tab && hitText(output, tab)).toContain(board.short);
    }
});

test("an 80-column tab bar names every board and separates the three kinds", () => {
  const line = frame("aa", 80, 24).split("\n")[0];
  expect(line).toContain("2 Slop │ 3 Tracker");
  expect(line).toContain("5 Daily │ 6 Resets");
  expect(frame("aa", 120, 24).split("\n")[0]).toContain("1 AA  2 Slopalytics");
});

test("tabs report loading and failed sources without color", () => {
  const states = demoStates();
  states.hot.loading = true;
  const loading = frame("aa", 100, 24, { states }).split("\n")[0];
  expect(loading).toContain("⠋4 Hot");
  expect(loading).toContain("Loading 5/6");
  states.hot.loading = false;
  states.hot.error = "HTTP 503";
  const failed = frame("aa", 100, 24, { states }).split("\n")[0];
  expect(failed).toContain("!4 Hot");
  expect(failed).toContain("1 failed");
  expect(frame("aa", 36, 8, { states }).split("\n")[0]).toContain("!4");
  expect(frame("aa", 100, 24).split("\n")[0]).not.toMatch(/Loading|failed/);
});

test("the smallest terminal shows five rows with their mode and metric", () => {
  const rows = Array.from({ length: 30 }, (_, i) =>
    model(`m${i}`, {
      model: `Model ${i}`,
      mode: "medium",
      metrics: { intelligence: 60 - i },
    }),
  );
  const lines = frame("aa", 36, 8, { state: { rows } }).split("\n");
  expect(lines[1]).toMatch(/Model\s+Mode\s+Intel ↓/);
  expect(lines[2]).toMatch(/^▌ {2}1 Model 0\s+med\s+60/);
  expect(lines[6]).toMatch(/5 Model 4\s+med\s+56/);
  expect(lines[7]).toContain("d boards  / find  ? help  q quit");
});

test("the mode has its own column and the default fallback stays in the details", () => {
  const output = frame("aa", 80, 24);
  const [, header, first] = output.split("\n");
  expect(header).toMatch(/Model\s+Mode\s+Intel ↓\s+\$\/M\s+t\/s\s+Cache\s+Context/);
  expect(first).toMatch(/^▌ {2}1 ▪ Claude Opus 5\.5\s+max\s+57\.6/);
  expect(output).not.toContain("Fallback");
  expect(frame("aa", 80, 40, { panel: "details" })).toContain("Default Fallback");
});

test("header click targets match the metric columns", () => {
  for (const id of ["aa", "tracker", "hot"] as const)
    for (const width of SIZES) {
      const output = frame(id, width, 24);
      const { hits } = screenView(props(id, width, 24));
      const board = BOARDS.find((board) => board.id === id);
      const sorts = hits.filter((hit) => hit.action.type === "sort");
      expect(sorts.length).toBeGreaterThan(0);
      for (const hit of sorts) {
        const { action } = hit;
        const column = board?.columns.find((c) => action.type === "sort" && c.key === action.key);
        expect(hit.y).toBe(BODY_TOP);
        const text = hitText(output, hit).trim();
        expect(
          [column?.short, column?.label].some((label) => label && text.startsWith(label)),
        ).toBe(true);
      }
    }
});

test("the active metric stays visible at every width", () => {
  for (const board of BOARDS.filter((board) => board.layout !== "calendar" && !board.groupField))
    for (const { key, ascending } of board.columns)
      for (const width of SIZES) {
        const state = { sort: key, ascending: Boolean(ascending) };
        expect(frame(board.id, width, 24, { state }).split("\n")[BODY_TOP]).toContain(
          ascending ? "↑" : "↓",
        );
      }
});

test("search keeps each row's rank from the unfiltered sort", () => {
  const output = frame("aa", 120, 20, { state: { filter: "qwen" } });
  expect(output).toMatch(/▌\s+3 ▪ Qwen/);
  expect(output).toContain("1/1 · filter: qwen");
  expect(output).toContain("Esc clear");
});

test("the wide pane ranks each metric and lists the model's other modes", () => {
  const output = frame("aa", 140, 36);
  expect(output).toMatch(/Intelligence\s+57\.6 {2}#1 \/ 4/);
  // Lower prices rank first and rows without a price do not count.
  expect(output).toMatch(/\$2\.94 {2}#1 \/ 2/);
  expect(output).toMatch(/MODES\s+Intel/);
  expect(output).toMatch(/│ high\s+53\.6/);
});

test("bestOnly keeps one mode per model and the selected model", () => {
  const state: BoardState = {
    ...demoStates().aa,
    rows: [
      model("a-max", { model: "A", mode: "max", metrics: { intelligence: 60, price: 9 } }),
      model("a-low", { model: "A", mode: "low", metrics: { intelligence: 40, price: 1 } }),
      model("b", { model: "B", metrics: { intelligence: 50, price: 5 } }),
    ],
    selectedId: "a-low",
  };
  const best = setBest(state, "modes");
  expect(rowsFor(best).map((row) => row.id)).toEqual(["a-max", "b"]);
  expect(best.selectedId).toBe("a-max");
  expect(rowsFor({ ...best, sort: "price", ascending: true }).map((row) => row.id)).toEqual([
    "a-low",
    "b",
  ]);
  expect(rowsFor({ ...best, ascending: true }).map((row) => row.id)).toEqual(["b", "a-max"]);
  expect(rowsFor(setBest(best, undefined))).toHaveLength(3);
});

test("AA uses bars because its price is the same for all modes", () => {
  const output = frame("aa", 80, 24, { state: { view: "chart" } });
  expect(output).toContain("Intelligence ↓   higher is better");
  expect(output).toMatch(/Claude Opus 5\.5\s+max\s+▪+ 57\.6/);
  expect(output).toMatch(/JT-35B-Flash\s+▪+▫+ 18\.7/);
  expect(
    frame("aa", 80, 24, { state: { view: "chart", sort: "price", ascending: true } }),
  ).toContain("lower is better");
});

test("tracker puts the date first and shows the release or leak stage", () => {
  const lines = frame("tracker", 60, 24).split("\n");
  expect(lines[2]).toMatch(/^▌2026-10-22\s+MiniCPM-OCR 1\.0\s+leak/);
  expect(lines[3]).toContain("release");
});

test("story lists keep complete titles and show the selected summary", () => {
  const states = demoStates();
  for (const width of [80, 120, 160]) {
    const hot = frame("hot", width, 24);
    for (const row of states.hot.rows) expect(hot).toContain(row.name);
    const daily = frame("daily", width, 24);
    expect(daily).toMatch(/模型发布\/更新 2/);
    expect(daily).toContain("3T");
  }
});

test("section steps move between the first stories of the daily report", () => {
  const { rows } = demoStates().daily;
  const second = rows.findIndex((row) => row.fields.Section !== rows[0]?.fields.Section);
  expect(second).toBeGreaterThan(0);
  expect(groupStep(rows, 1, "Section", 1)).toBe(second);
  expect(groupStep(rows, second, "Section", -1)).toBe(0);
  expect(groupStep(rows, 0, "Section", -1)).toBe(0);
});

test("resets show the calendar and the events on one screen", () => {
  const output = frame("resets", 80, 24);
  expect(output).toContain("October 2026");
  expect(output).toMatch(/▌2026-10-23 ● Usage reset\s+likely/);
  expect(output).toContain("Landing tomorrow");
  expect(frame("resets", 36, 8)).toMatch(/▌2026-10-23 ● Usage reset\s+likely/);
});

test("partial reset history is labeled and hides the 90-day statistics", () => {
  const warning = "Recent events only; full history rate limited until 12:30:00 UTC";
  for (const [width, height] of [
    [36, 8],
    [80, 24],
    [140, 36],
  ] as const) {
    const output = frame("resets", width, height, { state: { partial: true, warning } });
    expect(output).toContain("Recent events only");
    expect(output).not.toMatch(/median gap|2 resets/);
  }
  expect(frame("resets", 80, 24, { state: { partial: true, warning } })).toContain(
    "90-day statistics unavailable",
  );
});

test("reset statistics use effective timestamps within the past 90 days", () => {
  const stats = resetStats(demoStates().resets.rows, Date.parse("2026-10-24T15:00:00Z"));
  expect(stats.resets).toBe(2);
  expect(stats.credits).toBe(2);
  expect(stats.medianDays?.toFixed(1)).toBe("2.9");
});

test("the status line reports the most important message", () => {
  const status = (options: Options) => frame("aa", 80, 24, options).split("\n")[22];
  const state = { warning: "Release dates unavailable", updated: Date.UTC(2026, 9, 24, 5, 20) };
  expect(status({ state: { updated: state.updated } })).toMatch(/ 1\/4\s+updated 05:20 UTC/);
  expect(status({ state })).toContain("Release dates unavailable");
  expect(status({ state: { ...state, error: "HTTP 503" } })).toContain("Reload failed: HTTP 503");
  expect(status({ state: { ...state, error: "HTTP 503" }, message: "Copied" })).toContain("Copied");
  expect(status({ state: { cached: true } })).toContain("cached");
});

test("the m hint names the view it switches to and boards with one view have none", () => {
  expect(frame("aa", 120, 24)).toContain("m bars");
  expect(frame("aa", 120, 24, { state: { view: "chart" } })).toContain("m scatter");
  for (const id of ["tracker", "hot", "daily", "resets"] as const)
    expect(frame(id, 160, 24)).not.toMatch(/ m (table|bars|scatter|stack|range)/);
});

test("a finished empty board, loading and a fetch error show distinct actions", () => {
  const empty = { rows: [] };
  expect(frame("aa", 36, 8, { state: empty })).toContain("No data");
  expect(frame("aa", 36, 8, { state: empty })).toContain("r reload");
  const loading = frame("aa", 36, 8, { state: { ...empty, loading: true } });
  expect(loading).toContain("Fetching");
  expect(loading).not.toContain("retry");
  const failed = frame("aa", 36, 8, { state: { ...empty, error: "HTTP 503" } });
  expect(failed).toContain("HTTP 503");
  expect(failed).toContain("r retry");
});

test("details are complete at the smallest size and report the scroll position", () => {
  const seen = new Set<string>();
  const { panelMax } = screenView(props("aa", 36, 8, { panel: "details" }));
  expect(panelMax).toBeGreaterThan(0);
  for (let panelOffset = 0; panelOffset <= panelMax; panelOffset++)
    for (const line of frame("aa", 36, 8, { panel: "details", panelOffset })
      .split("\n")
      .slice(1, 6))
      seen.add(line);
  const text = [...seen].join("\n");
  for (const part of ["Intelligence", "Cache write", "2026-", "MODES", "↗"])
    expect(text).toContain(part);
  expect(frame("aa", 80, 12, { panel: "help" })).toMatch(/1–9\/\d+/);
});

test("the wide pane scrolls in place while the list stays visible", () => {
  const daily = BOARDS.find((board) => board.id === "daily");
  expect(daily ? sidePaneWidth(daily, 140, 16) : 0).toBeGreaterThan(50);
  const output = frame("daily", 120, 16, { panel: "details" });
  expect(output).toContain("▌  1");
  expect(output).toContain("↑↓ scroll");
});

test("details scroll hints show only when they add something", () => {
  expect(frame("aa", 80, 40, { panel: "details" })).not.toContain("↑↓ scroll");
  expect(frame("aa", 80, 12, { panel: "details" })).toContain("↑↓ scroll");
});

test("help opens with the keys of the active board", () => {
  const keys = (id: TabId) => frame(id, 80, 40, { panel: "help" }).split("Navigation")[0];
  expect(keys("aa")).toContain("Best mode of each model");
  expect(keys("slop")).toContain("Pin the variant");
  expect(keys("daily")).toContain("next section");
  expect(keys("resets")).toContain("next month");
  expect(keys("tracker")).not.toContain("metric");
});

test("AND search and null-last sort preserve source data", () => {
  const rows = [
    model("1", { name: "Model Alpha", metrics: { price: null } }),
    model("2", { name: "Model Beta", metrics: { price: 1 } }),
  ];
  expect(visibleRows(rows, "lab beta", "price", true).map((r) => r.id)).toEqual(["2"]);
  expect(visibleRows(rows, "", "price", false).map((r) => r.id)).toEqual(["2", "1"]);
  expect(rows[0]?.id).toBe("1");
});

test("mouse parser handles split and combined SGR reports", () => {
  const decode = mouseDecoder();
  expect(decode("\x1b[<0;12;")).toEqual([]);
  expect(decode("7M\x1b[<64;12;7M")).toEqual([
    { button: 0, x: 11, y: 6, released: false },
    { button: 64, x: 11, y: 6, released: false },
  ]);
});

test("values that round up to the next unit use that unit", () => {
  expect(formatValue(999_940_000, "tokens")).toBe("999.9M");
  expect([0, 0.00004, 0.00481, 0.0123].map((value) => formatValue(value, "money"))).toEqual([
    "$0.00",
    "<$0.0001",
    "$0.0048",
    "$0.01",
  ]);
  expect(formatValue(Date.UTC(2026, 8, 1), "day")).toBe("2026-09-01");
  expect(formatValue(1_534_800_000, "tokens")).toBe("1.5B");
  expect([999, 999.6, 999_949, 999_999].map((value) => formatValue(value, "tokens"))).toEqual([
    "999",
    "1k",
    "999.9k",
    "1M",
  ]);
  expect([59.9, 59.96, 3596, 3599].map((value) => formatValue(value, "duration"))).toEqual([
    "59.9s",
    "1.0m",
    "59.9m",
    "1.0h",
  ]);
});

/** A directory board on screen, with its own rows. */
function opened(id: BoardId, width: number, height: number, state: Partial<BoardState>) {
  const states = demoStates();
  states[id] = { ...initialState(boardById(id) as Board), loading: false, ...state };
  const view = screenView({ width, height, active: 0, choice: id, states });
  const text = view.lines.map((line) => line.map((part) => part.text).join(""));
  return { ...view, text };
}
/** Rows that are hard to fit: long names, negative ratings, large amounts and an empty column. */
function hardRows(id: BoardId, count: number): Row[] {
  const { columns } = boardById(id) as Board;
  const name = "An unusually long model name that goes well past sixty characters (preview)";
  return Array.from({ length: count }, (_, i) =>
    model(`${i}`, {
      name: i ? `τ³ ${name} ${i}` : name,
      provider: "A provider with a long name",
      ...(i % 2 ? { model: name, mode: "non-reasoning", modeOrder: 0 } : {}),
      metrics: Object.fromEntries(
        columns.map((column, at) => [
          column.key,
          at === columns.length - 1 && at > 0
            ? null
            : column.format === "elo"
              ? 300 - 40 * i
              : column.format === "money"
                ? 123_456.7 / (i + 1)
                : column.format === "tokens"
                  ? 1_234_000 * (i + 1)
                  : i + 0.5,
        ]),
      ),
    }),
  );
}

test("every directory board fits every size and keeps its active metric in view", () => {
  // Boards with the same columns have the same layout.
  const layouts = new Map(
    DIRECTORY.slice(1).map((board) => [JSON.stringify([board.columns, board.nameLabel]), board]),
  );
  for (const board of layouts.values()) {
    const rows = hardRows(board.id, 8);
    for (const width of SIZES)
      for (const { key, ascending } of board.columns)
        for (const view of board.views) {
          const state = { rows, sort: key, ascending: Boolean(ascending), view };
          const { text, hits } = opened(board.id, width, 24, state);
          expect(text).toHaveLength(24);
          expect(text.filter((line) => Bun.stringWidth(line) > width)).toEqual([]);
          expect(text[BODY_TOP]).toContain(ascending ? "↑" : "↓");
          expect(text.join("\n")).not.toMatch(/undefined|NaN/);
          const sorts = hits.filter((hit) => hit.action.type === "sort");
          expect(sorts.length).toBeGreaterThan(0);
          for (const hit of sorts) {
            const column = board.columns.find(
              (c) => hit.action.type === "sort" && c.key === hit.action.key,
            );
            const header = hitText(text.join("\n"), hit).trim().slice(0, 3);
            expect([column?.short, column?.label].some((label) => label?.startsWith(header))).toBe(
              true,
            );
          }
        }
  }
}, 60_000);

test("a list of 436 rows reaches its last rank", () => {
  const rows = hardRows("aa/providers", 436);
  const { text } = opened("aa/providers", 80, 24, { rows, selectedId: "0" });
  expect(text.join("\n")).toContain("436/436");
  expect(text.join("\n")).toMatch(/▌436 /);
});

test("the interval shows only beside its Elo", () => {
  for (const id of ["aa/aa-briefcase", "aa/text-to-image", "aa/speech-to-speech-elo"] as const) {
    const rows = hardRows(id, 6);
    for (let width = 36; width <= 220; width++)
      // Every other metric takes its place like the last one does.
      for (const { key, ascending } of boardById(id)?.columns.filter(
        ({ format }, i, all) => format === "elo" || format === "interval" || i === all.length - 1,
      ) ?? []) {
        const state = { rows, sort: key, ascending: Boolean(ascending) };
        const header = opened(id, width, 24, state).text[BODY_TOP]?.split("│")[0] ?? "";
        if (header.includes("95%")) expect(header).toMatch(/Elo( ↓)?\s+95%/);
        if (key === "interval") expect(header).toMatch(/Elo\s+95% ↑/);
      }
  }
}, 60_000);

test("bars of negative ratings start at the lowest value", () => {
  const rated = (ratings: number[]) =>
    ratings.map((elo, i) =>
      model(`m${i}`, { metrics: { elo, interval: 5, samples: 9, listPrice: null } }),
    );
  const chart = (rows: Row[]) => opened("aa/text-to-image", 80, 24, { rows, view: "chart" }).text;
  const cells = (line = "") => line.split("▪").length - 1;
  const text = chart(rated([200, 0, -200]));
  const [best = 0, middle = 0, worst] = text.slice(2, 5).map(cells);
  expect(best).toBeGreaterThan(30);
  expect(Math.abs(best - 2 * middle)).toBeLessThanOrEqual(1);
  expect(worst).toBe(0);
  expect(text[BODY_TOP]).toContain("from -200");
  expect(text[2]).toContain("200 ±5");
  // All ratings below zero still differ.
  const below = chart(rated([-100, -300]));
  expect(below.slice(2, 4).map(cells)).toEqual([best, 0]);
  // Without a negative value, the bars start at zero as before.
  const above = chart(rated([200, 100]));
  expect(above[BODY_TOP]).not.toContain("from");
  expect(Math.abs(cells(above[2]) - 2 * cells(above[3]))).toBeLessThanOrEqual(1);
});

test("details keep long metric labels and large values whole", () => {
  const id = "aa/artificial-analysis-intelligence-index";
  const metrics = { intelligence: 50, price: 12_345.6, time: 9, tokens: 1e6 };
  const rows = [model("a", { metrics })];
  for (const [width, height] of [
    [80, 40],
    [160, 40],
  ] as const) {
    const { text } = opened(id, width, height, { rows });
    const all = text.join("\n");
    if (width < 116) continue;
    expect(all).toMatch(/Output tokens \/ task\s+1M/);
    expect(all).toMatch(/Cost \/ task\s+\$12345\.60/);
  }
});

const AGED = "aa/tau3-banking";
const mode = (id: string, name: string, score: number, extra: Partial<Row> = {}): Row =>
  model(id, { name, model: name, metrics: { score }, ...extra });
const aged = [
  mode("a", "Atlas", 0.9, { mode: "max", modeOrder: 60, deprecated: true }),
  mode("b", "Bravo", 0.8),
  mode("c", "Retired", 0.7, { deprecated: true }),
  mode("d", "Atlas", 0.5, { mode: "low", modeOrder: 20 }),
];
const agedState = (state: Partial<BoardState> = {}): BoardState => ({
  ...initialState(boardById(AGED) as Board),
  loading: false,
  rows: aged,
  ...state,
});
const ids = (state: BoardState) => rowsFor(state).map((row) => row.id);
const chosen = (state: BoardState) => rowsFor(state)[selectedIndex(state)]?.id;

test("deprecated rows stay hidden until x, also from best modes", () => {
  expect(ids(agedState())).toEqual(["b", "d"]);
  expect(ids(toggleDeprecated(agedState()))).toEqual(["a", "b", "c", "d"]);
  const best = setBest(agedState(), "modes");
  expect(ids(best)).toEqual(["b", "d"]);
  expect(ids(toggleDeprecated(best))).toEqual(["a", "b", "c"]);
});

test("the selection survives the deprecated toggle by ID", () => {
  expect(chosen(toggleDeprecated(agedState()))).toBe("b");
  const shown = toggleDeprecated(agedState({ selectedId: "d" }));
  expect(chosen(shown)).toBe("d");
  // A hidden choice returns when its row shows again.
  const hidden = toggleDeprecated({ ...shown, selectedId: "c" });
  expect(chosen(hidden)).not.toBe("c");
  expect(chosen(toggleDeprecated(hidden))).toBe("c");
});

test("counts, ranks, bars and details agree on the hidden rows", () => {
  const view = (state: Partial<BoardState>, width = 140) =>
    opened(AGED, width, 40, { rows: aged, ...state }).text.join("\n");
  const hidden = view({});
  expect(hidden).toContain("1/2 · 2 deprecated hidden");
  expect(hidden).toContain("x show deprecated");
  expect(hidden).toMatch(/Score\s+80\.0% {2}#1 \/ 2/);
  expect(hidden).not.toContain("Retired");
  expect(view({ selectedId: "d" })).not.toContain("MODES");
  const shown = view({ showDeprecated: true, selectedId: "d" });
  expect(shown).toContain("4/4 · deprecated shown");
  expect(shown).toContain("x hide deprecated");
  expect(shown).toContain("MODES");
  expect(shown).not.toContain("Deprecated:");
  expect(view({ showDeprecated: true, selectedId: "c" })).toContain("Deprecated:");
  // The longest bar is the best listed row.
  const bar = (output: string) => (output.match(/Bravo.*/)?.[0].split("▫").length ?? 0) - 1;
  expect(bar(view({ view: "chart" }, 80))).toBe(0);
  expect(bar(view({ view: "chart", showDeprecated: true }, 80))).toBeGreaterThan(0);
  expect(view({ filter: "retired" })).toContain("x shows 1 deprecated row");
  expect(view({ filter: "retired" })).toContain("x show deprecated");
});

test("a board whose rows are all deprecated shows them and says so", () => {
  const rows = aged.map((row) => ({ ...row, deprecated: true }));
  const { text } = opened(AGED, 140, 24, { rows });
  expect(text.join("\n")).toContain("1/4 · all deprecated, shown");
  expect(text.join("\n")).toContain("Retired");
  expect(text.join("\n")).not.toMatch(/x (show|hide)/);
  expect(opened(AGED, 36, 8, { rows }).text.join("\n")).toContain("all deprecated");
});

test("the hidden count shows beside a warning when both fit, and at small heights", () => {
  const warning = "30 of 116 models: the site's default selection";
  const status = (width: number, height: number) =>
    opened(AGED, width, height, { rows: aged, warning }).text.at(-2) ?? "";
  expect(status(120, 24)).toContain(warning);
  expect(status(120, 24)).toContain("2 deprecated hidden");
  expect(status(48, 24)).toContain("30 of 116 models");
  expect(opened(AGED, 36, 8, { rows: aged }).text.at(-2)).toContain("2 deprecated hidden");
  // The time of the last load gives way to the count.
  const updated = Date.UTC(2026, 9, 24, 5, 20);
  expect(opened(AGED, 36, 8, { rows: aged, updated }).text.at(-2)).toContain("2 deprecated hidden");
  expect(opened(AGED, 80, 24, { rows: aged, updated }).text.at(-2)).toContain("updated 05:20 UTC");
  // It also gives way when a warning or a filter and the count need its cells.
  const noted = opened(AGED, 80, 24, { rows: aged, warning, updated }).text.at(-2);
  expect(noted).toContain(warning);
  expect(noted).toContain("2 deprecated hidden");
  const filter = "a".repeat(8);
  const named = aged.map((row) => ({ ...row, name: `${row.name} ${filter}` }));
  const filtered = opened(AGED, 60, 24, { rows: named, filter, updated }).text.at(-2);
  expect(filtered).toContain(`filter: ${filter}`);
  expect(filtered).toContain("2 deprecated hidden");
});

test("help lists x only for a board with deprecated rows", () => {
  const help = (rows: Row[]) => {
    const states = demoStates();
    states[AGED] = agedState({ rows });
    const props = { width: 100, height: 80, active: 0, choice: AGED, states } as const;
    return renderToString(<Screen {...props} panel="help" />, { columns: 100 });
  };
  expect(help(aged)).toContain("Show / hide deprecated models");
  expect(help(aged.map((row) => ({ ...row, deprecated: false })))).not.toContain("deprecated");
});
