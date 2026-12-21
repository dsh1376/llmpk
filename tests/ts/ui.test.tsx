import { expect, test } from "bun:test";
import { renderToString } from "ink";
import { demoStates } from "../../src/data/demo.ts";
import { BOARDS, type BoardId, formatValue, type Row, visibleRows } from "../../src/model.ts";
import { BODY_TOP, sidePaneWidth } from "../../src/tui/layout.ts";
import { Screen, type ScreenProps, screenView } from "../../src/tui/screen.tsx";
import {
  type BoardState,
  groupStep,
  mouseDecoder,
  resetStats,
  rowsFor,
  toggleBestOnly,
} from "../../src/tui/state.ts";

const SIZES = [36, 47, 48, 60, 72, 80, 100, 120, 160, 220];
const HEIGHTS = [8, 11, 12, 16, 24, 40];
type Options = Partial<ScreenProps> & { state?: Partial<BoardState> };
function props(id: BoardId, width: number, height: number, options: Options = {}): ScreenProps {
  const { state, ...rest } = options;
  const states = options.states ?? demoStates();
  states[id] = { ...states[id], ...state };
  return { width, height, active: BOARDS.findIndex((board) => board.id === id), ...rest, states };
}
function frame(id: BoardId, width: number, height: number, options?: Options): string {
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
      expect(tabs.map((hit) => hitText(output, hit).trim()[0])).toEqual([..."1234567"]);
      const tab = tabs[active];
      expect(tab && hitText(output, tab)).toContain(board.short);
    }
});

test("an 80-column tab bar names every board and separates the three kinds", () => {
  const line = frame("aa", 80, 24).split("\n")[0];
  expect(line).toContain("3 Slop │ 4 Tracker");
  expect(line).toContain("6 Daily │ 7 Resets");
  expect(frame("aa", 120, 24).split("\n")[0]).toContain("2 FrontierCode  3 Slopalytics");
});

test("tabs report loading and failed sources without color", () => {
  const states = demoStates();
  states.hot.loading = true;
  const loading = frame("aa", 100, 24, { states }).split("\n")[0];
  expect(loading).toContain("⠋5 Hot");
  expect(loading).toContain("Loading 6/7");
  states.hot.loading = false;
  states.hot.error = "HTTP 503";
  const failed = frame("aa", 100, 24, { states }).split("\n")[0];
  expect(failed).toContain("!5 Hot");
  expect(failed).toContain("1 failed");
  expect(frame("aa", 36, 8, { states }).split("\n")[0]).toContain("!5");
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
  expect(lines[7]).toContain("/ find  Enter info  ? help  q quit");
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
  for (const id of ["aa", "frontier", "slop", "tracker", "hot"] as const)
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

test("FrontierCode shows the harness and keeps the site's metric order", () => {
  expect(frame("frontier", 120, 12)).toMatch(
    /Model\s+Mode\s+Harness\s+Score ↓\s+Pass\s+Flag\s+Cost\s+Tokens/,
  );
  expect(frame("frontier", 120, 12)).toMatch(
    /Claude Opus 5\.5\s+max\s+Claude Code\s+45\.5%\s+49\.7%\s+2\.9%\s+\$12\.82/,
  );
});

test("FrontierCode fits score and rollout cost together at 80 columns", () => {
  const rows = demoStates().frontier.rows;
  rows.push(model("Fable", { mode: "xhigh", metrics: { intelligence: 0.5 } }));
  const output = frame("frontier", 80, 24, { state: { rows } });
  expect(output.split("\n")[1]).toMatch(/Score ↓.*Cost/);
  expect(output).toMatch(/Claude Opus 5\.5.*45\.5%.*\$12\.82/);
});

test("FrontierCode mode comparisons preserve score and cost precision", () => {
  for (const [width, height] of [
    [80, 24],
    [140, 36],
  ] as const) {
    const output = frame("frontier", width, height, { panel: "details" });
    expect(output).toMatch(/max +45\.45%.*\$12\.821/);
    expect(output).toMatch(/low +14\.72%.*\$0\.746/);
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
  const best = toggleBestOnly(state);
  expect(rowsFor(best).map((row) => row.id)).toEqual(["a-max", "b"]);
  expect(best.selectedId).toBe("a-max");
  expect(rowsFor({ ...best, sort: "price", ascending: true }).map((row) => row.id)).toEqual([
    "a-low",
    "b",
  ]);
  expect(rowsFor({ ...best, ascending: true }).map((row) => row.id)).toEqual(["b", "a-max"]);
  expect(rowsFor(toggleBestOnly(best))).toHaveLength(3);
});

const slopRows = (count: number, featured: (i: number) => boolean = () => false): Row[] =>
  Array.from({ length: count }, (_, i) =>
    ["low", "max"].map((mode, j) =>
      model(`s${i}-${mode}`, {
        model: `Series ${i}`,
        mode,
        modeOrder: j ? 60 : 20,
        featured: featured(i),
        metrics: { intelligence: 70 - i - (j ? 0 : 9), price: (j ? 4 : 1) + i / 10, time: null },
      }),
    ),
  ).flat();
const seriesOf = (rows: Row[], state: Partial<BoardState> = {}) =>
  screenView(props("slop", 140, 36, { state: { rows, view: "chart", ...state } })).chart;

test("Pareto compares every matching mode at raw precision and keeps exact ties", () => {
  const point = (id: string, price: number | null, intelligence: number | null) =>
    model(id, { model: id.split("-")[0], metrics: { price, intelligence } });
  const state: BoardState = {
    ...demoStates().slop,
    view: "pareto",
    bestOnly: true,
    axis: "time",
    rows: [
      point("b-low", 1, 20),
      point("a-high", 1.0001, 21.001),
      point("free", 0, 10),
      point("b-max", 2, 21.001),
      point("a-low", 1, 21),
      point("tie", 1, 21),
      point("unknown", null, 90),
      point("missing", 0, null),
    ],
  };
  expect(rowsFor(state).map((row) => row.id)).toEqual(["free", "a-low", "tie", "a-high"]);
  expect(rowsFor({ ...state, filter: "b-" }).map((row) => row.id)).toEqual(["b-low", "b-max"]);
});

test("Pareto links free and paid points to the matching rows and fits a small terminal", () => {
  const rows = slopRows(1);
  rows.unshift(model("free", { mode: "non-reasoning", metrics: { price: 0, intelligence: 55 } }));
  const options = { state: { rows, view: "pareto" as const, selectedId: "s0-low" } };
  const output = frame("slop", 80, 24, options);
  const view = screenView(props("slop", 80, 24, options));
  expect(output).toContain("Pareto frontier");
  expect(output).toMatch(/free\s+none\s+\$0\s+55/);
  for (const [index, mode] of ["none", "low", "max"].entries()) {
    const hits = view.hits.filter((hit) => hit.action.type === "row" && hit.action.index === index);
    expect(hits).toHaveLength(2);
    const [point, item] = hits.map((hit) => hitText(output, hit));
    expect(point).toContain(index === 1 ? "●" : "•");
    expect(item).toContain(mode);
  }
  const small = frame("slop", 36, 8, options);
  expect(small).toContain("Pareto");
  expect(small).toMatch(/Series 0\s+low\s+\$1\s+61/);
  expect(frame("slop", 80, 24, { state: { view: "pareto", filter: "Apertus" } })).toContain(
    "No matching row has both cost and intelligence",
  );
});

test("small Slopalytics views identify Pareto and distinguish close costs", () => {
  expect(frame("slop", 36, 8, { state: { view: "chart" } })).toContain("m pareto");
  const rows = [
    model("one", { mode: "medium", metrics: { price: 1.01357, intelligence: 57.24 } }),
    model("two", { mode: "max", metrics: { price: 1.01438, intelligence: 57.26 } }),
  ];
  const options = { state: { rows, view: "pareto" as const } };
  expect(frame("slop", 48, 12, options)).toMatch(/Pareto( frontier)?\s+Mode/);
  const small = frame("slop", 36, 8, options);
  expect(small).toContain("$1.0136");
  expect(small).toContain("$1.0144");
  expect(small).toContain("m table");
});

test("the line chart shows the site's default models and adds the selected one", () => {
  const rows = slopRows(20, (i) => i < 5);
  expect(seriesOf(rows)?.series.map((item) => item.label)).toEqual(
    [0, 1, 2, 3, 4].map((i) => `Series ${i}`),
  );
  const selected = seriesOf(rows, { selectedId: "s15-low" });
  expect(selected?.series).toHaveLength(6);
  expect(selected?.series[selected.selected]).toMatchObject({
    label: "Series 15",
    row: { id: "s15-low" },
  });
});

test("the line chart never drops a default model for the selected one", () => {
  const chart = seriesOf(
    slopRows(20, (i) => i < 13),
    { selectedId: "s18-low" },
  );
  expect(chart?.series).toHaveLength(14);
  expect(chart?.scope).toBe("site default models");
  const top = seriesOf(slopRows(20), { selectedId: "s18-low" });
  expect(top?.series).toHaveLength(13);
  expect(top?.scope).toBe("top 12 of 20 models + selected");
});

test("the line chart says when it cannot draw the selected model", () => {
  const rows = [...slopRows(2), model("free", { model: "Free", metrics: { intelligence: 1 } })];
  const output = frame("slop", 80, 24, { state: { rows, view: "chart", selectedId: "free" } });
  expect(output).toContain("Free has no cost / task data");
  expect(output).toContain("▌Series 0");
});

test("the line chart falls back to the best models and follows a filter", () => {
  const rows = slopRows(20);
  const top = seriesOf(rows, { selectedId: "s18-max" });
  expect(top?.series.length).toBeLessThan(20);
  expect(top?.series[0]?.label).toBe("Series 0");
  expect(top?.series[top.selected]?.label).toBe("Series 18");
  const filtered = seriesOf(rows, { filter: "s1-" });
  expect(filtered?.series.map((item) => item.label)).toEqual(["Series 1"]);
});

test("line chart points follow the effort order and skip missing costs", () => {
  const [low, max] = slopRows(1);
  if (!low || !max) throw new Error("missing rows");
  const none = { ...low, id: "none", mode: "non-reasoning", modeOrder: 0 };
  const free = { ...low, id: "high", mode: "high", modeOrder: 40, metrics: { intelligence: 1 } };
  expect(seriesOf([max, none, free, low])?.series[0]?.points.map((point) => point.mode)).toEqual([
    "low",
    "max",
  ]);
  expect(
    frame("slop", 80, 24, {
      state: {
        rows: [low, max].map((row, i) => ({
          ...row,
          metrics: { ...row.metrics, time: 40 + i * 700 },
        })),
        view: "chart",
        axis: "time",
      },
    }),
  ).toMatch(/ 1m +2m +5m +10m/);
  // No row has a time, so this axis has nothing to draw.
  expect(
    frame("slop", 80, 24, { state: { rows: [low, max], view: "chart", axis: "time" } }),
  ).toContain("No model here has time / task data");
});

test("a chart label or point selects its model", () => {
  const options = { state: { rows: slopRows(5), view: "chart" as const } };
  const output = frame("slop", 100, 30, options);
  const view = screenView(props("slop", 100, 30, options));
  for (const [index, series] of (view.chart?.series ?? []).entries()) {
    const hits = view.hits.filter(
      (hit) => hit.action.type === "series" && hit.action.index === index,
    );
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.some((hit) => hitText(output, hit).includes(series.label))).toBe(true);
  }
});

test("the small line chart names its model and range in the status line", () => {
  const output = frame("slop", 36, 8, { state: { rows: slopRows(3), view: "chart" } });
  expect(output.split("\n")[6]).toContain("Series 0  low → max  61 → 70");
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
  expect(frame("aa", 120, 24)).toContain("m chart");
  expect(frame("aa", 120, 24, { state: { view: "chart" } })).toContain("m table");
  for (const id of ["tracker", "hot", "daily", "resets"] as const)
    expect(frame(id, 160, 24)).not.toMatch(/ m (chart|table)/);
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

test("details scroll hints and full names show only when they add something", () => {
  expect(frame("aa", 80, 40, { panel: "details" })).not.toContain("↑↓ scroll");
  expect(frame("aa", 80, 12, { panel: "details" })).toContain("↑↓ scroll");
  const selectedId = demoStates().slop.rows.find((row) => row.model?.startsWith("Apertus"))?.id;
  const details = frame("slop", 80, 40, { panel: "details", state: { selectedId } });
  expect(details).toContain("Apertus");
  expect(details).not.toContain("Full name");
});

test("help opens with the keys of the active board", () => {
  const keys = (id: BoardId) => frame(id, 80, 40, { panel: "help" }).split("Navigation")[0];
  expect(keys("aa")).toContain("Best mode of each model");
  expect(keys("slop")).toContain("Change the X axis");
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
