import { afterAll, beforeAll, expect, test } from "bun:test";
import { col, metricOf } from "../../src/model.ts";
import { rankingLayout } from "../../src/tui/layout.ts";
import { type BoardState, changeSort } from "../../src/tui/state.ts";
import {
  availableViews,
  chartState,
  nextViewOf,
  openView,
  stepAxis,
  stepBreakdown,
  stepMetric,
  stepSlice,
  viewOf,
  xAxisOf,
} from "../../src/tui/views.ts";
import { addLab, LAB, LAB_ROWS, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

/** The values of `read` after each of `count` steps. */
const steps = (
  state: BoardState,
  step: (state: BoardState) => BoardState,
  read: (state: BoardState) => unknown,
  count: number,
) =>
  Array.from({ length: count }, () => {
    state = step(state);
    return read(state);
  });
const without = (...keys: string[]) =>
  LAB_ROWS.map((row) => ({
    ...row,
    metrics: Object.fromEntries(
      Object.entries(row.metrics).map(([key, value]) => [key, keys.includes(key) ? null : value]),
    ),
  }));

test("a view is offered only when the board and its rows can fill it", () => {
  expect(availableViews(LAB, labState())).toEqual(["table", "chart", "scatter", "stack", "range"]);
  const plain = { ...LAB, axes: undefined, stacks: undefined, ranges: undefined };
  expect(availableViews(plain, labState())).toEqual(["table", "chart", "scatter"]);
  // A scatter needs two metrics with values, an axis of the board and no interval.
  const one = { ...plain, columns: plain.columns.slice(0, 1), extra: [] };
  expect(availableViews(one, labState())).toEqual(["table", "chart"]);
  const gone = ["price", "firstToken", "speed", "cost", "costInput", "costOutput", "p5"];
  const empty = labState({ rows: without(...gone, "p25", "p50", "p75", "p95") });
  expect(availableViews(LAB, empty)).toEqual(["table", "chart"]);
  // The open category decides.
  const slice = labState({ slices: SLICES, slice: "story" });
  expect(availableViews(LAB, slice)).toEqual(["table", "chart"]);
  const wide = col("price", "Price", "interval");
  const interval = { ...plain, columns: [...one.columns, wide], extra: [] };
  expect(availableViews(interval, labState())).toEqual(["table", "chart"]);
});

test("m and M cycle the offered views, and a view without data falls back to the table", () => {
  const cycle = (delta: number) =>
    steps(
      labState(),
      (state) => ({ ...state, view: nextViewOf(LAB, state, delta) }),
      (state) => state.view,
      5,
    );
  expect(cycle(1)).toEqual(["chart", "scatter", "stack", "range", "table"]);
  expect(cycle(-1)).toEqual(["range", "stack", "scatter", "chart", "table"]);
  const range = labState({ view: "range" });
  expect(viewOf(LAB, range)).toBe("range");
  // The stored view stays, so it is back when the rows can fill it again.
  const costs = ["cost", "costInput", "costOutput"];
  const bare = { ...range, rows: without("p5", "p25", "p50", "p75", "p95", ...costs) };
  expect(viewOf(LAB, bare)).toBe("table");
  expect(nextViewOf(LAB, bare, 1)).toBe("chart");
});

test("the X axis starts at the first axis, never repeats the metric and follows a and A", () => {
  expect(xAxisOf(LAB, labState())).toBe("price");
  // With the price on Y, the next axis takes its place until the metric moves on.
  const price = labState({ sort: "price", view: "scatter" });
  expect(xAxisOf(LAB, price)).toBe("firstToken");
  expect(
    steps(
      labState({ view: "scatter" }),
      (state) => stepAxis(LAB, state, 1),
      (state) => xAxisOf(LAB, state),
      4,
    ),
  ).toEqual(["firstToken", "speed", "price", "firstToken"]);
  expect(xAxisOf(LAB, stepAxis(LAB, labState({ view: "scatter" }), -1))).toBe("speed");
  expect(xAxisOf(LAB, labState({ xKey: "speed" }))).toBe("speed");
  expect(xAxisOf(LAB, labState({ xKey: "speed", sort: "speed" }))).toBe("price");
  // A board without axes uses any other metric.
  expect(xAxisOf({ ...LAB, axes: undefined }, labState())).toBe("price");
  expect(xAxisOf({ ...LAB, axes: ["price"] }, price)).toBe("intelligence");
});

test("b and B cycle the breakdowns or the measurements that have values", () => {
  const stacks = steps(
    labState({ view: "stack" }),
    (state) => stepBreakdown(LAB, state, 1),
    (state) => state.stack,
    3,
  );
  expect(stacks).toEqual(["speed", "cost", "speed"]);
  expect(chartState(LAB, labState({ view: "stack", stack: "empty" })).stack).toBe("cost");
  const range = stepBreakdown(LAB, labState({ view: "range" }), -1);
  expect(range.range).toBe("cost");
  expect(stepBreakdown(LAB, labState(), 1)).toEqual(labState());
  // A chart receives the open choices, also the ones that the state does not name.
  const resolved = chartState(LAB, labState({ view: "scatter" }));
  expect([resolved.xKey, resolved.stack, resolved.range]).toEqual(["price", "cost", "speed"]);
});

test("Left and Right move over the columns in the table and over all metrics in charts", () => {
  const sorts = (state: BoardState, delta: number, count: number) =>
    steps(
      state,
      (s) => stepMetric(LAB, s, delta),
      (s) => s.sort,
      count,
    );
  expect(sorts(labState(), 1, 4)).toEqual(["price", "speed", "intelligence", "price"]);
  // The table shows an extra metric at its right end.
  expect(stepMetric(LAB, labState({ sort: "cost" }), 1).sort).toBe("intelligence");
  expect(stepMetric(LAB, labState({ sort: "cost" }), -1).sort).toBe("speed");
  const chart = labState({ view: "chart" });
  expect(sorts(chart, -1, 3)).toEqual(["p95", "p75", "p50"]);
  expect(sorts(chart, 1, 5)).toEqual(["price", "speed", "firstToken", "cost", "costInput"]);
  // Lower values are better for a price, also for an extra metric.
  const token = stepMetric(LAB, labState({ view: "chart", sort: "speed" }), 1);
  expect([token.sort, token.ascending]).toEqual(["firstToken", true]);
});

test("t and T cycle the overall rows and the categories", () => {
  const state = labState({ slices: SLICES });
  const keys = (delta: number) =>
    steps(
      state,
      (s) => stepSlice(s, delta),
      (s) => s.slice,
      3,
    );
  expect(keys(1)).toEqual(["news", "story", undefined]);
  expect(keys(-1)).toEqual(["story", "news", undefined]);
  // The selection stays with its row.
  expect(stepSlice(state, 1).selectedId).toBe("atlas-max");
  expect(stepSlice(labState(), 1)).toEqual(labState());
});

test("the table adds the active metric that its columns do not show", () => {
  const keys = (width: number, sort: string) =>
    rankingLayout(LAB, LAB_ROWS, width, sort).columns.map((column) => column.key);
  expect(keys(120, "intelligence")).toEqual(["intelligence", "price", "speed"]);
  expect(keys(120, "cost")).toEqual(["intelligence", "price", "speed", "cost"]);
  expect(keys(35, "cost")).toEqual(["cost"]);
  expect(keys(44, "costInput")).toContain("costInput");
});

test("an axis needs a row that also has the active metric, as the scatter chart does", () => {
  // Only the first row has a first token time, and it has no intelligence.
  const rows = LAB_ROWS.map((row, i) => ({
    ...row,
    metrics: {
      ...row.metrics,
      intelligence: i ? (row.metrics.intelligence ?? null) : null,
      firstToken: i ? null : 1,
    },
  }));
  const state = labState({ rows, view: "scatter", xKey: "firstToken" });
  expect(xAxisOf(LAB, state)).toBe("price");
  const axes = steps(
    state,
    (s) => stepAxis(LAB, s, 1),
    (s) => xAxisOf(LAB, s),
    3,
  );
  expect(axes).toEqual(["speed", "price", "speed"]);
});

test("the range view sorts by the metric that it draws, and gives the sort back", () => {
  const table = labState({ sort: "intelligence", ascending: false });
  const [first, second] = (LAB.ranges ?? []).map((range) => range.keys[2]) as [string, string];
  const range = openView(LAB, table, "range");
  expect([range.view, range.sort]).toEqual(["range", first]);
  expect(range.ascending).toBe(metricOf(LAB, first)?.ascending ?? false);
  // The other measurement brings its own order.
  const other = stepBreakdown(LAB, range, 1);
  expect(other.sort).toBe(second);
  // A chosen row stays selected. Without one the view starts at its first row.
  expect(range.selectedId).toBeUndefined();
  expect(openView(LAB, { ...table, selectedId: "bravo" }, "range").selectedId).toBe("bravo");
  // Leaving restores the order of the table.
  const back = openView(LAB, other, "table");
  expect([back.sort, back.ascending, back.sortBefore]).toEqual(["intelligence", false, undefined]);
});

test("a sort that is chosen in the range view stays", () => {
  const range = openView(LAB, labState({ sort: "intelligence", ascending: false }), "range");
  const chosen = changeSort(range, "price", true);
  expect(stepBreakdown(LAB, chosen, 1).sort).toBe("price");
  expect(openView(LAB, chosen, "table").sort).toBe("price");
  // The same metric in the other direction is a choice too.
  const turned = changeSort(range, range.sort, true);
  expect(openView(LAB, turned, "table").sort).toBe(range.sort);
});
