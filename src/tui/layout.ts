import type { Board, Column } from "../model.ts";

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
/** Preserve the reasoning variant when the name has to be shortened. */
export function modelLabel(name: string, width: number): string {
  if (widthOf(name) <= width) return name;
  const match = / (\[[^\]]+\]|\([^,)]+(?:,[^)]*)?\))$/.exec(name);
  if (match) {
    const suffix = match[0].replace(/,.*\)$/, "…)");
    const room = width - widthOf(suffix);
    if (room >= 5) return ellipsis(name.slice(0, match.index), room) + suffix;
  }
  return ellipsis(name, width);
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

/** Small squares for filled and empty meter cells. */
export const SQUARE = "▪";
export const EMPTY_SQUARE = "▫";
/** Filled cells of a `width`-cell meter. Positive values fill at least one cell. */
export function meterCells(ratio: number, width: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0 || width <= 0) return 0;
  return Math.max(1, Math.round(Math.min(1, ratio) * width));
}

/**
 * Shell rows: tab bar (0) and board title rule (1) above the body; key hints and
 * the status line below it. Renderers and mouse hit tests share these values.
 */
export const BODY_TOP = 2;
export const CHROME_ROWS = 4;
/** Reserve a line for the board's metric keys only when they all fit. */
export function sortHints(board: Board, width: number, height: number) {
  if (height < 16) return [];
  const keys = board.columns.filter((c) => c.hotkey);
  if (keys.length < 2) return [];
  const hints = keys.map((c) => ({ key: c.hotkey, label: c.short ?? c.label }));
  return hints.reduce((n, h) => n + widthOf(h.label) + 4, 6) <= width ? hints : [];
}
export const bodyHeightFor = (height: number, shortcuts: boolean): number =>
  height - CHROME_ROWS - Number(shortcuts);
export function detailPaneWidth(width: number, height: number): number {
  return width >= 116 && height >= 16 ? Math.max(36, Math.min(48, Math.floor(width * 0.3))) : 0;
}
/** Table and chart rows: one header line when the body has room for it. */
export function listGeometry(bodyHeight: number): { header: boolean; capacity: number } {
  const header = bodyHeight > 1;
  return { header, capacity: Math.max(1, bodyHeight - (header ? 1 : 0)) };
}
/** Cells before the row name: selection gutter, right-aligned rank and one space. */
export const RANK_WIDTH = 5;

export interface TableLayout {
  columns: Column[];
  nameWidth: number;
  rankWidth: number;
  providerWidth: number;
  gap: number;
  width: number;
  /** Inline bar cells after the active metric, including its leading space. */
  bar: number;
  textField?: { key: string; width: number };
}
export function tableLayout(
  board: Board,
  width: number,
  sort: string,
  compact: boolean,
): TableLayout {
  const rankWidth = board.numberedStories ? 2 : RANK_WIDTH;
  const reserve = board.nameReserve ?? 26;
  const gap = compact ? 0 : 1;
  const textField =
    board.textField && width >= (board.textField.minWidth ?? 0) ? board.textField : undefined;
  let remaining = width - rankWidth - (textField ? textField.width + 1 : 0);
  const full = board.columns.reduce((sum, c) => sum + c.width + gap, 1 - gap);
  const chart = board.views.includes("chart");
  const dense = chart && remaining < reserve + full + (board.hideProvider ? 0 : 15);
  const ordered = board.columns.toSorted((a, b) => Number(b.key === sort) - Number(a.key === sort));
  const columns: Column[] = [];
  for (const [i, base] of ordered.entries()) {
    let column = base;
    if (base.format === "date" && width < 60) {
      column = { ...base, label: "UTC date", width: 10 };
    } else if (
      dense ||
      (board.numberedStories && base.format === "number" && i > 0 && base.width > 4)
    ) {
      const short = base.narrow ?? base.short ?? base.label;
      const cells = Math.max(base.format === "percent" ? 6 : 7, widthOf(short) + (i ? 0 : 2));
      column = { ...base, short, width: cells + (compact && i && widthOf(short) >= cells ? 1 : 0) };
    }
    const cost = column.width + (i ? gap : 1);
    if (i && remaining - cost < reserve) continue;
    columns.push(column);
    remaining -= cost;
  }
  const providerWidth = !board.hideProvider && remaining >= reserve + 15 ? 14 : 0;
  if (providerWidth) remaining -= providerWidth + 1;
  const bar = chart && remaining >= Math.max(34, reserve + 8) ? 8 : 0;
  return {
    columns,
    rankWidth,
    nameWidth: remaining - bar,
    providerWidth,
    gap,
    width,
    bar,
    textField,
  };
}
/** Metric column x offsets, relative to the first cell of a table row. */
export function metricPositions(layout: TableLayout): { column: Column; x: number }[] {
  let x =
    layout.rankWidth +
    layout.nameWidth +
    1 +
    (layout.textField ? layout.textField.width + 1 : 0) +
    (layout.providerWidth ? layout.providerWidth + 1 : 0);
  return layout.columns.map((column, i) => {
    const result = { column, x };
    x += column.width + (i === 0 ? layout.bar : 0) + layout.gap;
    return result;
  });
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
export interface TabBar {
  brand: boolean;
  items: TabItem[];
}
export const BRAND = " llmpk ";
/**
 * Reduce padding before dropping names. Keep each number inside its hit area.
 */
export function tabBar(width: number, active: number, boards: Board[], reserve = 0): TabBar {
  const total = (items: { text: string }[]) =>
    items.reduce((sum, item) => sum + widthOf(item.text), 0);
  const named = (label: "label" | "short", tight = false) =>
    boards.map((board, index) => ({
      index,
      text: ` ${index + 1} ${board[label]}${tight && index !== active ? "" : " "}`,
    }));
  let visible = named("label");
  if (total(visible) > width) visible = named("short");
  if (total(visible) > width) visible = named("short", true);
  if (total(visible) > width)
    visible = boards.map((board, index) => ({
      index,
      text: index === active ? ` ${index + 1} ${board.short} ` : ` ${index + 1} `,
    }));
  const brand = total(visible) + widthOf(BRAND) + 1 + reserve <= width;
  let x = brand ? widthOf(BRAND) + 1 : 0;
  return {
    brand,
    items: visible.map((item) => {
      const result = { ...item, x };
      x += widthOf(item.text);
      return result;
    }),
  };
}
