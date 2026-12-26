/** The views of a ranking board and their choices: axis, breakdown, category and metric. */
import {
  type Board,
  type Column,
  type MetricFormat,
  metricOf,
  type Range,
  type Row,
  type Sample,
  type Stack,
  type View,
} from "../model.ts";
import {
  type BoardState,
  changeSort,
  listedRows,
  openSlice,
  poolRows,
  rowsFor,
  selectedIndex,
} from "./state.ts";

/** The names of the views in hints and in `--view`. */
export const VIEW_NAMES: Record<View, string> = {
  table: "table",
  chart: "bars",
  scatter: "scatter",
  stack: "stack",
  range: "range",
  history: "history",
  calendar: "calendar",
};
/** The order of `m`. */
const RANKING_VIEWS: View[] = ["table", "chart", "scatter", "stack", "range", "history"];

const wrap = (index: number, length: number) => ((index % length) + length) % length;
const valued = (rows: Row[], keys: string[]) =>
  rows.some((row) => keys.some((key) => row.metrics[key] != null));
/** Metrics with a value in some row: the columns of the board, then the others. */
export const metricsOf = (board: Board, rows: Row[]): Column[] =>
  [...board.columns, ...(board.extra ?? [])].filter((column) => valued(rows, [column.key]));
/** Metrics that can be an axis. An interval is the error of another metric. */
const plottable = (board: Board, rows: Row[]) =>
  metricsOf(board, rows).flatMap((column) => (column.format === "interval" ? [] : [column.key]));
const axesOf = (board: Board, rows: Row[]) =>
  board.axes ? board.axes.filter((key) => valued(rows, [key])) : plottable(board, rows);

/** X axes for the active metric, which is the Y axis. The chart needs a row with both. */
function xChoices(board: Board, state: BoardState): string[] {
  const rows = listedRows(state);
  const both = rows.filter((row) => row.metrics[state.sort] != null);
  const paired = (keys: string[]) =>
    keys.filter((key) => key !== state.sort && valued(both, [key]));
  const axes = paired(axesOf(board, rows));
  return axes.length ? axes : paired(plottable(board, rows));
}
export function xAxisOf(board: Board, state: BoardState): string | undefined {
  const choices = xChoices(board, state);
  return state.xKey && choices.includes(state.xKey) ? state.xKey : choices[0];
}
/** Formats of amounts, which can be zero. A log axis leaves such rows out. */
export const AMOUNTS: MetricFormat[] = ["money", "tokens", "duration"];
/**
 * Whether the axis `x` can be logarithmic against the metric `y`, as `scatterChart` decides
 * it: never for a date, an Elo score or a percentage. An amount needs one value above zero,
 * and any other metric only values above zero.
 */
function logFits(x: Column, y: string, rows: Row[]): boolean {
  if (["day", "elo", "percent"].includes(x.format)) return false;
  const values = rows.flatMap((row) => {
    const value = row.metrics[x.key];
    return value == null || row.metrics[y] == null ? [] : [value];
  });
  const positive = (value: number) => value > 0;
  return AMOUNTS.includes(x.format) ? values.some(positive) : values.every(positive);
}
/** An amount spans decades, so its axis starts logarithmic. Any other axis starts linear. */
export const isLinear = (state: BoardState, x: Column | undefined): boolean =>
  state.linear ?? !(x && AMOUNTS.includes(x.format));
/** The other scale of the open X axis. */
export const flipScale = (board: Board, state: BoardState): BoardState => ({
  ...state,
  linear: !isLinear(state, metricOf(board, xAxisOf(board, state) ?? "")),
});
/** A metric with a better end, which the Pareto line needs on both axes. */
const directed = (column: Column | undefined) =>
  column !== undefined && column.format !== "day" && column.ascending !== undefined;

/** Whether the open X axis can be logarithmic. */
export function canLog(board: Board, state: BoardState): boolean {
  const x = metricOf(board, xAxisOf(board, state) ?? "");
  if (!x) return false;
  // The chart takes amounts from the shown rows, and other values from the rows
  // that the traits leave.
  const rows = AMOUNTS.includes(x.format) ? rowsFor(state) : poolRows(state);
  return logFits(x, state.sort, rows);
}
export const canFrontier = (board: Board, state: BoardState): boolean =>
  directed(metricOf(board, state.sort)) && directed(metricOf(board, xAxisOf(board, state) ?? ""));
export const canStepAxis = (board: Board, state: BoardState): boolean =>
  xChoices(board, state).length > 1;

/** The scatter keys that some choice of metric and axis can use, for the help. */
export function scatterKeys(board: Board, state: BoardState) {
  const rows = listedRows(state);
  const charts = metricsOf(board, rows).map((y) => ({
    y,
    keys: xChoices(board, { ...state, sort: y.key }),
  }));
  const some = (test: (x: Column, y: Column) => boolean) =>
    charts.some(({ y, keys }) =>
      keys.some((key) => {
        const x = metricOf(board, key);
        return x !== undefined && test(x, y);
      }),
    );
  return {
    axis: charts.some(({ keys }) => keys.length > 1),
    log: some((x, y) => logFits(x, y.key, rows)),
    frontier: some((x, y) => directed(x) && directed(y)),
  };
}
export const stacksOf = (board: Board, rows: Row[]): Stack[] =>
  (board.stacks ?? []).filter((stack) =>
    valued(
      rows,
      stack.parts.map((part) => part.key),
    ),
  );
export const rangesOf = (board: Board, rows: Row[]): Range[] =>
  (board.ranges ?? []).filter((range) => valued(rows, range.keys));
export function openStack(board: Board, state: BoardState): Stack | undefined {
  const stacks = stacksOf(board, listedRows(state));
  return stacks.find((stack) => stack.key === state.stack) ?? stacks[0];
}
export function openRange(board: Board, state: BoardState): Range | undefined {
  const ranges = rangesOf(board, listedRows(state));
  return ranges.find((range) => range.key === state.range) ?? ranges[0];
}

/** Whether the history loads apart from the rows, when its view opens. */
export const loadsHistory = (board: Board): boolean =>
  board.history !== undefined && board.history.source !== "page";
/** The samples of the selected row, oldest first. */
export const samplesOf = (state: BoardState, id: string | undefined): Sample[] =>
  (id === undefined ? undefined : state.history?.series[id]) ?? [];
/** The open day of a row: the chosen one or the last before it. Absent choice: the newest. */
export function openDay(state: BoardState, samples: Sample[]): number {
  const { day } = state;
  if (day === undefined) return samples.length - 1;
  return Math.max(
    0,
    samples.findLastIndex(({ time }) => time <= day),
  );
}
export function stepDay(state: BoardState, delta: number): BoardState {
  const rows = rowsFor(state);
  const samples = samplesOf(state, rows[selectedIndex(state, rows)]?.id);
  if (!samples.length) return state;
  const next = Math.max(0, Math.min(samples.length - 1, openDay(state, samples) + delta));
  // The newest day stays open when a reload adds one.
  return { ...state, day: next === samples.length - 1 ? undefined : samples[next]?.time };
}

/**
 * The views that the board and the listed rows can fill. A history that loads on its own is
 * offered before it is there, because its view starts the load.
 */
export function availableViews(board: Board, state: BoardState): View[] {
  if (board.layout !== "ranking") return board.views;
  const rows = listedRows(state);
  const fills: Record<View, () => boolean> = {
    table: () => true,
    chart: () => board.views.includes("chart"),
    scatter: () => axesOf(board, rows).length > 0 && plottable(board, rows).length > 1,
    stack: () => stacksOf(board, rows).length > 0,
    range: () => rangesOf(board, rows).length > 0,
    history: () =>
      loadsHistory(board)
        ? rows.length > 0
        : board.history !== undefined && rows.some((row) => samplesOf(state, row.id).length),
    calendar: () => false,
  };
  return RANKING_VIEWS.filter((view) => fills[view]());
}
/** The view on screen. A stored view that the rows cannot fill shows the first view. */
export function viewOf(board: Board, state: BoardState): View {
  const views = availableViews(board, state);
  return views.includes(state.view) ? state.view : (views[0] ?? "table");
}
export function nextViewOf(board: Board, state: BoardState, delta = 1): View {
  const views = availableViews(board, state);
  const at = views.indexOf(viewOf(board, state));
  return views[wrap(at + delta, views.length)] ?? "table";
}

/** The order that the range view starts with: by the median that it draws. */
function rangeOrder(board: Board, state: BoardState): BoardState["sortBefore"] {
  const column = metricOf(board, openRange(board, state)?.keys[2] ?? "");
  return column && { sort: column.key, ascending: column.ascending ?? false };
}
/** Whether the range view still has the order that it started with, and not a chosen one. */
function ownOrder(board: Board, state: BoardState): boolean {
  const own = rangeOrder(board, state);
  return Boolean(state.sortBefore && own?.sort === state.sort && own.ascending === state.ascending);
}
/** Open a view. The range view sorts by its metric until it closes or the user sorts. */
export function openView(board: Board, state: BoardState, view: View): BoardState {
  const before = ownOrder(board, state) ? state.sortBefore : undefined;
  const next: BoardState = { ...state, ...before, sortBefore: undefined, view };
  const order = viewOf(board, next) === "range" ? rangeOrder(board, next) : undefined;
  if (!order) return next;
  return {
    ...next,
    ...order,
    sortBefore: { sort: next.sort, ascending: next.ascending },
  };
}

export function stepAxis(board: Board, state: BoardState, delta: number): BoardState {
  const choices = xChoices(board, state);
  if (choices.length < 2) return state;
  const at = choices.indexOf(xAxisOf(board, state) ?? "");
  return { ...state, xKey: choices[wrap(at + delta, choices.length)] };
}
/** The breakdowns of the stack view, or the measurements of the range view. */
function breakdowns(board: Board, state: BoardState): (Stack | Range)[] {
  const view = viewOf(board, state);
  const rows = listedRows(state);
  if (view === "stack") return stacksOf(board, rows);
  return view === "range" ? rangesOf(board, rows) : [];
}
export const canStepBreakdown = (board: Board, state: BoardState): boolean =>
  breakdowns(board, state).length > 1;
export function stepBreakdown(board: Board, state: BoardState, delta: number): BoardState {
  const entries = breakdowns(board, state);
  if (entries.length < 2) return state;
  const view = viewOf(board, state) === "stack" ? "stack" : "range";
  const open = view === "stack" ? openStack(board, state) : openRange(board, state);
  const at = entries.findIndex((entry) => entry.key === open?.key);
  const next = { ...state, [view]: entries[wrap(at + delta, entries.length)]?.key };
  return ownOrder(board, state) ? { ...next, ...rangeOrder(board, next) } : next;
}
/** The state for a chart function: the view, axis, breakdown and measurement that are open. */
export const chartState = (board: Board, state: BoardState): BoardState => ({
  ...state,
  view: viewOf(board, state),
  xKey: xAxisOf(board, state),
  stack: openStack(board, state)?.key,
  range: openRange(board, state)?.key,
});

/** The next metric of the view. Charts also move over the metrics that the table lacks. */
export function stepMetric(board: Board, state: BoardState, delta: number): BoardState {
  const columns =
    viewOf(board, state) === "table" ? board.columns : metricsOf(board, listedRows(state));
  const at = columns.findIndex((column) => column.key === state.sort);
  // The table shows such a metric at its right end.
  const next = at < 0 ? (delta > 0 ? 0 : columns.length - 1) : wrap(at + delta, columns.length);
  const column = columns[next];
  return column && column.key !== state.sort
    ? changeSort(state, column.key, column.ascending ?? false)
    : state;
}

/** Open a category, or the overall rows. The selection keeps its row. */
export const openCategory = (state: BoardState, slice: string | undefined): BoardState => ({
  ...state,
  slice,
  selectedId: state.selectedId ?? rowsFor(state)[0]?.id,
});
export function stepSlice(state: BoardState, delta: number): BoardState {
  if (!state.slices?.length) return state;
  const keys = [undefined, ...state.slices.map((slice) => slice.key)];
  const at = keys.indexOf(openSlice(state)?.key);
  return openCategory(state, keys[wrap(at + delta, keys.length)]);
}
