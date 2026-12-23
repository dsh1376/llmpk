import { DIRECTORY, WEB_GROUP, WEB_PAGES } from "../directory.ts";
import { ellipsis, filterTail, widthOf } from "./layout.ts";
import { windowStart } from "./state.ts";
import { type Block, type Hit, type Line, pad, scrollbar, scrollHits } from "./text.ts";

/** The search and the cursor of the board directory. */
export interface Directory {
  query: string;
  /** Board ID or web page address under the cursor. */
  cursor?: string;
}
export interface Entry {
  id: string;
  label: string;
  group: string;
  description: string;
  /** A page that opens in the browser, in place of a board. */
  web: boolean;
  /** Lower-case text that a query matches. */
  text: string;
}

const entry = (
  id: string,
  label: string,
  group: string,
  description: string,
  web: boolean,
  slug = "",
): Entry => ({
  id,
  label,
  group,
  description,
  web,
  text: `${label} ${group} ${description} ${slug}`.toLocaleLowerCase(),
});
// Every board ID starts with aa/, so the search matches the part behind it.
const ENTRIES: Entry[] = [
  ...DIRECTORY.map((board) =>
    entry(
      board.id,
      board.label,
      board.group ?? "",
      board.description,
      false,
      board.id.replace("aa/", ""),
    ),
  ),
  ...WEB_PAGES.map((page) => entry(page.url, page.label, WEB_GROUP, page.description, true)),
];

/** Entries that match every word of the query, in directory order. */
export function directoryMatches(query: string): Entry[] {
  const terms = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((term) => term.replace(/^aa\//, ""))
    .filter(Boolean);
  return ENTRIES.filter((item) => terms.every((term) => item.text.includes(term)));
}
export const openDirectory = (cursor?: string): Directory => ({ query: "", cursor });
/** A new query puts the cursor on its first match. Clearing it keeps the cursor. */
export function searchDirectory(directory: Directory, query: string): Directory {
  return { query, cursor: query ? directoryMatches(query)[0]?.id : directory.cursor };
}
/** The entry under the cursor, or the first match when the cursor is not among the matches. */
export function cursorEntry({ query, cursor }: Directory): Entry | undefined {
  const entries = directoryMatches(query);
  return entries.find((item) => item.id === cursor) ?? entries[0];
}

/** A line of a column: a group heading, an entry, or nothing between groups. */
type Slot = { heading: string } | { entry: Entry } | undefined;
export const columnCount = (width: number): number => (width >= 120 ? 3 : width >= 72 ? 2 : 1);
/** Entry lines from which an empty line can separate the groups. */
const SPACED_PAGE = 13;

/** Columns of `height` lines. A heading starts each group and each column. */
function fillColumns(entries: Entry[], height: number, spaced: boolean): Slot[][] {
  let column: Slot[] = [];
  const columns = [column];
  for (const [i, item] of entries.entries()) {
    const starts = item.group !== entries[i - 1]?.group;
    // A heading never ends a column, because its first entry goes with it.
    const needed = starts ? (spaced ? 3 : 2) : 1;
    if (column.length && column.length + needed > height) {
      column = [];
      columns.push(column);
    }
    if (starts || !column.length) {
      if (spaced && column.length) column.push(undefined);
      column.push({ heading: item.group });
    }
    column.push({ entry: item });
  }
  return columns;
}
const linesOf = (grid: Slot[][]): number => Math.max(0, ...grid.map((column) => column.length));
/** The list in columns, read from top to bottom and then from left to right. */
function gridOf(entries: Entry[], width: number, page: number): Slot[][] {
  const count = columnCount(width);
  const lowest = (spaced: boolean) => {
    for (let height = Math.max(2, Math.ceil(entries.length / count)); ; height++) {
      const columns = fillColumns(entries, height, spaced);
      if (columns.length <= count) return columns;
    }
  };
  const roomy = lowest(page >= SPACED_PAGE);
  // Without the empty lines, the whole list may fit on one page.
  const dense = lowest(false);
  return linesOf(roomy) > page && linesOf(dense) <= page ? dense : roomy;
}
const idOf = (slot: Slot): string | undefined =>
  slot && "entry" in slot ? slot.entry.id : undefined;
/** Column and line of an entry. */
function placeOf(grid: Slot[][], id: string | undefined): [number, number] {
  for (const [x, column] of grid.entries()) {
    const y = column.findIndex((slot) => idOf(slot) === id);
    if (y >= 0) return [x, y];
  }
  return [0, 0];
}
/** The entry of a column that is nearest to line `line`. */
function nearest(column: Slot[], line: number): string | undefined {
  let best: string | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const [y, slot] of column.entries())
    if (idOf(slot) && Math.abs(y - line) < distance) {
      best = idOf(slot);
      distance = Math.abs(y - line);
    }
  return best;
}
function place(directory: Directory, width: number, page: number) {
  const grid = gridOf(directoryMatches(directory.query), width, page);
  const [x, y] = placeOf(grid, cursorEntry(directory)?.id);
  return { grid, x, y };
}

export type Move = "up" | "down" | "left" | "right" | "pageup" | "pagedown" | "first" | "last";
/** Up, down and pages follow the reading order. Left and right change the column. */
export function moveCursor(
  directory: Directory,
  move: Move,
  width: number,
  page: number,
): Directory {
  const entries = directoryMatches(directory.query);
  const current = cursorEntry(directory);
  if (!current) return directory;
  if (move === "left" || move === "right") {
    const { grid, x, y } = place(directory, width, page);
    const column = grid[x + (move === "left" ? -1 : 1)];
    return column ? { ...directory, cursor: nearest(column, y) } : directory;
  }
  const steps = {
    up: -1,
    down: 1,
    pageup: -page,
    pagedown: page,
    first: -entries.length,
    last: entries.length,
  };
  const at = entries.indexOf(current) + steps[move];
  return { ...directory, cursor: entries[Math.max(0, Math.min(entries.length - 1, at))]?.id };
}
/** The wheel moves within a column, so the view scrolls in one direction. */
export function wheelCursor(
  directory: Directory,
  delta: number,
  width: number,
  page: number,
): Directory {
  const { grid, x, y } = place(directory, width, page);
  const column = grid[x] ?? [];
  for (let line = y + delta; line >= 0 && line < column.length; line += delta) {
    const id = idOf(column[line]);
    if (id) return { ...directory, cursor: id };
  }
  return directory;
}
/** A scrollbar position from 0 at the top to 1, within the column of the cursor. */
export function seekCursor(
  directory: Directory,
  ratio: number,
  width: number,
  page: number,
): Directory {
  const { grid, x } = place(directory, width, page);
  const lines = linesOf(grid);
  return { ...directory, cursor: nearest(grid[x] ?? [], Math.round(ratio * (lines - 1))) };
}

export interface Marks {
  /** The board that the AA tab shows. */
  current?: string;
  failed: (id: string) => boolean;
}
function slotLine(slot: Slot, width: number, chosen: boolean, marks: Marks): Line {
  if (!slot) return [];
  if ("heading" in slot) return [{ text: ` ${slot.heading}`, color: "strong", bold: true }];
  const { id, label, web } = slot.entry;
  const link = web ? " ↗" : "";
  return [
    { text: chosen ? "▌" : " ", color: "strong" },
    { text: id === marks.current ? "●" : " ", color: "strong" },
    { text: marks.failed(id) ? "!" : " ", color: "error" },
    { text: " " },
    {
      text: ellipsis(label, width - 4 - widthOf(link)),
      color: chosen ? "strong" : "text",
      bold: chosen,
    },
    { text: link, color: "muted" },
  ];
}
function searchLine(query: string, width: number): Line {
  return pad(
    [
      { text: " / ", color: "strong", bold: true },
      { text: filterTail(query, width - 5), color: "text" },
      { text: "▏", color: "strong" },
      { text: query ? "" : "Type to find a board", color: "muted" },
    ],
    width,
  );
}

/** A search line over the grouped entries, with a scrollbar in the last column. */
export function directoryView(
  directory: Directory,
  width: number,
  height: number,
  marks: Marks,
): Block {
  const page = height - 1;
  const { grid, y: selected } = place(directory, width, page);
  const cursor = cursorEntry(directory)?.id;
  const total = linesOf(grid);
  const start = windowStart(selected, total, page);
  const cellWidth = Math.floor((width - 1) / columnCount(width));
  const bar = scrollbar(total, page, page, start);
  const lines: Line[] = [searchLine(directory.query, width)];
  const hits: Hit[] = [];
  for (let row = 0; row < page; row++) {
    const line: Line = [];
    for (const [x, column] of grid.entries()) {
      const slot = column[start + row];
      const id = idOf(slot);
      const chosen = id !== undefined && id === cursor;
      const content = slotLine(slot, cellWidth - 1, chosen, marks);
      line.push(...pad(content, cellWidth - 1, chosen ? "selected" : undefined), { text: " " });
      if (id)
        hits.push({
          x: x * cellWidth,
          y: row + 1,
          width: cellWidth - 1,
          action: { type: "entry", id },
        });
    }
    lines.push([...pad(line, width - 1), bar[row] ?? { text: " " }]);
  }
  if (!cursor)
    lines[1] = [
      { text: `  No boards match “${ellipsis(directory.query, width - 22)}”`, color: "text" },
    ];
  if (bar.length) hits.push(...scrollHits("scroll", width - 1, 1, page));
  return { lines, hits };
}
