import { clean, ellipsis, fit, widthOf } from "./layout.ts";
import type { Block, Hit, Line, Part } from "./text.ts";
import type { Ink } from "./theme.ts";

export interface ChartPoint {
  mode: string;
  x: number;
  y: number;
}
/** Points are in effort order and never empty. */
export interface ChartSeries {
  label: string;
  color?: Ink;
  points: ChartPoint[];
}
export interface LineChartOptions {
  width: number;
  height: number;
  /** Connect all rows in cost order. Each row supplies one selectable point. */
  frontier?: boolean;
  /** Index of the highlighted series. */
  selected: number;
  xTitle: string;
  yTitle: string;
  formatX: (value: number) => string;
  /** Round X values for a unit without decimal steps. The default is 1, 2 and 5 of each decade. */
  ticksX?: number[];
  formatY: (value: number) => string;
}

/** Below this size the label column would leave too little room for the lines. */
const LABEL_MIN_WIDTH = 56;
const LABEL_MIN_HEIGHT = 10;
const LABEL_SHARE = 0.28;
/** Free cells between the most expensive point and the labels. */
const LEADER_CELLS = 3;
const MIN_TICK_WIDTH = 4;
/** Space beside the outer points, in powers of ten. */
const X_PADDING = 0.06;

/** A cell shows only its highest layer. */
const LAYER = { grid: 1, leader: 2, line: 3, selectedLine: 4, point: 5, selectedPoint: 6 };
const MARKS = "▲■◆○△□◇+×*o^xsvwU#@%&?";
/** Braille dot bits by column and row inside a cell. */
const DOT_BITS = [
  [1, 2, 4, 64],
  [8, 16, 32, 128],
];

interface Range {
  low: number;
  high: number;
}
interface Entry {
  index: number;
  series: ChartSeries;
  best: ChartPoint;
  ink: Ink;
  selected: boolean;
  mark?: string;
}
interface Tick {
  value: number;
  label: string;
}
interface Cell {
  layer: number;
  dots: number;
  glyph: string;
  ink?: Ink;
  bold?: boolean;
}
/** Data to braille dot coordinates. A cell is two dots wide and four dots high. */
interface Scale {
  x: (value: number) => number;
  y: (value: number) => number;
}
interface Label {
  entry: Entry;
  row: number;
}

const hasLabels = (width: number, height: number) =>
  width >= LABEL_MIN_WIDTH && height >= LABEL_MIN_HEIGHT;
const plotRows = (height: number) => Math.max(1, height - 2);
const column = (dotX: number) => Math.floor(Math.round(dotX) / 2);
const row = (dotY: number) => Math.floor(Math.round(dotY) / 4);

/**
 * How many labeled series fit a chart of this size. The caller limits the list with it.
 * 1 means that only the selected series is drawn.
 */
export function chartCapacity(width: number, height: number): number {
  return hasLabels(width, height) ? plotRows(height) : 1;
}

/** Keep the complete frontier or the highest scoring series and the selection. */
function visibleEntries(series: ChartSeries[], options: LineChartOptions): Entry[] {
  const selected = Math.max(0, Math.min(series.length - 1, options.selected));
  const entries = series.map((item, index) => ({
    index,
    series: item,
    best: item.points.reduce((best, point) => (point.y > best.y ? point : best)),
    ink: item.color ?? "text",
    selected: index === selected,
  }));
  if (options.frontier) return entries;
  entries.sort((a, b) => b.best.y - a.best.y);
  let room = chartCapacity(options.width, options.height) - 1;
  const visible: Entry[] = entries.filter((entry) => entry.selected || room-- > 0);
  // Reuse the label margin for a point shape when models share a provider color.
  const counts = new Map<string, number>();
  for (const entry of visible) {
    if (!entry.series.color) continue;
    const key = inkKey(entry.ink);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let next = 0;
  for (const entry of visible) {
    if (entry.series.color && (counts.get(inkKey(entry.ink)) ?? 0) > 1)
      entry.mark = entry.selected ? "●" : MARKS[next++ % MARKS.length];
  }
  return visible;
}

function scoreRange(values: number[], rows: number): Range {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const flat = high - low <= Math.abs(high) * 1e-9;
  const padding = flat ? Math.abs(high) * 0.1 || 1 : (high - low) / (rows * 1.6);
  return { low: low - padding, high: high + padding };
}
/** Do not put negative values on the axis of a score that has none. */
const tickRange = ({ low, high }: Range, values: number[]): Range => ({
  low: Math.min(...values) < 0 ? low : Math.max(0, low),
  high,
});
function multiples(step: number, { low, high }: Range): number[] {
  const values: number[] = [];
  for (let i = Math.ceil(low / step); i * step <= high; i += 1)
    values.push(Number((i * step).toPrecision(12)));
  return values;
}
/** Use the smallest round step whose labels fit and stay distinct after formatting. */
function scoreTicks(range: Range, rows: number, format: (value: number) => string): Tick[] {
  const limit = Math.max(2, rows / 3);
  const exponent = Math.floor(Math.log10((range.high - range.low) / limit));
  const choices = [0, 1, 2]
    .flatMap((offset) => [1, 2, 5].map((digit) => Number(`${digit}e${exponent + offset}`)))
    .map((step) => multiples(step, range).map((value) => ({ value, label: clean(format(value)) })))
    .filter((ticks) => ticks.length > 0 && ticks.length <= limit);
  const distinct = (ticks: Tick[]) => new Set(ticks.map((tick) => tick.label)).size;
  return choices.find((ticks) => distinct(ticks) === ticks.length) ?? choices[0]?.slice(0, 1) ?? [];
}

/** Values 1, 2 and 5 of every decade inside the range. */
function decadeValues({ low, high }: Range): number[] {
  const values: number[] = [];
  for (let decade = Math.floor(Math.log10(low)); decade <= Math.log10(high); decade += 1)
    for (const digit of [1, 2, 5]) values.push(Number(`${digit}e${decade}`));
  return values.filter((value) => value >= low && value <= high);
}
/** A range with less than two tick values grows to the next ones, so the axis is readable. */
function costRange(values: number[]): Range {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (decadeValues({ low, high }).length > 1) return { low, high };
  return {
    low: decadeValues({ low: low / 10, high: low }).findLast((value) => value < low) ?? low,
    high: decadeValues({ low: high, high: high * 10 }).find((value) => value > high) ?? high,
  };
}
function logRange({ low, high }: Range, columns: number, leaders: boolean): Range {
  const from = Math.log10(low);
  const to = Math.log10(high);
  const right = leaders ? ((to - from) * LEADER_CELLS) / columns : 0;
  return { low: from - X_PADDING, high: to + Math.max(X_PADDING, right) };
}

function paint(cell: Cell, layer: number, ink: Ink): boolean {
  if (layer < cell.layer) return false;
  if (layer > cell.layer) Object.assign(cell, { layer, ink, dots: 0, glyph: "", bold: false });
  return true;
}
function drawDot(grid: Cell[][], x: number, y: number, layer: number, ink: Ink) {
  const cell = grid[row(y)]?.[column(x)];
  const bit = DOT_BITS[Math.round(x) % 2]?.[Math.round(y) % 4];
  if (cell && bit && paint(cell, layer, ink)) cell.dots |= bit;
}
function drawSegment(
  grid: Cell[][],
  from: [number, number],
  to: [number, number],
  layer: number,
  ink: Ink,
) {
  const [x, y] = from;
  const dx = to[0] - x;
  const dy = to[1] - y;
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), 1));
  for (let i = 0; i <= steps; i += 1)
    drawDot(grid, x + (dx * i) / steps, y + (dy * i) / steps, layer, ink);
}
function drawGridline(cells: Cell[]) {
  for (const [x, cell] of cells.entries())
    if (x % 2 === 0) Object.assign(cell, { layer: LAYER.grid, glyph: "·", ink: "rule" });
}
function drawLeader(grid: Cell[][], { entry, row: labelRow }: Label, scale: Scale) {
  const end = (grid[0]?.length ?? 0) * 2 - 1;
  const start = Math.min(end, scale.x(entry.best.x) + 3);
  const middle = labelRow * 4 + 1.5;
  drawSegment(grid, [start, scale.y(entry.best.y)], [end, middle], LAYER.leader, "rule");
}
function drawSeries(grid: Cell[][], { series, ink, selected, mark }: Entry, scale: Scale) {
  const lineLayer = selected ? LAYER.selectedLine : LAYER.line;
  const pointLayer = selected ? LAYER.selectedPoint : LAYER.point;
  const dots = series.points.map((point): [number, number] => [scale.x(point.x), scale.y(point.y)]);
  for (const [i, dot] of dots.entries()) {
    const previous = dots[i - 1];
    if (previous) drawSegment(grid, previous, dot, lineLayer, ink);
  }
  for (const [x, y] of dots) {
    const cell = grid[row(y)]?.[column(x)];
    if (cell && paint(cell, pointLayer, ink))
      Object.assign(cell, { glyph: selected ? "●" : (mark ?? "•"), ink, bold: selected });
  }
}

/**
 * Give each label its own row with the least total squared distance from its point.
 * Labels that compete for rows form a block, which is centered on its points.
 */
function placeLabels(entries: Entry[], scale: Scale, rows: number): Label[] {
  const blocks: { sum: number; size: number }[] = [];
  for (const [i, entry] of entries.entries()) {
    let block = { sum: row(scale.y(entry.best.y)) - i, size: 1 };
    let above = blocks.at(-1);
    while (above && above.sum / above.size > block.sum / block.size) {
      block = { sum: above.sum + block.sum, size: above.size + block.size };
      blocks.pop();
      above = blocks.at(-1);
    }
    blocks.push(block);
  }
  const starts = blocks.flatMap(({ sum, size }) =>
    Array.from({ length: size }, () => Math.round(sum / size)),
  );
  const last = rows - entries.length;
  return entries.map((entry, i) => ({
    entry,
    row: Math.max(0, Math.min(last, starts[i] ?? 0)) + i,
  }));
}
function labelPart({ series, ink, selected, mark }: Entry, width: number): Part {
  const text = ellipsis(series.label, width - 2);
  return selected
    ? { text: fit(`${mark ?? ""}▌${text}`, width), color: ink, bold: true, bg: "selected" }
    : { text: `${mark ?? ""} ${text}`, color: ink };
}

const inkKey = (ink?: Ink) => (typeof ink === "object" ? `${ink.dark}/${ink.light}` : (ink ?? ""));
/** Join cells of one style. A blank cell shows no style, so it joins any run. */
function runs(cells: Cell[]): Line {
  const line: Line = [];
  for (const cell of cells) {
    const text = cell.glyph || (cell.dots ? String.fromCharCode(0x2800 + cell.dots) : " ");
    const last = line.at(-1);
    const same = last && inkKey(last.color) === inkKey(cell.ink) && !last.bold === !cell.bold;
    if (last && (same || text === " ")) last.text += text;
    else line.push({ text, color: cell.ink, ...(cell.bold ? { bold: true } : {}) });
  }
  return line;
}

function titleLine({ width, xTitle, yTitle }: LineChartOptions, labels: boolean): Line {
  const title: Part = {
    text: ` ${ellipsis(yTitle, width - 1)}`,
    color: "strong",
    bold: true,
  };
  const cost = clean(xTitle);
  const gap = width - widthOf(title.text) - widthOf(cost);
  if (labels || !cost || gap < 2) return [title];
  return [title, { text: " ".repeat(gap) }, { text: cost, color: "strong" }];
}
interface PlacedTick {
  label: string;
  /** Center cell before placement, first cell after it. */
  x: number;
}
/** Center labels on their values. Skip a label that touches or repeats the one before it. */
function placeTicks(ticks: PlacedTick[], start: number, width: number): PlacedTick[] {
  const placed: PlacedTick[] = [];
  let free = start;
  for (const { label, x: center } of ticks) {
    const size = widthOf(label);
    const x = Math.min(center - Math.floor(size / 2), width - size);
    if (x < free || label === placed.at(-1)?.label) continue;
    placed.push({ label, x });
    free = x + size + 1;
  }
  return placed;
}
/** Labels start at the plot. They use the space below the score labels if one or none fits. */
function costAxis(ticks: PlacedTick[], left: number, width: number): string {
  const inside = placeTicks(ticks, left, width);
  const placed = inside.length > 1 ? inside : placeTicks(ticks, 0, width);
  const text = placed.reduce((line, { label, x }) => fit(line, x) + label, "");
  return fit(text, width);
}

function labelHits(labels: Label[], x: number, width: number): Hit[] {
  return labels.map(({ entry, row }) => ({
    x,
    y: row + 1,
    width,
    action: { type: "series", index: entry.index },
  }));
}
/** Extend a point's target one cell to each side, stopping at other points. */
function pointHits(
  grid: Cell[][],
  { series, index, selected }: Entry,
  scale: Scale,
  left: number,
  type: "series" | "row",
) {
  const layer = selected ? LAYER.selectedPoint : LAYER.point;
  return series.points.flatMap((point): Hit[] => {
    const x = column(scale.x(point.x));
    const y = row(scale.y(point.y));
    const cells = grid[y];
    if (!cells || cells[x]?.layer !== layer) return [];
    const from = (cells[x - 1]?.layer ?? Infinity) < LAYER.point ? x - 1 : x;
    const to = (cells[x + 1]?.layer ?? Infinity) < LAYER.point ? x + 2 : x + 1;
    return [{ x: left + from, y: y + 1, width: to - from, action: { type, index } }];
  });
}

/** Score against logarithmic cost, with one line per series through its reasoning modes. */
export function lineChart(series: ChartSeries[], options: LineChartOptions): Block {
  const { width, height } = options;
  const labeled = !options.frontier && hasLabels(width, height);
  const entries = visibleEntries(series, options);
  if (!entries.length) {
    const blank = Array.from({ length: height - 1 }, (): Line => []);
    return { lines: [titleLine(options, labeled), ...blank], hits: [] };
  }
  const rows = plotRows(height);
  const points = entries.flatMap((entry) => entry.series.points);
  const values = points.map((point) => point.y);
  const scores = scoreRange(values, rows);
  const yTicks = scoreTicks(tickRange(scores, values), rows, options.formatY);

  const tickWidth = Math.min(
    Math.floor(width / 4),
    Math.max(MIN_TICK_WIDTH, ...yTicks.map((tick) => widthOf(tick.label))),
  );
  const left = tickWidth + 1;
  const longest = Math.max(
    widthOf(clean(options.xTitle)),
    ...entries.map((entry) => widthOf(clean(entry.series.label))),
  );
  const labelWidth = labeled ? Math.min(Math.floor(width * LABEL_SHARE), longest + 2) : 0;
  const columns = Math.max(1, width - left - labelWidth);

  // Reserve a separate position for free options before the logarithmic axis.
  const positive = points.map((point) => point.x).filter((x) => x > 0);
  const offset = options.frontier && positive.length < points.length ? 5 : 0;
  const costs = costRange(positive.length ? positive : [1]);
  const logs = logRange(costs, columns - offset, labeled);
  const scale: Scale = {
    x: (value) => {
      if (offset && value === 0) return 2;
      const fraction =
        (Math.log10(value > 0 ? value : costs.low) - logs.low) / (logs.high - logs.low);
      return offset * 2 + fraction * ((columns - offset) * 2 - 1);
    },
    y: (value) => ((scores.high - value) / (scores.high - scores.low)) * (rows * 4 - 1),
  };

  const grid = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, (): Cell => ({ layer: 0, dots: 0, glyph: "" })),
  );
  const tickLabels = new Map(yTicks.map((tick) => [row(scale.y(tick.value)), tick.label]));
  for (const y of tickLabels.keys()) drawGridline(grid[y] ?? []);
  const labels = labeled ? placeLabels(entries, scale, rows) : [];
  for (const label of labels) drawLeader(grid, label, scale);
  if (options.frontier) {
    const dot = (p: ChartPoint): [number, number] => [scale.x(p.x), scale.y(p.y)];
    for (const [i, point] of points.entries()) {
      const previous = points[i - 1];
      if (previous) drawSegment(grid, dot(previous), dot(point), LAYER.line, "muted");
    }
  }
  const selectedLast = entries.toSorted((a, b) => Number(a.selected) - Number(b.selected));
  for (const entry of selectedLast) drawSeries(grid, entry, scale);

  const plot = grid.map((cells, y): Line => {
    const label = labels.find((item) => item.row === y);
    const tick = ellipsis(tickLabels.get(y) ?? "", tickWidth);
    return [
      { text: `${fit(tick, tickWidth, true)} `, color: "muted" },
      ...runs(cells),
      ...(label ? [labelPart(label.entry, labelWidth)] : []),
    ];
  });
  const inside = { low: 10 ** logs.low, high: 10 ** logs.high };
  const round =
    options.ticksX?.filter((value) => value >= inside.low && value <= inside.high) ?? [];
  const xTicks = (round.length > 1 ? round : decadeValues(inside)).map((value) => ({
    label: clean(options.formatX(value)),
    x: left + column(scale.x(value)),
  }));
  if (offset) xTicks.unshift({ label: options.formatX(0), x: left + column(scale.x(0)) });
  const axis: Line = [{ text: costAxis(xTicks, left, left + columns), color: "muted" }];
  if (labeled) axis.push({ text: ` ${ellipsis(options.xTitle, labelWidth - 2)}`, color: "strong" });
  return {
    lines: [titleLine(options, labeled), ...plot, axis],
    hits: [
      ...labelHits(labels, left + columns, labelWidth),
      ...selectedLast.flatMap((entry) =>
        pointHits(grid, entry, scale, left, options.frontier ? "row" : "series"),
      ),
    ],
  };
}
