import { boardById, DIRECTORY } from "../directory.ts";
import {
  BOARDS,
  type Board,
  type BoardId,
  type Column,
  type History,
  metricOf,
  type Row,
  type Slice,
  type TabId,
  type Trait,
  type View,
  visibleRows,
} from "../model.ts";
import type { Explorer } from "./explorer.ts";

export interface BoardState {
  rows: Row[];
  loading: boolean;
  error?: string;
  warning?: string;
  updated?: number;
  cached?: boolean;
  partial?: boolean;
  filter: string;
  sort: string;
  ascending: boolean;
  /** The order to return to when the range view, which brings its own order, closes. */
  sortBefore?: Pick<BoardState, "sort" | "ascending">;
  selectedId?: string;
  view: View;
  /** Show only the best mode of each model under the current sort. */
  bestOnly?: boolean;
  /** Show only the best row of each creator under the current sort, in place of `bestOnly`. */
  bestCreators?: boolean;
  /** Selected values of the filter panel: any value of a trait, and every trait. */
  traits?: Partial<Record<Trait, string[]>>;
  /** IDs of the rows to compare, in the order in which they were marked. */
  marked?: string[];
  /** X axis of the scatter view. Absent: the first of `Board.axes`. */
  xKey?: string;
  /** Linear X axis, or logarithmic when false. Absent: `isLinear` decides by the metric. */
  linear?: boolean;
  /** Hide the Pareto line, which shows by default. */
  noFrontier?: boolean;
  /** Hide the labels of the points. */
  noLabels?: boolean;
  /** Key of the open `Board.stacks` or `Board.ranges` entry. Absent: the first. */
  stack?: string;
  range?: string;
  /** Daily values of `Board.history`, and the start of the open day. Absent: the newest day. */
  history?: History;
  historyLoading?: boolean;
  historyError?: string;
  day?: number;
  /** Categories of the board, and the key of the open one. Absent key: the overall rows. */
  slices?: Slice[];
  slice?: string;
  /** Show the rows that the source marks as superseded. */
  showDeprecated?: boolean;
  /** Charts and options of an explorer board, once its data is there. */
  explorer?: Explorer;
}
/** Every tab has a state. A directory board gets one when it is first opened. */
export type BoardStates = Record<TabId, BoardState> & {
  [id: `aa/${string}`]: BoardState | undefined;
};
/** The state of a board before its first load. */
export const initialState = (board: Board): BoardState => ({
  rows: [],
  loading: true,
  filter: "",
  sort: board.columns[0]?.key ?? "published",
  ascending: board.columns[0]?.ascending ?? false,
  view: board.views[0] ?? "table",
});
export function initialStates(): BoardStates {
  return Object.fromEntries(BOARDS.map((board) => [board.id, initialState(board)])) as BoardStates;
}
export const stateOf = (states: BoardStates, board: Board): BoardState =>
  states[board.id] ?? initialState(board);
/** The tab with a directory. Its board is the first of the directory, which gives it a group. */
export const DIRECTORY_TAB = BOARDS.findIndex((board) => board.group !== undefined);
/** The board on screen: the chosen one on the directory tab, else the board of the tab. */
export function currentBoard(active: number, choice?: BoardId): Board | undefined {
  const tab = BOARDS[active] ?? BOARDS[0];
  return tab?.group !== undefined && choice ? (boardById(choice) ?? tab) : tab;
}
const modelKey = (row: Row) => (row.model ? `${row.provider} ${row.model}` : row.id);
/** Rows of one creator share this key. A row without a creator stays on its own. */
const creatorKey = (row: Row) => {
  const creator = row.traits?.creator?.[0] ?? row.provider;
  return creator && creator !== "-" ? `creator ${creator}` : row.id;
};
/** The key of which `v` keeps one row, if it groups the rows. */
export const groupKey = (state: BoardState): ((row: Row) => string) | undefined =>
  state.bestCreators ? creatorKey : state.bestOnly ? modelKey : undefined;
/** Metrics that are better when they are lower. A key means the same on every board. */
const lowerIsBetter = (key: string): boolean =>
  [...BOARDS, ...DIRECTORY].some((board) => metricOf(board, key)?.ascending);

/** The open category of a board, or nothing for the overall rows. */
export const openSlice = (state: BoardState): Slice | undefined =>
  state.slices?.find((slice) => slice.key === state.slice);
/** The rows of the open category, else the overall rows. */
export const openRows = (state: BoardState): Row[] => openSlice(state)?.rows ?? state.rows;
/** Rows that lists and charts use. Deprecated rows wait for `x`, unless no other row is left. */
export function listedRows(state: BoardState): Row[] {
  const rows = openRows(state);
  if (state.showDeprecated) return rows;
  const kept = rows.filter((row) => !row.deprecated);
  return kept.length ? kept : rows;
}
/** `x` changes a list only when its board has deprecated rows and others. */
export const canToggleDeprecated = (state: BoardState): boolean => {
  const rows = openRows(state);
  return rows.some((row) => row.deprecated) && rows.some((row) => !row.deprecated);
};
export const hasTraits = (state: BoardState): boolean =>
  Object.values(state.traits ?? {}).some((values) => values.length > 0);
/** A row has a selected value of every trait with a selection. `except` leaves one trait out. */
export const matchesTraits = (row: Row, state: BoardState, except?: Trait): boolean =>
  (Object.entries(state.traits ?? {}) as [Trait, string[]][]).every(
    ([trait, chosen]) =>
      trait === except ||
      !chosen.length ||
      Boolean(row.traits?.[trait]?.some((value) => chosen.includes(value))),
  );
/** Listed rows that pass the trait filters. Ranks, scales and positions count these. */
export function poolRows(state: BoardState): Row[] {
  const rows = listedRows(state);
  return hasTraits(state) ? rows.filter((row) => matchesTraits(row, state)) : rows;
}
/** Rows that `x` would add to the list as it is now. */
export function hiddenCount(state: BoardState): number {
  if (state.showDeprecated || !canToggleDeprecated(state)) return 0;
  return rowsFor({ ...state, showDeprecated: true }).filter((row) => row.deprecated).length;
}
/** `rows` in the order that puts the best row of each group first. */
export const bestFirst = (state: BoardState, rows: Row[]): Row[] =>
  visibleRows(rows, "", state.sort, lowerIsBetter(state.sort));
/** Sorted rows before the text filter. */
function rankedRows(state: BoardState): Row[] {
  const rows = visibleRows(poolRows(state), "", state.sort, state.ascending);
  const key = groupKey(state);
  if (!key) return rows;
  // Reversing the list must not change which row is the best.
  const best = new Map<string, Row>();
  for (const row of bestFirst(state, rows)) if (!best.has(key(row))) best.set(key(row), row);
  return rows.filter((row) => best.get(key(row)) === row);
}
export function rowsFor(state: BoardState): Row[] {
  return visibleRows(rankedRows(state), state.filter, state.sort, state.ascending);
}
/** 1-based position of each row under the current sort and trait filters, ignoring the text. */
export function ranksFor(state: BoardState): Map<string, number> {
  return new Map(rankedRows(state).map((row, i) => [row.id, i + 1]));
}
/** All modes of the model that `row` belongs to, from the highest effort down. */
export function sameModel(state: BoardState, row: Row): Row[] {
  if (!row.model) return [row];
  const key = modelKey(row);
  return listedRows(state)
    .filter((other) => modelKey(other) === key)
    .sort((x, y) => (y.modeOrder ?? 0) - (x.modeOrder ?? 0));
}
/** The selected row, else another mode of its model or its creator, else the first row. */
export function selectedIndex(state: BoardState, rows = rowsFor(state)): number {
  const index = rows.findIndex((row) => row.id === state.selectedId);
  if (index >= 0) return index;
  const hidden =
    openRows(state).find((row) => row.id === state.selectedId) ??
    state.rows.find((row) => row.id === state.selectedId);
  if (!hidden) return 0;
  let at = rows.findIndex((row) => modelKey(row) === modelKey(hidden));
  if (at < 0 && state.bestCreators)
    at = rows.findIndex((row) => creatorKey(row) === creatorKey(hidden));
  return Math.max(0, at);
}
export function selectRow(state: BoardState, index: number): BoardState {
  const rows = rowsFor(state);
  if (!rows.length) return state;
  return { ...state, selectedId: rows[Math.max(0, Math.min(rows.length - 1, index))]?.id };
}
export function changeSort(state: BoardState, key: string, ascending: boolean): BoardState {
  const selectedId = state.selectedId ?? rowsFor(state)[0]?.id;
  return {
    ...state,
    sort: key,
    ascending: state.sort === key ? !state.ascending : ascending,
    selectedId,
  };
}
/** What `v` shows: all rows, the best mode of each model or the best row of each creator. */
export type Best = "modes" | "creators" | undefined;
/** Change the grouping and keep the selected model when its row goes away. */
export function setBest(state: BoardState, best: Best): BoardState {
  const next = { ...state, bestOnly: best === "modes", bestCreators: best === "creators" };
  next.selectedId ??= rowsFor(state)[0]?.id;
  return { ...next, selectedId: rowsFor(next)[selectedIndex(next)]?.id ?? next.selectedId };
}
/**
 * The groupings that `v` cycles. Boards without variants have no best modes. On a board
 * whose provider is the host, only a creator trait names the creators.
 */
export function bestSteps(board: Board, state: BoardState): Best[] {
  const creators = !board.hideProvider || openRows(state).some((row) => row.traits?.creator);
  return [
    undefined,
    ...(board.variants ? ["modes" as const] : []),
    ...(creators ? ["creators" as const] : []),
  ];
}
export function nextBest(board: Board, state: BoardState): Best {
  const steps = bestSteps(board, state);
  const current = state.bestCreators ? "creators" : state.bestOnly ? "modes" : undefined;
  return steps[(steps.indexOf(current) + 1) % steps.length];
}
/** The selection keeps its ID while its row is hidden, so it returns when the row does. */
export function toggleDeprecated(state: BoardState): BoardState {
  const selectedId = state.selectedId ?? rowsFor(state)[0]?.id;
  return { ...state, showDeprecated: !state.showDeprecated, selectedId };
}
/** 1-based position of a row among the rows that have a value, and their number. */
export function metricRank(rows: Row[], row: Row, column: Column): [number, number] | undefined {
  const value = row.metrics[column.key];
  if (value == null) return;
  const values = rows.flatMap((other) => other.metrics[column.key] ?? []);
  const ahead = values.filter((other) => (column.ascending ? other < value : other > value));
  return [ahead.length + 1, values.length];
}
/** Move to the first row of the next or previous group. */
export function groupStep(rows: Row[], selected: number, field: string, delta: number): number {
  const starts = rows.flatMap((row, i) =>
    i === 0 || row.fields[field] !== rows[i - 1]?.fields[field] ? [i] : [],
  );
  const current = starts.findLastIndex((start) => start <= selected);
  return starts[Math.max(0, Math.min(starts.length - 1, current + delta))] ?? selected;
}

export function windowStart(selected: number, length: number, capacity: number): number {
  return Math.max(0, Math.min(Math.max(0, length - capacity), selected - Math.floor(capacity / 2)));
}

export function resetStats(rows: Row[], now = Date.now()) {
  const recent = rows.filter(
    (row) =>
      row.event?.timestamp != null &&
      row.event.timestamp <= now &&
      row.event.timestamp >= now - 90 * 86_400_000,
  );
  const resets = recent
    .filter((row) => row.event?.kind === "direct_reset")
    .map((row) => row.event?.timestamp ?? 0)
    .sort((a, b) => a - b);
  const gaps = resets
    .slice(1)
    .map((time, i) => (time - (resets[i] ?? time)) / 86_400_000)
    .sort((a, b) => a - b);
  const medianDays = gaps.length
    ? ((gaps[Math.floor((gaps.length - 1) / 2)] ?? 0) + (gaps[Math.floor(gaps.length / 2)] ?? 0)) /
      2
    : null;
  return {
    resets: resets.length,
    credits: recent.filter((row) => row.event?.kind === "reset_credit").length,
    medianDays,
    last: resets.at(-1),
  };
}

export interface MouseEvent {
  button: number;
  x: number;
  y: number;
  released: boolean;
}
export function mouseDecoder(): (chunk: string) => MouseEvent[] {
  let pending = "";
  return (chunk) => {
    pending += chunk;
    const events: MouseEvent[] = [];
    for (;;) {
      const start = pending.indexOf("\x1b[<");
      if (start < 0) {
        pending = pending.endsWith("\x1b[") ? "\x1b[" : pending.endsWith("\x1b") ? "\x1b" : "";
        break;
      }
      pending = pending.slice(start);
      const match = /^(\d+);(\d+);(\d+)([Mm])/.exec(pending.slice(3));
      if (!match) {
        if (pending.length > 64) pending = "";
        break;
      }
      events.push({
        button: Number(match[1]),
        x: Number(match[2]) - 1,
        y: Number(match[3]) - 1,
        released: match[4] === "m",
      });
      pending = pending.slice(3 + match[0].length);
    }
    return events;
  };
}
