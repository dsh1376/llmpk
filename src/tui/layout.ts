import type { Board, Column, Row } from "../model.ts";

// Bun.stringWidth accounts for CJK, combining marks and terminal graphemes.
export const widthOf = (value: string): number => Bun.stringWidth(value);
export function clean(value: string): string {
  return value.replace(/\p{Cc}/gu, " ");
}
export const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Keep the end of an edited query and its cursor in view. */
export function filterTail(value: string, width: number): string {
  if (widthOf(value) <= width) return value;
  const segments = graphemes.segment(value);
  let start = value.length;
  let room = width - 1;
  while (start > 0) {
    const previous = segments.containing(start - 1);
    if (!previous || widthOf(previous.segment) > room) break;
    room -= widthOf(previous.segment);
    start = previous.index;
  }
  return `…${value.slice(start)}`;
}
export function fit(value: string, width: number, right = false): string {
  const safe = clean(value);
  let result = "";
  for (const { segment } of graphemes.segment(safe)) {
    if (widthOf(result + segment) > width) break;
    result += segment;
  }
  const padding = " ".repeat(Math.max(0, width - widthOf(result)));
  return right ? padding + result : result + padding;
}
/** Truncates to `width` cells with a trailing ellipsis when text is cut. No padding. */
export function ellipsis(value: string, width: number): string {
  if (width <= 0) return "";
  if (widthOf(clean(value)) <= width) return clean(value);
  return `${fit(value, width - 1).trimEnd()}…`;
}
export function wrap(value: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.split("\n")) {
    let line = "";
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(
      clean(paragraph),
    )) {
      if (line && widthOf(line + segment) > width) {
        lines.push(line.trimEnd());
        line = "";
      }
      if (!line && !segment.trim()) continue;
      if (widthOf(segment) <= width) {
        line += segment;
        continue;
      }
      for (const { segment: part } of graphemes.segment(segment)) {
        if (widthOf(line + part) > width) {
          lines.push(line);
          line = "";
        }
        line += part;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Break a URL only where a line is full, so its parts join without gaps. */
export function wrapUrl(value: string, width: number): string[] {
  const lines = [""];
  for (const { segment } of graphemes.segment(clean(value))) {
    const last = lines.length - 1;
    if (widthOf(lines[last] + segment) > width) lines.push(segment);
    else lines[last] += segment;
  }
  return lines;
}

/** Small squares for filled and empty meter cells. */
export const SQUARE = "▪";
export const EMPTY_SQUARE = "▫";
/** Filled cells of a `width`-cell meter. Positive values fill at least one cell. */
export function meterCells(ratio: number, width: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0 || width <= 0) return 0;
  return Math.max(1, Math.round(Math.min(1, ratio) * width));
}

/** The tab bar is row 0. Every view starts below it. */
export const BODY_TOP = 1;
/** Below this height the status line shows only while it has something to report. */
export const STATUS_HEIGHT = 12;
/** Rows between the tab bar and the footer. */
export const bodyHeightFor = (height: number, notice: boolean): number =>
  height - BODY_TOP - (height >= STATUS_HEIGHT || notice ? 2 : 1);
/** Side pane cells, without the divider. 0 when the terminal is too small for one. */
export function sidePaneWidth(board: Board, width: number, height: number): number {
  if (width < 116 || height < 16) return 0;
  if (board.reading) return Math.floor(width * 0.44);
  if (board.layout === "calendar") return Math.min(Math.floor(width * 0.37), width - 81);
  return Math.max(42, Math.min(50, Math.floor(width * 0.3)));
}

/** Below this width lists drop the provider mark and shorten modes and dates. */
export const NARROW = 48;
const SHORT_MODES: Record<string, string> = {
  medium: "med",
  minimal: "min",
  reasoning: "think",
  persistent: "pers",
};
/** A model with one unnamed mode shows none. */
export function modeLabel(mode = "", narrow = false): string {
  if (mode === "default") return "";
  if (mode === "non-reasoning") return "none";
  return (narrow && SHORT_MODES[mode]) || mode;
}
export interface RankingLayout {
  /** Cells before the name: gutter, rank and provider mark. */
  lead: number;
  mark: boolean;
  name: number;
  mode: number;
  text?: { key: string; width: number };
  provider: number;
  /** In registry order, so a column does not move when it becomes active. */
  columns: Column[];
}
/** Fit the active metric first, then the other metrics that leave room for names. */
export function rankingLayout(
  board: Board,
  rows: Row[],
  width: number,
  sort: string,
): RankingLayout {
  const narrow = width < NARROW;
  const mark = !narrow && rows.some((row) => row.color);
  const lead = mark ? 7 : 5;
  const longest = Math.max(0, ...rows.map((row) => widthOf(modeLabel(row.mode, narrow))));
  const mode = longest ? Math.max(5, Math.min(narrow ? 6 : 11, longest + 1)) : 0;
  const text =
    board.textField && width >= (board.textField.minWidth ?? 0) ? board.textField : undefined;
  // Leave room for rollout cost beside the harness, even with a six-letter mode.
  const reserve = narrow ? 14 : text ? 20 : 22;
  let name = width - lead - mode - (text ? text.width + 1 : 0);
  const chosen = new Set<Column>();
  for (const column of board.columns.toSorted(
    (a, b) => Number(b.key === sort) - Number(a.key === sort),
  )) {
    if (chosen.size && name - column.width - 1 < reserve) continue;
    chosen.add(column);
    name -= column.width + 1;
  }
  const provider = !board.hideProvider && name >= 22 + 15 ? 15 : 0;
  return {
    lead,
    mark,
    mode,
    text,
    provider,
    name: name - provider,
    columns: board.columns.filter((column) => chosen.has(column)),
  };
}

/** Chosen items, in order, that fit `width` with `separator` between them. */
export function fitItems<T>(
  items: T[],
  width: number,
  separator: number,
  measure: (item: T) => number,
): T[] {
  const chosen: T[] = [];
  let used = 0;
  for (const item of items) {
    const next = used + (chosen.length ? separator : 0) + measure(item);
    if (next > width) continue;
    chosen.push(item);
    used = next;
  }
  return chosen;
}
export function wholeItems(items: string[], width: number, separator = " · "): string {
  return fitItems(items.filter(Boolean), width, widthOf(separator), widthOf).join(separator);
}

export interface TabItem {
  index: number;
  text: string;
  x: number;
}
/** Cells kept free at the right of named tabs for the source health. */
const HEALTH_WIDTH = 12;
/**
 * Use the longest names that fit, then drop padding, then all inactive names. A
 * one-cell gap for a separator precedes each board that starts a new layout.
 */
export function tabBar(width: number, active: number, boards: Board[]): TabItem[] {
  const place = (text: (board: Board, index: number) => string) => {
    let x = 0;
    return boards.map((board, index) => {
      if (index && board.layout !== boards[index - 1]?.layout) x++;
      const item = { index, text: ` ${index + 1}${text(board, index)}`, x };
      x += widthOf(item.text);
      return item;
    });
  };
  const end = (items: TabItem[]) => {
    const last = items.at(-1);
    return last ? last.x + widthOf(last.text) : 0;
  };
  for (const label of ["label", "short"] as const) {
    const items = place((board) => ` ${board[label]} `);
    if (end(items) + HEALTH_WIDTH <= width) return items;
  }
  const tight = place((board, index) => ` ${board.short}${index === active ? " " : ""}`);
  if (end(tight) <= width) return tight;
  return place((board, index) => (index === active ? ` ${board.short} ` : " "));
}
