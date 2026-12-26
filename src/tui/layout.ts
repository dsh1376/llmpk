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
/** Truncates in the middle, so that texts that differ only at the end stay apart. */
export function middleEllipsis(value: string, width: number): string {
  if (widthOf(value) <= width) return value;
  const tail = filterTail(value, Math.ceil(width / 2));
  return `${fit(value, width - widthOf(tail)).trimEnd()}${tail}`;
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

/**
 * A solid bar that ends to an eighth of a cell, padded to `width`. It covers less than one
 * cell for a small positive value.
 */
export function solidBar(ratio: number, width: number): string {
  const share = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  const eighths = share > 0 ? Math.max(1, Math.round(share * width * 8)) : 0;
  const end = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"][eighths % 8] ?? "";
  return ("█".repeat(Math.floor(eighths / 8)) + end).padEnd(width);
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
/** Name cells that stay when the active interval needs its column beside it. */
const MIN_NAME = 8;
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
  const reserve = narrow ? 14 : 22;
  let name = width - lead - mode;
  const chosen = new Set<Column>();
  // The active metric shows also when the table has no column for it.
  const added = board.columns.some((column) => column.key === sort)
    ? undefined
    : board.extra?.find((column) => column.key === sort);
  const columns = added ? [...board.columns, added] : board.columns;
  // An interval is the error of the column before it, so it does not show without that column.
  const measured = (column?: Column) =>
    column?.format === "interval" && column !== added
      ? columns[columns.indexOf(column) - 1]
      : undefined;
  const active = columns.find((column) => column.key === sort);
  const partner = measured(active);
  const order = (column: Column) => (column === active ? 0 : column === partner ? 1 : 2);
  for (const column of columns.toSorted((a, b) => order(a) - order(b))) {
    const base = measured(column);
    if (base && column !== active && !chosen.has(base)) continue;
    const least = column === partner ? MIN_NAME : reserve;
    if (chosen.size && name - column.width - 1 < least) continue;
    chosen.add(column);
    name -= column.width + 1;
  }
  const provider = !board.hideProvider && name >= 22 + 15 ? 15 : 0;
  return {
    lead,
    mark,
    mode,
    provider,
    name: name - provider,
    columns: columns.filter((column) => chosen.has(column)),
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

export interface TabItem {
  index: number;
  text: string;
  x: number;
}
/** Cells kept free at the right of named tabs for the source health. */
const HEALTH_WIDTH = 12;
/** A name behind the name of one tab: the board that the tab shows. */
export interface TabTitle {
  index: number;
  text: string;
}
/** Tabs get narrower before a title gets shorter than this. */
const TITLE_WIDTH = 16;
/**
 * Use the longest names that fit, then drop padding, then all inactive names. A
 * one-cell gap for a separator precedes each board that starts a new layout.
 */
/** Both ranking layouts compare models, so their tabs form one group. */
const tabGroup = (board?: Board) => (board?.layout === "explorer" ? "ranking" : board?.layout);
export function tabBar(
  width: number,
  active: number,
  boards: Board[],
  title?: TabTitle,
): TabItem[] {
  const place = (text: (board: Board, index: number) => string) => {
    let x = 0;
    return boards.map((board, index) => {
      if (index && tabGroup(board) !== tabGroup(boards[index - 1])) x++;
      const item = { index, text: ` ${index + 1}${text(board, index)}`, x };
      x += widthOf(item.text);
      return item;
    });
  };
  const end = (items: TabItem[]) => {
    const last = items.at(-1);
    return last ? last.x + widthOf(last.text) : 0;
  };
  type Text = (more: string) => (board: Board, index: number) => string;
  const name = (board: Board, index: number, key: "label" | "short", more: string) =>
    index === title?.index ? `${board[key]}${more}` : board[key];
  // Forms from the longest to the shortest, with the cells that each leaves free.
  const forms: [keep: number, text: Text][] = [
    [HEALTH_WIDTH, (more) => (board, i) => ` ${name(board, i, "label", more)} `],
    [HEALTH_WIDTH, (more) => (board, i) => ` ${name(board, i, "short", more)} `],
    [0, (more) => (board, i) => ` ${name(board, i, "short", more)}${i === active ? " " : ""}`],
  ];
  const narrowest: Text = (more) => (board, i) =>
    i === active ? ` ${name(board, i, "short", more)} ` : " ";
  const separator = " › ";
  const whole = title ? separator.length + widthOf(title.text) : 0;
  const needed = Math.min(whole, separator.length + TITLE_WIDTH);
  const free = (keep: number, text: Text) => width - keep - end(place(text("")));
  // A whole title beats long tab names. A cut title beats the cells for the health.
  const [keep, text] = forms.find(([, text]) => free(HEALTH_WIDTH, text) >= whole) ??
    forms.find(([keep, text]) => free(keep, text) >= needed) ?? [0, narrowest];
  const room = free(keep, text) - separator.length;
  return place(text(title && room > 0 ? `${separator}${middleEllipsis(title.text, room)}` : ""));
}
