import { type Board, type Column, formatValue, metricOf, type Row } from "../model.ts";
import {
  EMPTY_SQUARE,
  ellipsis,
  meterCells,
  modeLabel,
  NARROW,
  rankingLayout,
  SQUARE,
  widthOf,
} from "./layout.ts";
import {
  type BoardState,
  poolRows,
  ranksFor,
  rowsFor,
  selectedIndex,
  windowStart,
} from "./state.ts";
import {
  type Block,
  cell,
  type Hit,
  type Line,
  type Part,
  pad,
  scrollbar,
  scrollHits,
  swatch,
} from "./text.ts";
import type { Ink } from "./theme.ts";

/** The header of the active metric. A label that does not fit is cut before the arrow. */
function withArrow(label: string, state: BoardState, width: number): string {
  const arrow = state.ascending ? "↑" : "↓";
  if (widthOf(`${label} ${arrow}`) <= width) return `${label} ${arrow}`;
  return `${ellipsis(label, width - 1)}${arrow}`;
}
/** Header cell of a sortable column. The active one carries the direction. */
export function columnHeader(column: Column, state: BoardState, width = column.width): Part {
  const active = column.key === state.sort;
  const label = column.short ?? column.label;
  return cell(
    active ? withArrow(label, state, width) : label,
    width,
    { color: active ? "strong" : "muted", bold: active },
    true,
  );
}
/** Value cell of a metric column. A missing value is a muted dash. */
export function metricCell(row: Row, column: Column, state: BoardState): Part {
  const value = row.metrics[column.key];
  const active = column.key === state.sort;
  return cell(
    formatValue(value, column.format),
    column.width,
    { color: value == null ? "muted" : active ? "strong" : "text", bold: active && value != null },
    true,
  );
}

/** Rows below one header line, with a scrollbar or pane divider in the last column. */
export function rankingList(
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
  header: Line,
  render: (row: Row, chosen: boolean, rank: number) => Line,
): Block {
  const rows = rowsFor(state);
  const ranks = ranksFor(state);
  const selected = selectedIndex(state, rows);
  const capacity = Math.max(1, height - 1);
  const start = windowStart(selected, rows.length, capacity);
  const bar = scrollbar(rows.length, capacity, height, start);
  const edge = (y: number): Line =>
    bar[y] ? [bar[y]] : divider ? [{ text: "│", color: "rule" }] : [{ text: " " }];
  const lines: Line[] = [[...pad(header, width - 1), ...edge(0)]];
  const hits: Hit[] = [];
  for (let y = 1; y < height; y++) {
    const index = start + y - 1;
    const row = rows[index];
    const chosen = index === selected;
    const line = row ? render(row, chosen, ranks.get(row.id) ?? index + 1) : [];
    lines.push([...pad(line, width - 1, chosen && row ? "selected" : undefined), ...edge(y)]);
    if (row) hits.push({ x: 0, y, width: width - 1, action: { type: "row", index } });
  }
  if (bar.length) hits.push(...scrollHits("scroll", width - 1, 0, height));
  return { lines, hits };
}
export const nameStyle = (chosen: boolean, color?: Ink): Omit<Part, "text"> => ({
  color: color ?? (chosen ? "strong" : "text"),
  bold: chosen,
});
export const gutter = (chosen: boolean): Part => ({ text: chosen ? "▌" : " ", color: "strong" });
/** A marked row has a shape of its own, not only a color. */
export const markCell = (state: BoardState, row: Row): Part =>
  state.marked?.includes(row.id) ? { text: "◆", color: "strong" } : { text: " " };

export function rankingTable(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  const layout = rankingLayout(board, rowsFor(state), width - 1, state.sort);
  const narrow = width - 1 < NARROW;
  const header: Line = [
    { text: " ".repeat(layout.lead) },
    cell(board.nameLabel, layout.name, { color: "muted" }),
    ...(layout.mode ? [cell("Mode", layout.mode, { color: "muted" })] : []),
    ...(layout.provider ? [cell("Provider", layout.provider, { color: "muted" })] : []),
    ...layout.columns.flatMap((column) => [{ text: " " }, columnHeader(column, state)]),
  ];
  const block = rankingList(state, width, height, divider, header, (row, chosen, rank) => [
    gutter(chosen),
    { text: `${rank}`.padStart(3), color: "muted" },
    markCell(state, row),
    ...(layout.mark ? [{ text: `${row.color ? SQUARE : " "} `, color: swatch(row) }] : []),
    cell(
      row.model ?? row.name,
      layout.name - 1,
      nameStyle(chosen, narrow ? swatch(row) : undefined),
    ),
    { text: " " },
    ...(layout.mode ? [cell(modeLabel(row.mode, narrow), layout.mode, { color: "text" })] : []),
    ...(layout.provider
      ? [cell(row.provider, layout.provider - 1, { color: "muted" }), { text: " " }]
      : []),
    ...layout.columns.flatMap((column) => [{ text: " " }, metricCell(row, column, state)]),
  ]);
  let x = width - 1 - layout.columns.reduce((sum, column) => sum + column.width + 1, 0);
  for (const column of layout.columns) {
    block.hits.push({
      x: x + 1,
      y: 0,
      width: column.width,
      action: { type: "sort", key: column.key },
    });
    x += column.width + 1;
  }
  return block;
}

/**
 * Bars of the active metric. The longest bar is the largest listed value. Bars start at zero,
 * or at the lowest value when ratings are negative.
 */
export function barChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  // The active metric can be one that the table does not show.
  const column = metricOf(board, state.sort) ?? board.columns[0];
  if (!column) return { lines: [], hits: [] };
  const rows = rowsFor(state);
  const narrow = width - 1 < NARROW;
  const known = poolRows(state).flatMap((row) => row.metrics[column.key] ?? []);
  // Days have no zero, so their bars start at the first one.
  const days = column.format === "day" && known.length > 0;
  const low = days ? Math.min(...known) : Math.min(0, ...known);
  const span = Math.max(low, ...known) - low;
  const longest = (values: string[]) => Math.max(0, ...values.map(widthOf));
  const modes = longest(rows.map((row) => modeLabel(row.mode, narrow)));
  const mode = modes ? Math.max(modes, 4) + 1 : 0;
  // An interval shows behind the value that it belongs to.
  const at = board.columns.indexOf(column);
  const next = at < 0 ? undefined : board.columns[at + 1];
  const interval = !narrow && next?.format === "interval" ? next : undefined;
  const format = (row: Row) => {
    const value = formatValue(row.metrics[column.key], column.format);
    const error = interval && row.metrics[interval.key];
    return error == null ? value : `${value} ${formatValue(error, "interval")}`;
  };
  const values = longest(rows.map(format));
  // The rank gives its cells to the bar on narrow screens.
  const marks = Boolean(state.marked?.length);
  const lead = narrow ? (marks ? 2 : 1) : 7;
  const room = width - 1 - lead - mode - values - 1;
  const name = Math.min(
    longest(rows.map((row) => row.model ?? row.name)) + 2,
    Math.max(narrow ? 17 : 22, Math.floor(room * 0.4)),
  );
  const bar = Math.max(1, room - name);
  const headerRoom = width - 1 - lead - name - mode;
  const label = narrow ? (column.short ?? column.label) : column.label;
  const metric = withArrow(label, state, headerRoom);
  const better = column.ascending ? "lower is better" : "higher is better";
  const direction = column.ascending === undefined ? "" : better;
  const from = low < 0 || days ? `from ${formatValue(low, column.format)}` : "";
  // Where the bars start matters more than which end is better.
  const notes = narrow ? [from] : [[direction, from].filter(Boolean).join(" · "), from];
  const note = notes.find((text) => text && widthOf(text) + 3 <= headerRoom - widthOf(metric));
  const header: Line = [
    { text: " ".repeat(lead) },
    cell(board.nameLabel, name, { color: "muted" }),
    ...(mode ? [cell("Mode", mode, { color: "muted" })] : []),
    {
      text: metric,
      color: "strong",
      bold: true,
    },
    { text: note ? `   ${note}` : "", color: "muted" },
  ];
  const block = rankingList(state, width, height, divider, header, (row, chosen, rank) => {
    const value = row.metrics[column.key];
    const filled = value == null || !span ? 0 : meterCells((value - low) / span, bar);
    return [
      gutter(chosen),
      ...(narrow
        ? marks
          ? [markCell(state, row)]
          : []
        : [
            { text: `${rank}`.padStart(3), color: "muted" as const },
            markCell(state, row),
            { text: `${row.color ? SQUARE : " "} `, color: swatch(row) },
          ]),
      cell(row.model ?? row.name, name - 1, nameStyle(chosen)),
      { text: " " },
      ...(mode ? [cell(modeLabel(row.mode, narrow), mode)] : []),
      { text: SQUARE.repeat(filled), color: swatch(row) ?? "text" },
      { text: EMPTY_SQUARE.repeat(value == null ? 0 : bar - filled), color: "rule" },
      { text: " ".repeat(value == null ? bar : 0) },
      cell(
        format(row),
        values + 1,
        { color: value == null ? "muted" : "strong", bold: value != null },
        true,
      ),
    ];
  });
  block.hits.push({
    x: lead + name + mode,
    y: 0,
    width: widthOf(metric),
    action: { type: "sort", key: column.key },
  });
  return block;
}
