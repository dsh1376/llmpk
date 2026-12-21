import {
  type Board,
  type Column,
  formatValue,
  type MetricFormat,
  paretoRows,
  type Row,
} from "../model.ts";
import {
  EMPTY_SQUARE,
  meterCells,
  modeLabel,
  NARROW,
  rankingLayout,
  SQUARE,
  widthOf,
  wrap,
} from "./layout.ts";
import { chartCapacity, lineChart } from "./linechart.ts";
import {
  axisFor,
  type BoardState,
  ranksFor,
  rowsFor,
  type SeriesList,
  selectedIndex,
  seriesFor,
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
  shift,
  swatch,
} from "./text.ts";
import type { Ink } from "./theme.ts";

const arrow = (state: BoardState) => (state.ascending ? " ↑" : " ↓");
/** Header cell of a sortable column. The active one carries the direction. */
export function columnHeader(column: Column, state: BoardState, width = column.width): Part {
  const active = column.key === state.sort;
  return cell(
    (column.short ?? column.label) + (active ? arrow(state) : ""),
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
function rankingList<T extends Row>(
  state: BoardState,
  rows: T[],
  width: number,
  height: number,
  divider: boolean,
  header: Line,
  render: (row: T, chosen: boolean, rank: number) => Line,
): Block {
  const ranks = state.view === "pareto" ? undefined : ranksFor(state);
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
    const line = row ? render(row, chosen, ranks?.get(row.id) ?? index + 1) : [];
    lines.push([...pad(line, width - 1, chosen && row ? "selected" : undefined), ...edge(y)]);
    if (row) hits.push({ x: 0, y, width: width - 1, action: { type: "row", index } });
  }
  if (bar.length) hits.push(...scrollHits("scroll", width - 1, 0, height));
  return { lines, hits };
}
const nameStyle = (chosen: boolean, color?: Ink): Omit<Part, "text"> => ({
  color: color ?? (chosen ? "strong" : "text"),
  bold: chosen,
});
const gutter = (chosen: boolean): Part => ({ text: chosen ? "▌" : " ", color: "strong" });

export function rankingTable(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  const rows = rowsFor(state);
  const layout = rankingLayout(board, rows, width - 1, state.sort);
  const narrow = width - 1 < NARROW;
  const { text } = layout;
  const header: Line = [
    { text: " ".repeat(layout.lead) },
    cell(board.nameLabel, layout.name, { color: "muted" }),
    ...(layout.mode ? [cell("Mode", layout.mode, { color: "muted" })] : []),
    ...(text ? [cell(text.key, text.width + 1, { color: "muted" })] : []),
    ...(layout.provider ? [cell("Provider", layout.provider, { color: "muted" })] : []),
    ...layout.columns.flatMap((column) => [{ text: " " }, columnHeader(column, state)]),
  ];
  const block = rankingList(state, rows, width, height, divider, header, (row, chosen, rank) => [
    gutter(chosen),
    { text: `${rank}`.padStart(3), color: "muted" },
    { text: " " },
    ...(layout.mark ? [{ text: `${row.color ? SQUARE : " "} `, color: swatch(row) }] : []),
    cell(
      row.model ?? row.name,
      layout.name - 1,
      nameStyle(chosen, narrow ? swatch(row) : undefined),
    ),
    { text: " " },
    ...(layout.mode ? [cell(modeLabel(row.mode, narrow), layout.mode, { color: "text" })] : []),
    ...(text
      ? [cell(row.fields[text.key] || "-", text.width, { color: "muted" }), { text: " " }]
      : []),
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

/** Bars of the active metric. The longest bar is the largest value of the board. */
export function barChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  const column = board.columns.find((item) => item.key === state.sort) ?? board.columns[0];
  if (!column) return { lines: [], hits: [] };
  const rows = rowsFor(state);
  const narrow = width - 1 < NARROW;
  const max = Math.max(0, ...state.rows.map((row) => row.metrics[column.key] ?? 0));
  const longest = (values: string[]) => Math.max(0, ...values.map(widthOf));
  const modes = longest(rows.map((row) => modeLabel(row.mode, narrow)));
  const mode = modes ? Math.max(modes, 4) + 1 : 0;
  const format = (row: Row) => formatValue(row.metrics[column.key], column.format);
  const values = longest(rows.map(format));
  // The rank gives its cells to the bar on narrow screens.
  const lead = narrow ? 1 : 7;
  const room = width - 1 - lead - mode - values - 1;
  const name = Math.min(
    longest(rows.map((row) => row.model ?? row.name)) + 2,
    Math.max(narrow ? 17 : 22, Math.floor(room * 0.4)),
  );
  const bar = Math.max(1, room - name);
  const metric = `${narrow ? (column.short ?? column.label) : column.label}${arrow(state)}`;
  const direction = column.ascending ? "lower is better" : "higher is better";
  const header: Line = [
    { text: " ".repeat(lead) },
    cell(board.nameLabel, name, { color: "muted" }),
    ...(mode ? [cell("Mode", mode, { color: "muted" })] : []),
    {
      text: metric,
      color: "strong",
      bold: true,
    },
    { text: narrow ? "" : `   ${direction}`, color: "muted" },
  ];
  const block = rankingList(state, rows, width, height, divider, header, (row, chosen, rank) => {
    const value = row.metrics[column.key];
    const filled = value == null || !max ? 0 : meterCells(value / max, bar);
    return [
      gutter(chosen),
      ...(narrow
        ? []
        : [
            { text: `${rank} `.padStart(4), color: "muted" as const },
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

/** Seconds that read as whole seconds, minutes and hours. */
const DURATION_TICKS = [1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 18_000];
const tick = (format: MetricFormat) => (value: number) =>
  format === "money"
    ? `$${+value.toPrecision(3)}`
    : formatValue(value, format).replace(/\.0(?=\D|$)/, "");
function frontierPrice(price: number, width: number): string {
  for (let digits = 5; digits > 0; digits--) {
    const text = `$${+price.toPrecision(digits)}`;
    if (text.length <= width) return text;
  }
  return `$${price.toExponential(0)}`;
}

/** The list stays usable when points overlap or the terminal has no space for a plot. */
export function paretoView(
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
): Block {
  const rows = paretoRows(state.rows, state.filter);
  const narrow = width < NARROW;
  const distinct = rows[0]?.metrics.price !== rows.at(-1)?.metrics.price;
  const plot = !narrow && height >= 11 && distinct ? Math.min(14, Math.ceil(height * 0.4)) : 0;
  const mode = narrow ? 5 : width < 64 ? 9 : 11;
  const cost = narrow ? 8 : 13;
  const score = narrow ? 6 : width < 64 ? 8 : 15;
  const name = width - 3 - mode - cost - score;
  const muted = { color: "muted" } as const;
  const header: Line = [
    { text: " " },
    cell(plot ? "Model" : name < 15 ? "Pareto" : "Pareto frontier", name + 1, muted),
    cell("Mode", mode, muted),
    cell(narrow ? "$/task ↑" : "Cost/task ↑", cost, muted, true),
    cell(width < 64 ? "Intel" : "Intelligence", score, muted, true),
  ];
  const list = rankingList(state, rows, width, height - plot, divider, header, (row, chosen) => [
    gutter(chosen),
    cell(row.model ?? row.name, name, nameStyle(chosen, swatch(row))),
    { text: " " },
    cell(modeLabel(row.mode, narrow) || (row.mode === "default" ? "default" : "-"), mode),
    cell(frontierPrice(row.metrics.price, cost - 1), cost, nameStyle(chosen), true),
    cell(row.metrics.intelligence.toFixed(2), score, nameStyle(chosen), true),
  ]);
  if (!plot) return list;
  const inner = width - Number(divider);
  const chart = lineChart(
    rows.map((row) => ({
      label: row.name,
      color: swatch(row),
      points: [{ mode: row.mode ?? "", x: row.metrics.price, y: row.metrics.intelligence }],
    })),
    {
      frontier: true,
      selected: selectedIndex(state, rows),
      width: inner,
      height: plot,
      yTitle: "Pareto frontier · Intelligence",
      xTitle: "Cost/task (log)",
      formatX: tick("money"),
      formatY: tick("number"),
    },
  );
  const lines = divider
    ? chart.lines.map((line): Line => [...pad(line, inner), { text: "│", color: "rule" }])
    : chart.lines;
  return { lines: [...lines, ...list.lines], hits: [...chart.hits, ...shift(list.hits, 0, plot)] };
}

/** Small charts draw only the selected model, but the arrow keys still reach every model. */
export function chartSeries(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
): SeriesList {
  const capacity = chartCapacity(width, height);
  return seriesFor(board, state, capacity > 1 ? capacity : Number.POSITIVE_INFINITY);
}
export function scoreChart(
  board: Board,
  state: BoardState,
  list: SeriesList,
  width: number,
  height: number,
): Block {
  const y = board.columns[0];
  const x = board.columns.find((column) => column.key === axisFor(board, state));
  if (!x || !y) return { lines: [], hits: [] };
  if (!list.series.length)
    return {
      lines: [
        [],
        ...wrap(`No model here has ${x.label.toLowerCase()} data`, width - 4).map(
          (text): Line => [{ text: `  ${text}`, color: "muted" }],
        ),
      ],
      hits: [],
    };
  return lineChart(list.series, {
    width,
    height,
    selected: list.selected,
    xTitle: x.label,
    yTitle: y.label,
    formatX: tick(x.format),
    ticksX: x.format === "duration" ? DURATION_TICKS : undefined,
    formatY: tick(y.format),
  });
}
/** Range of the selected line: modes, score and the X metric. */
export function seriesSummary(board: Board, state: BoardState, list: SeriesList): string[] {
  const series = list.series[list.selected];
  const y = board.columns[0];
  const x = board.columns.find((column) => column.key === axisFor(board, state));
  const first = series?.points[0];
  const last = series?.points.at(-1);
  if (!series || !x || !y || !first || !last) return [];
  const range = (from: string, to: string) => (from === to ? from : `${from} → ${to}`);
  return [
    series.label,
    range(modeLabel(first.mode), modeLabel(last.mode)),
    range(formatValue(first.y, y.format), formatValue(last.y, y.format)),
    range(formatValue(first.x, x.format), formatValue(last.x, x.format)),
  ].filter(Boolean);
}
