import { type Board, type Column, formatValue, type Row } from "../model.ts";
import { statusTone } from "./calendar.ts";
import { ellipsis, NARROW, widthOf } from "./layout.ts";
import { columnHeader, metricCell } from "./ranking.ts";
import { type BoardState, rowsFor, selectedIndex, windowStart } from "./state.ts";
import { type Block, cell, type Hit, type Line, pad, scrollbar, scrollHits } from "./text.ts";

type Entry = { heading: string; count: number; index: number } | { row: Row; index: number };
function entriesFor(board: Board, rows: Row[]): Entry[] {
  const field = board.groupField;
  if (!field) return rows.map((row, index) => ({ row, index }));
  const entries: Entry[] = [];
  let group: { heading: string; count: number; index: number } | undefined;
  for (const [index, row] of rows.entries()) {
    const heading = row.fields[field] ?? "-";
    if (group?.heading !== heading) {
      group = { heading, count: 0, index };
      entries.push(group);
    }
    group.count++;
    entries.push({ row, index });
  }
  return entries;
}
/** Lines that show the whole feed: stories, headings and the header. */
export const feedHeight = (board: Board, state: BoardState): number =>
  entriesFor(board, rowsFor(state)).length + (board.groupField ? 0 : 1);

interface FeedLayout {
  /** First column, before the name: rank, order or date. */
  lead: Column;
  leadWidth: number;
  name: number;
  text?: { key: string; width: number };
  provider: number;
  columns: Column[];
}
function feedLayout(
  board: Board,
  rows: Row[],
  width: number,
  sort: string,
): FeedLayout | undefined {
  const lead = board.columns[0];
  if (!lead) return;
  const leadWidth = board.dateFirst ? (width < NARROW ? 6 : width < 72 ? 10 : 16) : 3;
  const text = board.textField;
  // Titles keep their full width before counts get a column.
  const longest = Math.max(0, ...rows.map((row) => widthOf(row.name)));
  const reserve = Math.min(width < NARROW ? 14 : 60, longest + 1);
  let name = width - leadWidth - 3 - (text ? text.width + 1 : 0);
  const chosen = new Set<Column>();
  // The grouped feed has no header, so it has no place for more columns.
  const optional = board.groupField ? [] : board.columns.slice(1);
  for (const column of optional.toSorted((a, b) => Number(b.key === sort) - Number(a.key === sort)))
    if (column.key === sort || name - column.width - 1 >= reserve) {
      chosen.add(column);
      name -= column.width + 1;
    }
  const provider = !board.hideProvider && name >= 26 + 15 ? 15 : 0;
  return {
    lead,
    leadWidth,
    text,
    provider,
    name: name - provider,
    columns: optional.filter((column) => chosen.has(column)),
  };
}
function leadText(row: Row, layout: FeedLayout): string {
  const value = row.metrics[layout.lead.key];
  if (layout.lead.format !== "date") return formatValue(value, layout.lead.format);
  const date = formatValue(value, "date");
  return layout.leadWidth < 10 ? date.slice(5, 10) || "-" : date.slice(0, layout.leadWidth);
}

/** Stories in source order, with headings when the source has sections. */
export function feedList(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  const rows = rowsFor(state);
  const layout = feedLayout(board, rows, width - 1, state.sort);
  if (!layout) return { lines: [], hits: [] };
  const { lead, leadWidth, text } = layout;
  const entries = entriesFor(board, rows);
  const selected = selectedIndex(state, rows);
  const top = board.groupField ? 0 : 1;
  const capacity = Math.max(1, height - top);
  const start = windowStart(
    entries.findIndex((entry) => "row" in entry && entry.index === selected),
    entries.length,
    capacity,
  );
  const date = lead.format === "date";
  const active = lead.key === state.sort;
  const leadHeader =
    (leadWidth < 16 ? (lead.short ?? lead.label) : lead.label) +
    (active ? (leadWidth < 6 ? "" : " ") + (state.ascending ? "↑" : "↓") : "");
  const content: Line[] = top
    ? [
        [
          { text: " " },
          cell(leadHeader, leadWidth, { color: active ? "strong" : "muted", bold: active }, !date),
          { text: "  " },
          cell(board.nameLabel, layout.name, { color: "muted" }),
          ...(text ? [cell(text.key, text.width + 1, { color: "muted" })] : []),
          ...(layout.provider ? [cell("Provider", layout.provider, { color: "muted" })] : []),
          ...layout.columns.flatMap((column) => [{ text: " " }, columnHeader(column, state)]),
        ],
      ]
    : [];
  const hits: Hit[] = [];
  if (top) {
    hits.push({ x: 1, y: 0, width: leadWidth, action: { type: "sort", key: lead.key } });
    let x = width - 1 - layout.columns.reduce((sum, column) => sum + column.width + 1, 0);
    for (const column of layout.columns) {
      hits.push({
        x: x + 1,
        y: 0,
        width: column.width,
        action: { type: "sort", key: column.key },
      });
      x += column.width + 1;
    }
  }
  for (const entry of entries.slice(start, start + capacity)) {
    hits.push({
      x: 0,
      y: content.length,
      width: width - 1,
      action: { type: "row", index: entry.index },
    });
    if (!("row" in entry)) {
      const count = ` ${entry.count}`;
      content.push([
        {
          text: ` ${ellipsis(entry.heading, width - 3 - count.length)}`,
          color: "strong",
          bold: true,
        },
        { text: count, color: "muted" },
      ]);
      continue;
    }
    const { row, index } = entry;
    const chosen = index === selected;
    const field = text ? row.fields[text.key] || "-" : "";
    const line: Line = [
      { text: chosen ? "▌" : " ", color: "strong" },
      cell(leadText(row, layout), leadWidth, { color: "muted" }, !date),
      { text: "  " },
      cell(row.name, layout.name - 1, { color: chosen ? "strong" : "text", bold: chosen }),
      { text: " " },
      ...(text ? [cell(field, text.width + 1, { color: statusTone(field) })] : []),
      ...(layout.provider ? [cell(row.provider, layout.provider, { color: "muted" })] : []),
      ...layout.columns.flatMap((column) => [{ text: " " }, metricCell(row, column, state)]),
    ];
    content.push(pad(line, width - 1, chosen ? "selected" : undefined));
  }
  const bar = scrollbar(entries.length, capacity, height, start);
  if (bar.length) hits.push(...scrollHits("scroll", width - 1, 0, height));
  const lines = Array.from(
    { length: height },
    (_, y): Line => [
      ...pad(content[y] ?? [], width - 1),
      bar[y] ?? (divider ? { text: "│", color: "rule" } : { text: " " }),
    ],
  );
  return { lines, hits };
}
