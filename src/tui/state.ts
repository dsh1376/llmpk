import {
  BOARDS,
  type Board,
  type BoardId,
  type Column,
  paretoRows,
  type Row,
  type View,
  visibleRows,
} from "../model.ts";
import type { ChartSeries } from "./linechart.ts";
import { swatch } from "./text.ts";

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
  selectedId?: string;
  view: View;
  /** Show only the best mode of each model under the current sort. */
  bestOnly?: boolean;
  /** X axis metric of a line chart. */
  axis?: string;
}
export type BoardStates = Record<BoardId, BoardState>;
export function initialStates(): BoardStates {
  return Object.fromEntries(
    BOARDS.map((board) => [
      board.id,
      {
        rows: [],
        loading: true,
        filter: "",
        sort: board.columns[0]?.key ?? "published",
        ascending: board.columns[0]?.ascending ?? false,
        view: board.views[0] ?? "table",
      },
    ]),
  ) as unknown as BoardStates;
}
const modelKey = (row: Row) => (row.model ? `${row.provider} ${row.model}` : row.id);
/** Metrics that are better when they are lower. A key means the same on every board. */
const LOWER_IS_BETTER = new Set(
  BOARDS.flatMap((board) => board.columns.filter((c) => c.ascending).map((c) => c.key)),
);
/** Sorted rows before the filter. */
function rankedRows(state: BoardState): Row[] {
  const rows = visibleRows(state.rows, "", state.sort, state.ascending);
  if (!state.bestOnly) return rows;
  // Reversing the list must not change which mode is the best.
  const best = new Map<string, Row>();
  for (const row of visibleRows(rows, "", state.sort, LOWER_IS_BETTER.has(state.sort)))
    if (!best.has(modelKey(row))) best.set(modelKey(row), row);
  return rows.filter((row) => best.get(modelKey(row)) === row);
}
export function rowsFor(state: BoardState): Row[] {
  if (state.view === "pareto") return paretoRows(state.rows, state.filter);
  return visibleRows(rankedRows(state), state.filter, state.sort, state.ascending);
}
/** 1-based position of each row under the current sort, ignoring the filter. */
export function ranksFor(state: BoardState): Map<string, number> {
  return new Map(rankedRows(state).map((row, i) => [row.id, i + 1]));
}
/** All modes of the model that `row` belongs to, from the highest effort down. */
export function sameModel(state: BoardState, row: Row): Row[] {
  if (!row.model) return [row];
  const key = modelKey(row);
  return state.rows
    .filter((other) => modelKey(other) === key)
    .sort((x, y) => (y.modeOrder ?? 0) - (x.modeOrder ?? 0));
}
/** The selected row, else another mode of its model, else the first row. */
export function selectedIndex(state: BoardState, rows = rowsFor(state)): number {
  const index = rows.findIndex((row) => row.id === state.selectedId);
  if (index >= 0) return index;
  const hidden = state.rows.find((row) => row.id === state.selectedId);
  const key = hidden && modelKey(hidden);
  return Math.max(0, key ? rows.findIndex((row) => modelKey(row) === key) : 0);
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
/** Keep the selected model when its row disappears from the list. */
export function toggleBestOnly(state: BoardState): BoardState {
  const next = { ...state, bestOnly: !state.bestOnly };
  next.selectedId ??= rowsFor(state)[0]?.id;
  return { ...next, selectedId: rowsFor(next)[selectedIndex(next)]?.id ?? next.selectedId };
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

export interface ModelSeries extends ChartSeries {
  /** The selected row of this model, else its best one. */
  row: Row;
}
export interface SeriesList {
  series: ModelSeries[];
  selected: number;
  /** Which models the chart shows. */
  scope: string;
  /** The selected row, when its model has no data for the X axis. */
  missing?: Row;
  /** Most lines that this chart can show. */
  capacity: number;
}
export const axisFor = (board: Board, state: BoardState): string =>
  board.chart?.kind === "lines" ? (state.axis ?? board.chart.axes[0] ?? "") : "";
/**
 * Lines of a score chart, best model first. A filter shows its matches. Without one the
 * source's own default models show, or the best ones, plus the selected model.
 */
export function seriesFor(board: Board, state: BoardState, capacity: number): SeriesList {
  const y = board.columns[0]?.key ?? "";
  const x = axisFor(board, state);
  const matches = visibleRows(state.rows, state.filter, y, board.columns[0]?.ascending ?? false);
  const selectedRow = state.rows.find((row) => row.id === state.selectedId);
  const selectedKey = selectedRow && modelKey(selectedRow);
  const featured = !state.filter && matches.some((row) => row.featured);
  const seen = new Set<string>();
  const all = matches.flatMap((best): (ModelSeries & { key: string })[] => {
    const key = modelKey(best);
    if (seen.has(key)) return [];
    seen.add(key);
    if (featured && !best.featured && key !== selectedKey) return [];
    const rows = sameModel(state, best);
    const modes = best.modes ?? rows.map(modeOf);
    const reasoning = modes.filter((mode) => mode.order > 0);
    const points = (reasoning.length ? reasoning : modes)
      .toSorted((a, b) => a.order - b.order)
      .flatMap(({ mode, metrics }) => {
        const px = metrics[x];
        const py = metrics[y];
        return px != null && px > 0 && py != null ? [{ mode, x: px, y: py }] : [];
      });
    if (!points.length) return [];
    const row = key === selectedKey && selectedRow ? selectedRow : best;
    return [
      {
        key,
        label: (best.model ?? best.name).replace(/^Claude /, ""),
        color: swatch(best),
        points,
        row,
      },
    ];
  });
  // The order follows the drawn points: a hidden non-reasoning mode can score higher.
  const top = (item: ModelSeries) => Math.max(...item.points.map((point) => point.y));
  all.sort((a, b) => top(b) - top(a));
  // More unfiltered lines than this cross too often to follow.
  const limit = state.filter || featured ? capacity : Math.min(capacity, 12);
  const shown = all.slice(0, limit);
  const chosen = all.find((item) => item.key === selectedKey);
  const extra = chosen && !shown.includes(chosen);
  if (extra) shown.splice(limit < capacity ? limit : limit - 1, 1, chosen);
  const count = extra ? shown.length - 1 : shown.length;
  const missing = Boolean(selectedKey && !chosen && seen.has(selectedKey));
  return {
    capacity,
    missing: missing ? selectedRow : undefined,
    series: shown,
    selected: Math.max(0, chosen ? shown.indexOf(chosen) : 0),
    scope: state.filter
      ? `${shown.length} of ${all.length} matches`
      : featured
        ? "site default models"
        : `top ${count} of ${all.length} models${extra ? " + selected" : ""}`,
  };
}
const modeOf = (row: Row) => ({
  mode: row.mode ?? "",
  order: row.modeOrder ?? 0,
  metrics: row.metrics,
});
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
