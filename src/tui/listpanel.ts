/**
 * One list for the filters, the metrics and the categories of a ranking board: a search line
 * over the entries. Letters and digits are text, and Space or Enter chooses.
 */
import type { Key } from "ink";
import { type Board, formatValue } from "../model.ts";
import { clearFilters, facetsOf, toggleTrait } from "./facets.ts";
import { clean, ellipsis, filterTail, graphemes, widthOf } from "./layout.ts";
import {
  type BoardState,
  changeSort,
  listedRows,
  openSlice,
  rowsFor,
  selectedIndex,
  windowStart,
} from "./state.ts";
import { type Block, cell, type Hit, type Line, pad, scrollbar, scrollHits } from "./text.ts";
import { metricsOf, openCategory } from "./views.ts";

export type ListKind = "filters" | "metrics" | "categories";
export interface ListPanel {
  kind: ListKind;
  query: string;
  /** ID of the entry under the cursor. */
  cursor?: string;
}
export interface ListItem {
  id: string;
  label: string;
  /** A heading starts each group of entries with the same one. */
  heading?: string;
  /** Text at the right edge: a count or a value. */
  note: string;
  /** A checkbox, the mark of the current choice, or neither. */
  mark: "on" | "off" | "current" | "none";
  dim?: boolean;
  apply: (state: BoardState) => BoardState;
  /** A choice of one closes the list. */
  closes: boolean;
}

/** What the search line asks for. */
const ENTRIES: Record<ListKind, [one: string, many: string]> = {
  filters: ["a value", "values"],
  metrics: ["a metric", "metrics"],
  categories: ["a category", "categories"],
};

function filterItems(state: BoardState): ListItem[] {
  const count = Object.values(state.traits ?? {}).reduce((sum, values) => sum + values.length, 0);
  const clear: ListItem = {
    id: "clear",
    label: "Clear all filters",
    note: count ? `${count} selected` : "",
    mark: "none",
    dim: !count && !state.filter,
    apply: clearFilters,
    closes: false,
  };
  return [
    clear,
    ...facetsOf(state).flatMap(({ trait, label, values }) =>
      values.map(
        ({ value, count, selected }): ListItem => ({
          id: `${trait}\u0000${value}`,
          label: value,
          heading: label,
          note: `${count}`,
          mark: selected ? "on" : "off",
          dim: !count && !selected,
          apply: (s) => toggleTrait(s, trait, value),
          closes: false,
        }),
      ),
    ),
  ];
}
/** Every metric with values, with its value in the selected row. */
function metricItems(board: Board, state: BoardState): ListItem[] {
  const rows = rowsFor(state);
  const row = rows[selectedIndex(state, rows)];
  return metricsOf(board, listedRows(state)).map((column): ListItem => {
    const current = column.key === state.sort;
    const label = column.detail ?? column.label;
    return {
      id: column.key,
      label: current ? `${label} ${state.ascending ? "↑" : "↓"}` : label,
      note: row ? formatValue(row.metrics[column.key], column.format) : "",
      mark: current ? "current" : "none",
      apply: (s) => changeSort(s, column.key, column.ascending ?? false),
      closes: true,
    };
  });
}
function categoryItems(state: BoardState): ListItem[] {
  const open = openSlice(state)?.key;
  const item = (id: string, label: string, rows: number, slice?: string): ListItem => ({
    id,
    label,
    note: `${rows}`,
    mark: open === slice ? "current" : "none",
    apply: (s) => openCategory(s, slice),
    closes: true,
  });
  return [
    item("overall", "Overall", state.rows.length),
    ...(state.slices ?? []).map((slice) =>
      item(`slice ${slice.key}`, slice.label, slice.rows.length, slice.key),
    ),
  ];
}

/** Entries that match every word of the query. A heading counts as part of its entries. */
export function listItems(board: Board, state: BoardState, list: ListPanel): ListItem[] {
  const { kind, query } = list;
  const items =
    kind === "filters"
      ? filterItems(state)
      : kind === "metrics"
        ? metricItems(board, state)
        : categoryItems(state);
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return items;
  return items.filter((item) => {
    const text = `${item.heading ?? ""} ${item.label}`.toLocaleLowerCase();
    return item.id !== "clear" && terms.every((term) => text.includes(term));
  });
}
/** The cursor starts on the current choice or a selected value, else on the first value. */
export function openList(board: Board, state: BoardState, kind: ListKind): ListPanel {
  const items = listItems(board, state, { kind, query: "" });
  const start =
    items.find((item) => item.mark === "on" || item.mark === "current") ??
    items.find((item) => item.id !== "clear") ??
    items[0];
  return { kind, query: "", cursor: start?.id };
}
/** The entry under the cursor, or the first one when the cursor is not among the entries. */
export const listCursor = (items: ListItem[], list: ListPanel): ListItem | undefined =>
  items.find((item) => item.id === list.cursor) ?? items[0];
/** A new query puts the cursor on its first match. Clearing it keeps the cursor. */
export function searchList(
  board: Board,
  state: BoardState,
  list: ListPanel,
  query: string,
): ListPanel {
  const next = { ...list, query };
  return query ? { ...next, cursor: listItems(board, state, next)[0]?.id } : next;
}
export function moveList(items: ListItem[], list: ListPanel, delta: number): ListPanel {
  const current = listCursor(items, list);
  if (!current) return list;
  const at = Math.max(0, Math.min(items.length - 1, items.indexOf(current) + delta));
  return { ...list, cursor: items[at]?.id };
}

/** What a key or a click does to an open list. */
export interface ListResult {
  /** Absent: the list closes. */
  list?: ListPanel;
  /** The entry that was chosen, to apply to the board. */
  item?: ListItem;
}
/** Keys of an open list, where printable keys are text. `page` entries fit the panel. */
export function listKey(
  board: Board,
  state: BoardState,
  list: ListPanel,
  input: string,
  key: Omit<Key, "shift" | "super" | "hyper" | "capsLock" | "numLock" | "eventType">,
  page: number,
): ListResult {
  const items = listItems(board, state, list);
  const search = (query: string): ListResult => ({
    list: searchList(board, state, list, query),
  });
  const step = key.upArrow
    ? -1
    : key.downArrow
      ? 1
      : key.pageUp
        ? -page
        : key.pageDown
          ? page
          : key.home
            ? -items.length
            : key.end
              ? items.length
              : 0;
  if (key.escape) return list.query ? search("") : {};
  if (step) return { list: moveList(items, list, step) };
  // Space also toggles a filter. The other lists take it as text: their names have spaces.
  if (key.return || (input === " " && list.kind === "filters"))
    return { list, item: listCursor(items, list) };
  if (key.backspace || key.delete) {
    const last = graphemes.segment(list.query).containing(list.query.length - 1);
    return search(list.query.slice(0, last?.index ?? 0));
  }
  if (key.ctrl && input === "u") return search("");
  if (key.ctrl || key.meta || key.tab || !input) return { list };
  // A slow connection can send Enter in the same text as the letters before it.
  const enter = input.endsWith("\r");
  const query = list.query + clean(enter ? input.slice(0, -1) : input);
  const next = searchList(board, state, list, query);
  if (!enter) return { list: next };
  return { list: next, item: listCursor(listItems(board, state, next), next) };
}
/** A click on an entry moves the cursor there and chooses it. */
export function pickEntry(
  board: Board,
  state: BoardState,
  list: ListPanel,
  id: string,
): ListResult {
  const item = listItems(board, state, list).find((entry) => entry.id === id);
  return { list: item ? { ...list, cursor: id } : list, item };
}
/** A click on the scrollbar, at `ratio` of its height, puts the cursor there. */
export function seekList(
  board: Board,
  state: BoardState,
  list: ListPanel,
  ratio: number,
): ListPanel {
  const items = listItems(board, state, list);
  const current = listCursor(items, list);
  const at = current ? items.indexOf(current) : 0;
  return moveList(items, list, Math.round(ratio * (items.length - 1)) - at);
}

const BOXES: Record<ListItem["mark"], string> = {
  on: "[x] ",
  off: "[ ] ",
  current: "● ",
  none: "  ",
};
function itemLine(item: ListItem, chosen: boolean, width: number): Line {
  // The clear entry has no mark, so it starts where the boxes do.
  const box = item.id === "clear" ? "" : BOXES[item.mark];
  const note = ellipsis(item.note, Math.floor(width / 2));
  const room = width - 1 - widthOf(box) - (note ? widthOf(note) + 1 : 0);
  const on = item.mark === "on" || item.mark === "current";
  return pad(
    [
      { text: chosen ? "▌" : " ", color: "strong" },
      { text: box, color: on ? "strong" : "muted" },
      cell(item.label, room, {
        color: item.dim ? "muted" : on || chosen ? "strong" : "text",
        bold: chosen,
      }),
      { text: note ? ` ${note}` : "", color: "muted" },
    ],
    width,
    chosen ? "selected" : undefined,
  );
}

/** A search line over the entries, with a scrollbar in the last column. */
export function listView(
  board: Board,
  state: BoardState,
  list: ListPanel,
  width: number,
  height: number,
): Block {
  const items = listItems(board, state, list);
  const cursor = listCursor(items, list);
  const [one, many] = ENTRIES[list.kind];
  const search = pad(
    [
      { text: " / ", color: "strong", bold: true },
      { text: filterTail(list.query, width - 5), color: "text" },
      { text: "▏", color: "strong" },
      { text: list.query ? "" : `Type to find ${one}`, color: "muted" },
    ],
    width,
  );
  const lines: Line[] = [];
  const picks: (string | undefined)[] = [];
  let at = 0;
  for (const [i, item] of items.entries()) {
    if (item.heading && item.heading !== items[i - 1]?.heading) {
      lines.push([{ text: ` ${item.heading}`, color: "strong", bold: true }]);
      picks.push(undefined);
    }
    if (item === cursor) at = lines.length;
    lines.push(itemLine(item, item === cursor, width - 1));
    picks.push(item.id);
  }
  if (!items.length)
    lines.push([
      { text: `  No ${many} match “${ellipsis(list.query, width - 24)}”`, color: "text" },
    ]);
  const page = Math.max(1, height - 1);
  const start = windowStart(at, lines.length, page);
  const bar = scrollbar(lines.length, page, page, start);
  const hits: Hit[] = [];
  const body = Array.from({ length: page }, (_, y): Line => {
    const id = picks[start + y];
    if (id) hits.push({ x: 0, y: y + 1, width: width - 1, action: { type: "pick", id } });
    return [...pad(lines[start + y] ?? [], width - 1), bar[y] ?? { text: " " }];
  });
  // Not "scroll": the table beside the list has its own bar.
  if (bar.length) hits.push(...scrollHits("panel", width - 1, 1, page));
  return { lines: [search, ...body].slice(0, height), hits };
}
