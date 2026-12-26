// The chart of a metric over the last days, with one line for each row.
import { type Board, formatValue, metricOf, type Row } from "../model.ts";
import { type BoardChart, notice } from "./boardcharts.ts";
import { clean, modeLabel, NARROW, widthOf } from "./layout.ts";
import { LABEL_SHARE, type PlotLine, scatterView } from "./scatter.ts";
import { type BoardState, rowsFor, selectedIndex } from "./state.ts";
import { type Hit, swatch } from "./text.ts";
import { axisTicks } from "./ticks.ts";
import { openDay, samplesOf } from "./views.ts";

/** Lines without marks: the first rows of the list, which the selected row joins. */
const LEADING = 8;
const DAY = 86_400_000;

/** The rows to draw: the marked ones, else the first of the list, and the selected one. */
function drawnRows(state: BoardState, rows: Row[], selected: Row): Row[] {
  const known = rows.filter((row) => samplesOf(state, row.id).length);
  const marked = known.filter((row) => state.marked?.includes(row.id));
  const shown = new Set(marked.length ? marked : known.slice(0, LEADING));
  return known.filter((row) => shown.has(row) || row === selected);
}

/**
 * The model and its mode, or the whole name where two rows would read the same. The newest value
 * comes first when every name still fits beside the plot.
 */
function lineNames(rows: Row[], values: string[], width: number): Map<Row, string> {
  const short = rows.map((row) => {
    const mode = modeLabel(row.mode, width < NARROW);
    return `${clean(row.model ?? row.name)}${mode && ` ${mode}`}`;
  });
  const names = short.map((name, i) =>
    short.indexOf(name) === short.lastIndexOf(name) ? name : clean(rows[i]?.name ?? ""),
  );
  const valued = names.map((name, i) => `${values[i]} ${name}`);
  // The column also has a mark before each name.
  const fits = valued.every((name) => widthOf(name) + 2 <= Math.floor(width * LABEL_SHARE));
  return new Map(rows.map((row, i) => [row, (fits ? valued : names)[i] ?? ""]));
}

/**
 * `Board.history` by day. The scale fits the drawn lines, because the lines that are not drawn
 * would leave no room for them.
 */
export function historyChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
): BoardChart {
  const column = metricOf(board, board.history?.metric ?? "");
  if (!column) return notice("No history on this board", width, height);
  if (!state.history)
    return notice(
      state.historyError
        ? `No history: ${clean(state.historyError)}. r tries again`
        : "Loading history…",
      width,
      height,
    );
  const label = column.detail ?? column.label;
  const rows = rowsFor(state);
  const selected = rows[selectedIndex(state, rows)];
  if (!selected) return notice("No rows to chart", width, height);
  const drawn = drawnRows(state, rows, selected);
  if (!drawn.length) return notice(`No ${label} history for these rows`, width, height);

  const value = (number: number) => formatValue(number, column.format);
  const own = samplesOf(state, selected.id);
  const open = own[openDay(state, own)];
  const all = drawn.flatMap((row) => samplesOf(state, row.id));
  const values = all.map((sample) => sample.value);
  const times = all.map((sample) => sample.time);
  const [bottom, top] = [Math.min(...values), Math.max(...values)];
  const room = (top - bottom) * 0.05 || Math.abs(top) / 10 || 1;
  const [low, high] = [bottom >= 0 ? Math.max(0, bottom - room) : bottom - room, top + room];
  const [first, last] = [Math.min(...times), Math.max(...times)];
  // One day alone stands in the middle.
  const [from, to] = first < last ? [first, last] : [first - DAY, last + DAY];

  const names = lineNames(
    drawn,
    drawn.map((row) => value(samplesOf(state, row.id).at(-1)?.value ?? 0)),
    width,
  );
  const lines = drawn.map((row): PlotLine => {
    const samples = samplesOf(state, row.id);
    const chosen = row === selected;
    // The ID of the row belongs to one point: the open day, or the newest one.
    const at = chosen ? openDay(state, samples) : samples.length - 1;
    return {
      family: row.id,
      name: names.get(row) ?? "",
      color: swatch(row) ?? "text",
      deprecated: Boolean(row.deprecated),
      points: samples.map((sample, i) => ({
        id: i === at ? row.id : `${row.id}@${sample.time}`,
        effort: "",
        x: sample.time,
        y: sample.value,
        xText: formatValue(sample.time, "day"),
        yText: value(sample.value),
        opacity: 1,
        onFrontier: false,
      })),
      best: samples.length - 1,
      opacity: 0.8,
      strong: chosen,
      labelOpacity: 1,
    };
  });
  lines.sort((a, b) => (b.points[b.best]?.y ?? 0) - (a.points[a.best]?.y ?? 0));

  const count = rows.length > drawn.length ? `${drawn.length} of ${rows.length} rows` : "";
  const view = scatterView(
    {
      log: false,
      x: {
        title: "Day (UTC)",
        low: from,
        high: to,
        ticks: axisTicks(from, to, "day", false, Math.max(2, Math.floor(width / 16))),
      },
      y: {
        title: column.ascending ? `${label} (lower is better)` : label,
        low,
        high,
        ticks: axisTicks(low, high, column.format, false, Math.max(2, Math.min(8, height / 3))),
      },
      lines,
      labels: true,
      frontier: [],
      cursor: open && selected.id,
      marked: new Set(state.marked),
      bare: true,
      quiet: true,
      note: [count, state.history.note].filter(Boolean).join(", ") || undefined,
    },
    width,
    height,
  );
  const places = new Map(rows.map((row, index) => [row.id, index]));
  const hits = view.hits.flatMap((hit): Hit[] => {
    const { action } = hit;
    const id =
      action.type === "family"
        ? action.family
        : action.type === "point"
          ? action.id.split("@")[0]
          : undefined;
    const index = id === undefined ? undefined : places.get(id);
    return index === undefined ? [] : [{ ...hit, action: { type: "row", index } }];
  });
  return {
    lines: view.lines,
    hits,
    status: open
      ? [clean(selected.name), `${label} ${value(open.value)}`, formatValue(open.time, "day")].join(
          " · ",
        )
      : `${clean(selected.name)} · no ${label} history`,
  };
}
