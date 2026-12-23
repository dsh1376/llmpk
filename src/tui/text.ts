import type { Row } from "../model.ts";
import type { Explorer } from "./explorer.ts";
import { clean, ellipsis, fit, widthOf } from "./layout.ts";
import type { ListKind } from "./listpanel.ts";
import type { BoardState } from "./state.ts";
import type { Ink } from "./theme.ts";

/** One styled run of text. A line is a sequence of runs. */
export interface Part {
  text: string;
  color?: Ink;
  bold?: boolean;
  underline?: boolean;
  bg?: Ink;
}
export type Line = Part[];

/** What a mouse click does. Row numbers index the visible list. */
export type Action =
  | { type: "tab"; index: number }
  | { type: "row"; index: number }
  | { type: "sort"; key: string }
  /** Select a model variant of a chart. */
  | { type: "point"; id: string }
  /** Highlight all variants of a model. */
  | { type: "family"; family: string }
  /** Inspect a day of a usage chart. */
  | { type: "day"; index: number }
  /** Emphasize one series of a usage chart. */
  | { type: "focus"; id: string }
  /** Any other change of a chart board, such as an option or a listed model. */
  | { type: "explorer"; apply: (state: Explorer) => Explorer }
  | { type: "month"; delta: number }
  /** Any other change of a ranking board, such as a chart option. */
  | { type: "board"; apply: (state: BoardState) => BoardState }
  /** Open the list of filters, metrics or categories. */
  | { type: "list"; kind: ListKind }
  /** Choose an entry of the open list. */
  | { type: "pick"; id: string }
  /** Show other models of the comparison. */
  | { type: "page"; delta: number }
  /** Open an entry of the board directory: a board ID or the address of a web page. */
  | { type: "entry"; id: string }
  /** A list scrollbar cell. `ratio` runs from 0 at the top to 1. */
  | { type: "scroll"; ratio: number }
  /** A details or help scrollbar cell. */
  | { type: "panel"; ratio: number };
/** A one-row click target. Later hits in a list cover earlier ones. */
export interface Hit {
  x: number;
  y: number;
  width: number;
  action: Action;
}
/** Rendered lines and their click targets, both relative to the view's top left cell. */
export interface Block {
  lines: Line[];
  hits: Hit[];
}

export const lineWidth = (line: Line): number =>
  line.reduce((sum, part) => sum + widthOf(clean(part.text)), 0);

/** Cut a line at `width` cells. */
export function clip(line: Line, width: number): Line {
  const result: Line = [];
  let used = 0;
  for (const part of line) {
    const text = clean(part.text);
    if (!text) continue;
    const kept =
      widthOf(text) <= width - used ? text : fit(text, Math.max(0, width - used)).trimEnd();
    if (!kept) break;
    result.push({ ...part, text: kept });
    used += widthOf(kept);
  }
  return result;
}
/** Clip or pad a line to exactly `width` cells. `bg` fills parts without their own. */
export function pad(line: Line, width: number, bg?: Ink): Line {
  const parts = clip(line, width);
  const rest = width - lineWidth(parts);
  if (rest > 0) parts.push({ text: " ".repeat(rest) });
  return bg ? parts.map((part) => ({ ...part, bg: part.bg ?? bg })) : parts;
}
/** Put `right` at the right edge. The left side gives way when both do not fit. */
export function spread(left: Line, right: Line, width: number): Line {
  const room = Math.max(0, width - lineWidth(right));
  return [...pad(left, room), ...right];
}
export const shift = (hits: Hit[], x: number, y: number): Hit[] =>
  hits.map((hit) => ({ ...hit, x: hit.x + x, y: hit.y + y }));

/** The provider color of a row, if its source gives one. */
export const swatch = (row: Pick<Row, "color">): Ink | undefined =>
  row.color ? { dark: row.color } : undefined;

export const cell = (
  text: string,
  width: number,
  style: Omit<Part, "text"> = {},
  right = false,
) => ({
  ...style,
  text: fit(ellipsis(text, width), width, right),
});
/** Scrollbar cells of a view, or an empty list when everything is visible. */
export function scrollbar(total: number, visible: number, size: number, offset: number): Part[] {
  if (total <= visible || size < 1) return [];
  const length = Math.max(1, Math.round((size * visible) / total));
  const top = Math.round(Math.max(0, Math.min(1, offset / (total - visible))) * (size - length));
  return Array.from({ length: size }, (_, i) =>
    i >= top && i < top + length ? { text: "┃", color: "muted" } : { text: "│", color: "rule" },
  );
}
/** Click targets for a scrollbar at column `x`. */
export const scrollHits = (type: "scroll" | "panel", x: number, y: number, size: number): Hit[] =>
  Array.from({ length: size }, (_, i) => ({
    x,
    y: y + i,
    width: 1,
    action: { type, ratio: i / Math.max(1, size - 1) },
  }));
