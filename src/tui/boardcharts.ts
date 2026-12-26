// The scatter, stacked and range charts of a ranking board.
import {
  type Board,
  type Column,
  formatValue,
  type MetricFormat,
  metricOf,
  type Range,
  type Row,
  type Stack,
} from "../model.ts";
import { axisLine } from "./bars.ts";
import {
  clean,
  EMPTY_SQUARE,
  ellipsis,
  middleEllipsis,
  modeLabel,
  NARROW,
  SQUARE,
  widthOf,
} from "./layout.ts";
import { gutter, markCell, nameStyle, rankingList } from "./ranking.ts";
import { type Plot, type PlotLine, scatterView, tickPriority } from "./scatter.ts";
import { type BoardState, poolRows, rowsFor, selectedIndex } from "./state.ts";
import {
  type Block,
  cell,
  clip,
  type Hit,
  type Line,
  lineWidth,
  type Part,
  pad,
  shift,
  spread,
  swatch,
} from "./text.ts";
import type { Ink } from "./theme.ts";
import { axisTicks } from "./ticks.ts";
import { AMOUNTS, isLinear } from "./views.ts";

/**
 * Charts of a ranking board. Rows come from `rowsFor(state)`, and each mark is a `row` target,
 * whose index is the position in that list.
 * `status` is the text for the status line: the selected row and its values on the chart.
 */
export interface BoardChart extends Block {
  status?: string;
}

const DAY = 86_400_000;

/** A chart with nothing to draw says why, on one line. */
export function notice(text: string, width: number, height: number): BoardChart {
  const at = height >= 8 ? 1 : 0;
  const line: Line = [{ text: ` ${ellipsis(text, width - 2)}`, color: "muted" }];
  return {
    lines: Array.from({ length: height }, (_, y) => (y === at ? clip(line, width) : [])),
    hits: [],
  };
}

/** 1 when higher is better, -1 when lower is, 0 without a direction. */
const direction = ({ format, ascending }: Column): number =>
  format === "day" || ascending === undefined ? 0 : ascending ? -1 : 1;

// ---------------------------------------------------------------- scatter

/** So many of the best models keep their color and name, also away from the Pareto line. */
const TOP_MODELS = 6;

/** A row with a value on both axes, and its place in the list. */
interface Point {
  row: Row;
  index: number;
  x: number;
  y: number;
}
/** Several modes of one model share this key, as in the best-mode list. */
const modelKey = (row: Row) => (row.model ? `${row.provider} ${row.model}` : row.id);

/** The X axis: the chosen one, else the first of `axes`, else any other metric with values. */
function xColumn(board: Board, state: BoardState, rows: Row[]): Column | undefined {
  const paired = (column?: Column): column is Column =>
    column !== undefined &&
    column.key !== state.sort &&
    rows.some((row) => row.metrics[column.key] != null && row.metrics[state.sort] != null);
  const chosen = [state.xKey, ...(board.axes ?? [])].map((key) =>
    key === undefined ? undefined : metricOf(board, key),
  );
  const rest = [...board.columns, ...(board.extra ?? [])].filter((c) => c.format !== "interval");
  return chosen.find(paired) ?? rest.find(paired);
}

/** The value range of an axis, with room at both ends so that no point sits on a border. */
function domain(values: number[], log: boolean, format: Column["format"]): [number, number] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (log) {
    const factor = high > low ? (high / low) ** 0.04 : 2;
    return [low / factor, high * factor];
  }
  const room =
    high > low ? (high - low) * 0.05 : format === "day" ? 30 * DAY : Math.abs(low) / 2 || 1;
  return [low >= 0 ? Math.max(0, low - room) : low - room, high + room];
}

/** The points that no other point beats on both axes. Equal points share their place. */
function pareto(points: Point[], betterX: number, betterY: number): Set<Point> {
  const members = new Set<Point>();
  let top = Number.NEGATIVE_INFINITY;
  let at = Number.NaN;
  for (const point of points.toSorted((a, b) => (b.x - a.x) * betterX || (b.y - a.y) * betterY)) {
    const height = point.y * betterY;
    if (height > top) {
      top = height;
      at = point.x;
      members.add(point);
    } else if (height === top && point.x === at) members.add(point);
  }
  return members;
}

/** A note from its longest form to its shortest, and the sum of its counts. */
interface LeftOut {
  forms: string[];
  sum: string;
}
/**
 * What the chart leaves out: rows with missing values ("12 rows have no cost"), rows whose amount
 * a log axis cannot show ("8 rows have cost 0"), or both.
 */
function leftOut(rows: Row[], zeros: Point[], x: Column, y: Column): LeftOut | undefined {
  const lacking = rows.filter((row) => row.metrics[x.key] == null || row.metrics[y.key] == null);
  const total = lacking.length + zeros.length;
  if (!total) return;
  const missing = [y, x].filter((c) => lacking.some((row) => row.metrics[c.key] == null));
  const have = (count: number) => (count === 1 ? "1 row has" : `${count} rows have`);
  const zero = zeros.some((point) => point.x < 0) ? "0 or less" : "0";
  const short = (column: Column) => column.short ?? column.label;
  const form = (name: (column: Column) => string, brief: boolean) => {
    const no = `no ${missing.map(name).join(" or ")}`;
    const nought = `${name(x)} ${zero}`;
    if (!zeros.length) return `${brief ? lacking.length : have(lacking.length)} ${no}`;
    if (!lacking.length)
      return brief ? `${zeros.length} with ${nought}` : `${have(zeros.length)} ${nought}`;
    if (brief) return `${lacking.length} ${no}, ${zeros.length} at ${zero}`;
    const rest = zeros.length === 1 ? "has" : "have";
    return `${have(lacking.length)} ${no}, ${zeros.length} ${rest} ${nought}`;
  };
  return {
    forms: [form((column) => column.label, false), form(short, false), form(short, true)],
    sum: `${total} not shown`,
  };
}

/** As `leftOut`, with the count of points that have no name, which are gray. */
function withGray(left: LeftOut | undefined, gray: number): LeftOut | undefined {
  if (!gray) return left;
  const short = `${gray} gray`;
  const long = `${gray} gray ${gray === 1 ? "point has" : "points have"} no name`;
  if (!left) return { forms: [long], sum: short };
  return {
    forms: [...left.forms.map((form) => `${long}, ${form}`), `${short}, ${left.forms.at(-1)}`],
    sum: `${short}, ${left.sum}`,
  };
}

/**
 * The Y title and the note beside it, on the first line. Before the note loses a count, the
 * title gives up its direction, and then the end of its label.
 */
function topLine(
  titles: [whole: string, label: string],
  left: LeftOut | undefined,
  width: number,
): { title: string; note?: string } {
  const [whole, label] = titles;
  if (!left) return { title: whole };
  for (const title of titles) {
    const note = left.forms.find((text) => widthOf(text) <= width - widthOf(title) - 3);
    if (note) return { title, note };
  }
  return { title: ellipsis(label, width - widthOf(left.sum) - 3), note: left.sum };
}

interface PointName {
  name: string;
  suffix: string;
}
/**
 * A label for each chosen point: the model, else with its mode, else the whole name. A label
 * says more while another chosen point would read the same.
 */
function pointNames(points: Point[], narrow: boolean): Map<Point, PointName> {
  const forms = points.map(({ row }) => {
    const model = clean(row.model ?? row.name);
    const mode = modeLabel(row.mode, narrow);
    return [
      { name: model, suffix: "" },
      { name: model, suffix: mode && ` (${mode})` },
      { name: clean(row.name), suffix: "" },
    ];
  });
  const read = (form?: PointName) => `${form?.name}${form?.suffix}`;
  return new Map(
    points.map((point, i) => {
      const own = forms[i] as PointName[];
      const apart = own.find((form, level) =>
        forms.every((other, j) => i === j || read(other[level]) !== read(form)),
      );
      return [point, apart ?? (own.at(-1) as PointName)];
    }),
  );
}

/** The active metric against `state.xKey`. */
export function scatterChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
): BoardChart {
  const rows = rowsFor(state);
  if (!rows.length) return notice("No rows to chart", width, height);
  const y = metricOf(board, state.sort);
  if (!y) return notice("Sort by a metric to chart it", width, height);
  if (!rows.some((row) => row.metrics[y.key] != null))
    return notice(`No ${y.label} values to chart`, width, height);
  const listed = poolRows(state);
  const x = xColumn(board, state, listed);
  if (!x) return notice(`No other metric to plot against ${y.label}`, width, height);
  const points = rows.flatMap((row, index): Point[] => {
    const across = row.metrics[x.key];
    const up = row.metrics[y.key];
    return across == null || up == null ? [] : [{ row, index, x: across, y: up }];
  });
  if (!points.length) return notice(`No rows have both ${y.label} and ${x.label}`, width, height);

  const paired = listed.filter((row) => row.metrics[x.key] != null && row.metrics[y.key] != null);
  // A log axis has no zero. Amounts at or below it leave the axis, unless no shown row would
  // remain. Other values at or below zero keep the axis linear.
  const log =
    !isLinear(state, x) &&
    !["day", "elo", "percent"].includes(x.format) &&
    (AMOUNTS.includes(x.format)
      ? points.some((point) => point.x > 0)
      : paired.every((row) => (row.metrics[x.key] as number) > 0));
  const fits = (value: number) => !log || value > 0;
  const drawn = points.filter((point) => fits(point.x));
  // Scales come from all rows that the traits leave, so that a text filter does not move points.
  const scaled = paired.filter((row) => fits(row.metrics[x.key] as number));
  const across = scaled.map((row) => row.metrics[x.key] as number);
  const up = scaled.map((row) => row.metrics[y.key] as number);
  const [xLow, xHigh] = domain(across, log, x.format);
  const [yLow, yHigh] = domain(up, false, y.format);

  const selected = rows[selectedIndex(state, rows)] as Row;
  const marked = new Set(state.marked);
  const betterY = direction(y) || 1;
  const front =
    !state.noFrontier && direction(x) && direction(y)
      ? pareto(drawn, direction(x), direction(y))
      : new Set<Point>();
  const names = pointNames(
    drawn.filter((point) => point.row === selected || marked.has(point.row.id)),
    width < NARROW,
  );

  const groups = [...Map.groupBy(drawn, (point) => modelKey(point.row)).values()];
  const goodness = (point: Point) => point.y * betterY;
  const bestOf = (group: Point[]) => group.reduce((a, b) => (goodness(b) > goodness(a) ? b : a));
  const ranked = groups.toSorted((a, b) => goodness(bestOf(b)) - goodness(bestOf(a)));
  const place = new Map(ranked.map((group, i) => [group, i]));
  // Lines that cannot all be told apart are drawn for the chosen models only.
  const dense = groups.length > Math.max(12, height);
  const ends = [Math.min, Math.max].map((end) => end(...drawn.map((point) => point.x)));
  const lines = groups.map((group): PlotLine => {
    const items = group.toSorted((a, b) => (a.row.modeOrder ?? 0) - (b.row.modeOrder ?? 0));
    const chosen = items.flatMap((point) => {
      const name = names.get(point);
      return name ? [{ id: point.row.id, ...name }] : [];
    });
    const onFront = items.filter((point) => front.has(point));
    const anchor = bestOf(items);
    // The models that a reader looks for: chosen, on the Pareto line, best, and at both ends.
    const end = items.find((point) => ends.includes(point.x));
    const key =
      end !== undefined ||
      chosen.length > 0 ||
      onFront.length > 0 ||
      (place.get(group) ?? 0) < TOP_MODELS;
    return {
      family: modelKey(anchor.row),
      name: clean(anchor.row.model ?? anchor.row.name),
      color: swatch(anchor.row) ?? "text",
      deprecated: Boolean(anchor.row.deprecated),
      points: items.map((point) => ({
        id: point.row.id,
        effort: point.row.mode ?? "",
        x: point.x,
        y: point.y,
        xText: formatValue(point.x, x.format),
        yText: formatValue(point.y, y.format),
        opacity: key ? 1 : 0,
        onFrontier: front.has(point),
      })),
      best: items.indexOf(anchor),
      opacity: chosen.length || end || (key && !dense) ? 0.8 : 0,
      strong: false,
      labelOpacity: key ? 1 : 0,
      labels: chosen.length ? chosen : undefined,
      nameAt: end?.row.id,
    };
  });

  const notes = [direction(x) < 0 ? "lower is better" : "", log ? "log scale" : ""].filter(Boolean);
  const upTitle = direction(y) < 0 ? `${y.label} (lower is better)` : y.label;
  const zeros = points.filter((point) => !fits(point.x));
  const left = leftOut(rows, zeros, x, y);
  const groupSizes = new Map(lines.map((line) => [line.family, line.points.length]));
  const plot: Plot = {
    log,
    x: {
      title: notes.length ? `${x.label} (${notes.join(", ")})` : x.label,
      low: xLow,
      high: xHigh,
      ticks: axisTicks(xLow, xHigh, x.format, log, Math.max(2, Math.floor(width / 14))),
    },
    y: {
      title: upTitle,
      low: yLow,
      high: yHigh,
      ticks: axisTicks(yLow, yHigh, y.format, false, Math.max(2, Math.min(8, height / 3))),
    },
    lines,
    labels: !state.noLabels,
    frontier: [...front]
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((point) => ({ x: point.x, y: point.y })),
    cursor: drawn.some((point) => point.row === selected) ? selected.id : undefined,
    marked,
    shapes: !state.noLabels,
    names: "beside",
    quiet: true,
    top: (unnamed) => {
      const gray = [...unnamed].reduce((sum, family) => sum + (groupSizes.get(family) ?? 0), 0);
      return topLine([upTitle, y.label], withGray(left, gray), width);
    },
  };
  const view = scatterView(plot, width, height);
  const places = new Map(drawn.map((point) => [point.row.id, point.index]));
  const hits = view.hits.flatMap((hit): Hit[] => {
    const index = hit.action.type === "point" ? places.get(hit.action.id) : undefined;
    return index === undefined ? [] : [{ ...hit, action: { type: "row", index } }];
  });
  const values = [y, x].map((column) => {
    const value = selected.metrics[column.key];
    return value == null
      ? `no ${column.label}`
      : `${column.label} ${formatValue(value, column.format)}`;
  });
  const out = points.some((point) => point.row === selected && !fits(point.x));
  const best = [...front].some((point) => point.row === selected) ? ["on the Pareto line"] : [];
  return {
    lines: view.lines,
    hits,
    status: [clean(selected.name), ...values, ...(out ? ["not on the log axis"] : best)].join(
      " · ",
    ),
  };
}

// ---------------------------------------------------------------- lists

/** Fewest cells of a bar or box before names give way, and fewest cells of a name. */
const PLOT_MIN = 12;
const NAME_MIN = 8;

interface ListLayout {
  narrow: boolean;
  /** A narrow list has a column for marks only when there are some. */
  marks: boolean;
  lead: number;
  name: number;
  mode: number;
  plot: number;
  value: number;
  cut: (name: string) => string;
}

/**
 * Cuts a name at its end, as the table and the bars do. A name whose end cut reads like the
 * end cut of another name is cut in the middle, which keeps its end.
 */
function nameCut(rows: Row[], width: number): (name: string) => string {
  const long = new Set(
    rows.map((row) => clean(row.model ?? row.name)).filter((name) => widthOf(name) > width),
  );
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const name of long) {
    const end = ellipsis(name, width);
    (seen.has(end) ? shared : seen).add(end);
  }
  return (name) => {
    const end = ellipsis(name, width);
    return shared.has(end) ? middleEllipsis(name, width) : end;
  };
}

/** The columns of `barChart`, with a floor for the plot. `values` size the column at the right. */
function listLayout(state: BoardState, rows: Row[], width: number, values: string[]): ListLayout {
  const narrow = width - 1 < NARROW;
  const longest = (texts: string[]) => Math.max(0, ...texts.map(widthOf));
  const modes = longest(rows.map((row) => modeLabel(row.mode, narrow)));
  const value = longest(values) + 1;
  // The rank gives its cells to the plot on narrow screens.
  const marks = Boolean(state.marked?.length);
  const lead = narrow ? (marks ? 2 : 1) : 7;
  // A mode column that leaves no cells for a name and a plot gives way.
  const spare = width - 1 - lead - value - NAME_MIN - 4;
  const mode = modes && spare >= 5 ? Math.min(spare, Math.max(modes, 4) + 1) : 0;
  const room = width - 1 - lead - mode - value;
  const wanted = Math.min(
    longest(rows.map((row) => row.model ?? row.name)) + 2,
    Math.max(narrow ? 17 : 22, Math.floor(room * 0.4)),
  );
  const name = Math.max(Math.min(NAME_MIN, wanted), Math.min(wanted, room - PLOT_MIN));
  const cut = nameCut(rows, name - 1);
  return { narrow, marks, lead, name, mode, value, plot: Math.max(1, room - name), cut };
}

/** Gutter, rank, provider mark, name and mode of a row, as `barChart` shows them. */
function rowStart(
  state: BoardState,
  row: Row,
  chosen: boolean,
  rank: number,
  { narrow, marks, name, mode, cut }: ListLayout,
): Line {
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
    cell(cut(clean(row.model ?? row.name)), name - 1, nameStyle(chosen)),
    { text: " " },
    ...(mode ? [cell(modeLabel(row.mode, narrow), mode)] : []),
  ];
}

/** The header cells left of the plot. */
function headStart(label: string, { lead, name, mode }: ListLayout): Line {
  return [
    { text: " ".repeat(lead) },
    cell(label, name - 1, { color: "muted" }),
    { text: " " },
    ...(mode ? [cell("Mode", mode, { color: "muted" })] : []),
  ];
}

/** The header of the value column, with the direction when it gives the order. */
const valueHeader = (label: string, key: string | undefined, state: BoardState): string =>
  key === state.sort ? `${label} ${state.ascending ? "↑" : "↓"}` : label;

/** A sort target on the header of the value column. */
function sortHit(
  board: Board,
  column: Column | undefined,
  layout: ListLayout,
  width: number,
): Hit[] {
  if (!column || !board.columns.includes(column)) return [];
  const x = layout.lead + layout.name + layout.mode + layout.plot + 1;
  const size = Math.min(layout.value - 1, width - 1 - x);
  return size > 0 ? [{ x, y: 0, width: size, action: { type: "sort", key: column.key } }] : [];
}

/** "by Score ↓" when the rows are not in the order of a value that the chart draws. */
function sortNote(board: Board, state: BoardState, drawn: readonly string[]): string {
  const column = drawn.includes(state.sort) ? undefined : metricOf(board, state.sort);
  if (!column) return "";
  return `by ${column.short ?? column.label} ${state.ascending ? "↑" : "↓"}`;
}

/** Lines above a list, which move its targets down. */
function below(above: Line[], block: Block, width: number): Block {
  return {
    lines: [...above.map((line) => clip(line, width)), ...block.lines],
    hits: shift(block.hits, 0, above.length),
  };
}

/** Join neighbors of one style, so that a plot is a few runs and not one part for each cell. */
function joined(cells: Part[]): Line {
  const line: Line = [];
  for (const part of cells) {
    const last = line.at(-1);
    if (last && last.color === part.color && !last.bold === !part.bold) last.text += part.text;
    else line.push({ ...part });
  }
  return line;
}

// ---------------------------------------------------------------- stacks

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** The fill of a part. Fills repeat, so a letter starts each part and shows where it begins. */
const FILLS = ["█", "▓", "▒", "░"];

interface Segment {
  key: string;
  label: string;
  letter: string;
  fill: string;
}
/** The amounts of one row. `total` is what the right column shows. */
interface Amounts {
  values: (number | null)[];
  /** Cells of the bar stand for this: the positive parts. */
  drawn: number;
  total: number | null;
}

function amounts(row: Row, stack: Stack): Amounts {
  const values = stack.parts.map((part) => row.metrics[part.key] ?? null);
  const known = values.filter((value) => value !== null);
  const drawn = known.reduce((sum, value) => sum + Math.max(0, value), 0);
  const sum = known.reduce((all, value) => all + value, 0);
  // A sum of some parts is not the total that the stack names.
  const usable = stack.total ? known.length === values.length : known.length > 0;
  const given = stack.total ? (row.metrics[stack.total] ?? null) : null;
  return { values, drawn, total: given ?? (usable ? sum : null) };
}

/**
 * Cells of each part, by largest remainder: they add up to the bar, and a larger part never gets
 * fewer than a smaller one, also on a bar of one cell.
 */
function cellsOfParts(values: (number | null)[], max: number, width: number): number[] {
  const sizes = values.map((value) => Math.max(0, value ?? 0));
  const sum = sizes.reduce((all, size) => all + size, 0);
  // An amount above zero takes one cell at least.
  const cells = sum > 0 ? Math.max(1, Math.min(width, Math.round((sum / max) * width))) : 0;
  const shares = sizes.map((size) => {
    const quota = cells ? (size / sum) * cells : 0;
    return { cells: Math.floor(quota), rest: quota % 1 };
  });
  let left = cells - shares.reduce((all, share) => all + share.cells, 0);
  for (const share of shares.toSorted((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    share.cells += 1;
    left -= 1;
  }
  return shares.map((share) => share.cells);
}

/**
 * The bar of one row, which is as long as its total: the parts are shares of it. The chosen row
 * also names the shares where a part has room.
 */
function stackedBar(
  { values, drawn, total }: Amounts,
  segments: Segment[],
  { width, ink, chosen }: { width: number; ink: Ink; chosen: boolean },
): Line {
  if (values.every((value) => value === null)) return pad([{ text: "-", color: "muted" }], width);
  const max = Math.max(drawn, total ?? 0);
  const line: Line = [];
  let end = 0;
  for (const [part, size] of cellsOfParts(values, max, width).entries()) {
    if (!size) continue;
    const { letter, fill } = segments[part] as Segment;
    const share = `${letter} ${Math.round(((values[part] ?? 0) / max) * 100)}% `;
    const text = chosen && widthOf(share) <= size ? share : letter;
    line.push(
      { text, color: "onTab", bg: ink, bold: true },
      { text: fill.repeat(size - widthOf(text)), color: ink },
    );
    end += size;
  }
  line.push({ text: EMPTY_SQUARE.repeat(width - end), color: "rule" });
  return line;
}

/**
 * "A █ Input" for each part, on `most` lines at most. Long names are cut while no two parts
 * read alike. A legend that cannot name every part apart is left out.
 */
function legend(segments: Segment[], width: number, most: number): Line[] {
  const longest = Math.max(1, ...segments.map((item) => widthOf(item.label)));
  const wrapped = (limit: number, glyph: boolean) => {
    const lines: Line[] = [[{ text: " " }]];
    for (const { letter, fill, label } of segments) {
      const item: Line = [
        { text: letter, color: "strong", bold: true },
        ...(glyph ? [{ text: ` ${fill}`, color: "text" as const }] : []),
        { text: ` ${ellipsis(label, limit)}`, color: "muted" },
      ];
      const line = lines.at(-1) as Line;
      if (line.length > 1 && lineWidth(line) + 2 + lineWidth(item) > width)
        lines.push([{ text: " " }]);
      const open = lines.at(-1) as Line;
      if (open.length > 1) open.push({ text: "  " });
      open.push(...item);
    }
    return lines;
  };
  const fits = (lines: Line[]) =>
    lines.length <= most && lines.every((line) => lineWidth(line) <= width);
  const apart = (limit: number) =>
    new Set(segments.map((item) => ellipsis(item.label, limit))).size === segments.length;
  const whole = wrapped(longest, true);
  if (fits(whole)) return whole;
  for (let limit = longest; limit > 0 && apart(limit); limit--) {
    const lines = wrapped(limit, false);
    if (fits(lines)) return lines;
  }
  return [];
}

/** One bar for each row, divided into the parts of the open stack. */
export function stackChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
): BoardChart {
  const open = board.stacks?.find((item) => item.key === state.stack) ?? board.stacks?.[0];
  if (!open) return notice("This board has no stacked chart", width, height);
  // A part that no row has would only take room in the legend.
  const used = open.parts.filter(({ key }) => poolRows(state).some((row) => row.metrics[key]));
  const stack = used.length ? { ...open, parts: used } : open;
  const rows = rowsFor(state);
  if (!rows.length) return notice("No rows to chart", width, height);
  const segments = stack.parts.map(
    (part, i): Segment => ({
      ...part,
      letter: LETTERS[i] ?? "•",
      fill: FILLS[i % FILLS.length] as string,
    }),
  );
  const total = stack.total ? metricOf(board, stack.total) : undefined;
  const format = total?.format ?? metricOf(board, stack.parts[0]?.key ?? "")?.format ?? "number";
  const some = poolRows(state).some((row) => {
    const { total, values } = amounts(row, stack);
    return total !== null || values.some((value) => value !== null);
  });
  if (!some) return notice(`No ${stack.label} values to chart`, width, height);
  const shown = (row: Row) => formatValue(amounts(row, stack).total, format);
  const heading = valueHeader("Total", stack.total, state);
  const layout = listLayout(state, rows, width, [heading, ...rows.map(shown)]);

  const title =
    [`${stack.label}, share of the total`, `${stack.label}, share`].find(
      (text) => widthOf(text) <= layout.plot,
    ) ?? ellipsis(stack.label, layout.plot);
  const by = sortNote(board, state, [stack.total ?? ""]);
  const note = by && widthOf(title) + 2 + widthOf(by) <= layout.plot ? `  ${by}` : "";
  const header: Line = [
    ...headStart(board.nameLabel, layout),
    ...pad(
      [
        { text: title, color: "strong", bold: true },
        { text: note, color: "muted" },
      ],
      layout.plot,
    ),
    cell(heading, layout.value, { color: "muted" }, true),
  ];
  // The legend takes a third of a short chart at most.
  const above = legend(segments, width, Math.max(1, Math.min(3, Math.floor(height / 3))));
  const block = rankingList(
    state,
    width,
    height - above.length,
    false,
    header,
    (row, chosen, rank) => {
      const found = amounts(row, stack);
      const ink = swatch(row) ?? "text";
      return [
        ...rowStart(state, row, chosen, rank, layout),
        ...stackedBar(found, segments, { width: layout.plot, ink, chosen }),
        cell(
          formatValue(found.total, format),
          layout.value,
          { color: found.total === null ? "muted" : "strong", bold: found.total !== null },
          true,
        ),
      ];
    },
  );
  block.hits.push(...sortHit(board, total, layout, width));

  const selected = rows[selectedIndex(state, rows)] as Row;
  const own = amounts(selected, stack);
  const facts = segments.flatMap((segment, i) => {
    const value = own.values[i];
    return value == null ? [] : [`${segment.label} ${formatValue(value, format)}`];
  });
  const status =
    own.total === null && !facts.length
      ? `no ${stack.label} values`
      : [`${stack.label} ${formatValue(own.total, format)}`, ...facts].join(" · ");
  return {
    ...below(above, block, width),
    status: `${clean(selected.name)} · ${status}`,
  };
}

// ---------------------------------------------------------------- ranges

/** Percentiles span a factor of this before the axis turns logarithmic. */
const LOG_SPAN = 30;

/** A line between the ends, a thick one between the quartiles and a dot at the median. */
function boxPlot(
  [low = null, q1 = null, median = null, q3 = null, high = null]: (number | null)[],
  cellOf: (value: number) => number,
  width: number,
  ink: Ink,
): Line {
  const cells: Part[] = Array.from({ length: width }, () => ({ text: " " }));
  const fill = (from: number, to: number, part: Part) => {
    for (let x = Math.min(from, to); x <= Math.max(from, to); x++) cells[x] = part;
  };
  const left = low ?? q1 ?? median;
  const right = high ?? q3 ?? median;
  if (left !== null && right !== null) fill(cellOf(left), cellOf(right), { text: "─", color: ink });
  if (q1 !== null && q3 !== null) fill(cellOf(q1), cellOf(q3), { text: "━", color: ink });
  if (median !== null) cells[cellOf(median)] = { text: "●", color: "strong", bold: true };
  return joined(cells);
}

/** The values of a range in words, for the status line. */
function rangeFacts(values: (number | null)[], { label }: Range, format: MetricFormat): string {
  const [low, q1, median, q3, high] = values.map((value) =>
    value === null ? null : formatValue(value, format),
  );
  const facts = [
    median && `median ${median}`,
    q1 && q3 && `quartiles ${q1}–${q3}`,
    low && `low ${low}`,
    high && `high ${high}`,
  ].filter(Boolean);
  return facts.length ? `${label}: ${facts.join(" · ")}` : `no ${label} values`;
}

/** One line for each row, from the percentiles of the open range. */
export function rangeChart(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
): BoardChart {
  const range = board.ranges?.find((item) => item.key === state.range) ?? board.ranges?.[0];
  if (!range) return notice("This board has no range chart", width, height);
  const rows = rowsFor(state);
  if (!rows.length) return notice("No rows to chart", width, height);
  const median = metricOf(board, range.keys[2]);
  const format = median?.format ?? "number";
  const valuesOf = (row: Row) => range.keys.map((key) => row.metrics[key] ?? null);
  const known = poolRows(state)
    .flatMap(valuesOf)
    .filter((value) => value !== null);
  if (!known.length) return notice(`No ${range.label} values to chart`, width, height);
  const lowest = known.reduce((a, b) => Math.min(a, b));
  const highest = known.reduce((a, b) => Math.max(a, b));
  const log = lowest > 0 && highest / lowest > LOG_SPAN;
  // A linear axis starts at zero when the lowest value is not far from it.
  const from = !log && lowest >= 0 && lowest <= highest / 5 ? 0 : lowest;
  const text = (row: Row) => formatValue(row.metrics[range.keys[2]], format);
  const heading = valueHeader("Median", range.keys[2], state);
  const layout = listLayout(state, rows, width, [heading, ...rows.map(text)]);
  const scale = (value: number) => (log ? Math.log10(value) : value);
  const span = scale(highest) - scale(from);
  const cellOf = (value: number) => {
    const ratio = span > 0 ? (scale(value) - scale(from)) / span : 0.5;
    return Math.round(Math.max(0, Math.min(1, ratio)) * (layout.plot - 1));
  };

  const titled = height >= 6;
  const start = layout.lead + layout.name + layout.mode;
  const ticks = axisTicks(from, highest, format, log, Math.max(2, Math.floor(layout.plot / 8)));
  const tags = ticks.map((tick, i) => ({
    text: tick.label,
    x: start + cellOf(tick.value) - Math.floor(widthOf(tick.label) / 2),
    priority: tickPriority(tick, i, log),
  }));
  const axis = axisLine(
    headStart(titled ? board.nameLabel : range.label, layout),
    tags,
    start,
    start + layout.plot,
  );
  const header: Line = [
    ...pad(axis, start + layout.plot),
    cell(heading, layout.value, { color: "muted" }, true),
  ];
  const above: Line[] = [];
  if (titled) {
    const note = sortNote(board, state, range.keys);
    const title: Line = [
      { text: ` ${range.label}`, color: "strong", bold: true },
      { text: note ? ` · ${note}` : "", color: "muted" },
    ];
    const key = "─ low to high  ━ middle half  ● median ";
    above.push(
      lineWidth(title) + widthOf(key) + 2 <= width
        ? spread(title, [{ text: key, color: "muted" }], width)
        : title,
    );
  }
  const block = rankingList(
    state,
    width,
    height - above.length,
    false,
    header,
    (row, chosen, rank) => {
      const values = valuesOf(row);
      const missing = values[2] === null;
      return [
        ...rowStart(state, row, chosen, rank, layout),
        ...boxPlot(values, cellOf, layout.plot, swatch(row) ?? "text"),
        cell(
          text(row),
          layout.value,
          { color: missing ? "muted" : "strong", bold: !missing },
          true,
        ),
      ];
    },
  );
  block.hits.push(...sortHit(board, median, layout, width));
  const selected = rows[selectedIndex(state, rows)] as Row;
  return {
    ...below(above, block, width),
    status: `${clean(selected.name)} · ${rangeFacts(valuesOf(selected), range, format)}`,
  };
}
