/**
 * Daily shares as a stacked area or as two lines around an even split, with their axes.
 *
 * The area uses eighth blocks, so a share reads to an eighth of a row. Neighbors often have the
 * same source color and the terminal may show none, so each band carries the name of its series,
 * or its key letter where the name has no room, and a hairline separates bands of like colors.
 */
import { ellipsis, widthOf } from "./layout.ts";
import type { Block, Hit, Line, Part } from "./text.ts";
import type { Ink } from "./theme.ts";

/** A series of a share chart. The list order is the stacking order, first at the bottom. */
export interface Layer {
  /** One character that also marks the series in the legend. */
  key: string;
  name: string;
  ink: Ink;
  /** Color of letters and guides on a fill of `ink`. */
  on: Ink;
  /** Percent of each day, from 0 to 100. */
  shares: number[];
  /** A focused band stays visible when it is thin or competes for a cell. */
  focused?: boolean;
}
export interface ChartData {
  layers: Layer[];
  /** Days with data. The others are gaps. */
  observed: boolean[];
  /** Day labels of the X axis, one per day. */
  labels: string[];
  /** Day that is drawn exactly, with a guide and markers. */
  guide?: number;
  /** Inspected day. The axis shows its label before the others. */
  day?: number;
}
export type ChartKind = "area" | "pair";

/** Cells of the share labels, with the space after them. */
const GUTTER = 5;
/** Narrower charts give the cells of the gutter to the plot. */
const GUTTER_MIN_PLOT = 8;
/** Cells for the last shares at the right of an area, and the plot that they leave at least. */
const ENDS = 20;
const ENDS_MIN_PLOT = 25;
/** A band with less percent on the last day has no share at its end. */
const END_SHARE = 5;
const EIGHTHS = "▁▂▃▄▅▆▇█";
/** Braille dot bits by column and row inside a cell. */
const DOT_BITS = [
  [1, 2, 4, 64],
  [8, 16, 32, 128],
];
/** Source colors closer than this in RGB space need a hairline between their bands. */
const LIKE_COLORS = 48;

/** Plot columns `left` to `right` and the days that they show. */
interface Slot {
  left: number;
  right: number;
  from: number;
  to: number;
  /** Day that a click selects. It maps back to this slot. */
  day: number;
  /** Share of each layer, or undefined for a gap. */
  values?: number[];
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const shareOf = (layer: Layer, day: number) => Math.max(0, layer.shares[day] || 0);
const center = (slot: Slot) => Math.floor((slot.left + slot.right - 1) / 2);
const holds = (slot: Slot, day: number) => day >= slot.from && day < slot.to;

/**
 * With more days than columns, a column shows the mean of its observed days, but the guide day
 * alone, so that the inspected day is never averaged away. Otherwise each day gets a span.
 */
function slotsOf({ layers, observed, labels, guide }: ChartData, width: number): Slot[] {
  const days = labels.length;
  const dense = days > width;
  return range(0, Math.min(days, width)).map((i) => {
    const left = dense ? i : Math.ceil((i * width) / days);
    const right = dense ? i + 1 : Math.ceil(((i + 1) * width) / days);
    const from = dense ? Math.floor((i * days) / width) : i;
    const to = dense ? Math.floor(((i + 1) * days) / width) : i + 1;
    const exact = guide !== undefined && guide >= from && guide < to ? guide : undefined;
    const drawn = (exact === undefined ? range(from, to) : [exact]).filter((day) => observed[day]);
    const last = observed.lastIndexOf(true, to - 1);
    const values = drawn.length
      ? layers.map(
          (layer) => drawn.reduce((sum, day) => sum + shareOf(layer, day), 0) / drawn.length,
        )
      : undefined;
    return { left, right, from, to, day: exact ?? (last >= from ? last : to - 1), values };
  });
}

/** Top of each band in eighths of a row from the bottom. */
function bandTops(values: number[], layers: Layer[], rows: number): number[] {
  const full = rows * 8;
  const total = values.reduce((sum, value) => sum + value, 0);
  let sum = 0;
  let rounded = 0;
  let edge = 0;
  const tops = values.map((value) => {
    sum += value;
    // The shares of a day add up to 100. Rounding in the input must not leave a hole.
    const whole = total >= 99.5 && sum >= total;
    let next = whole ? full : Math.min(full, Math.round((sum / 100) * full));
    if (next <= rounded) return edge;
    rounded = next;
    // An edge between two rows shows in no cell without color, and leaves no room for a hairline.
    if (next % 8 === 0 && next < full) next = next - 1 > edge ? next - 1 : next + 1;
    edge = Math.max(edge, next);
    return edge;
  });
  const chosen = layers.findIndex((layer) => layer.focused);
  if ((values[chosen] ?? 0) <= 0 || tops[chosen] !== (tops[chosen - 1] ?? 0)) return tops;
  // A thin focused band keeps one eighth, which its neighbors give up.
  const base = Math.min(full - 1, tops[chosen] ?? 0);
  return tops.map((top, i) => (i < chosen ? Math.min(top, base) : Math.max(top, base + 1)));
}

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
function near(a = "", b = ""): boolean {
  const other = channels(b);
  return Math.hypot(...channels(a).map((value, i) => value - (other[i] ?? 0))) < LIKE_COLORS;
}
/**
 * Whether bands of two inks need a hairline: the same color on one terminal background, or
 * close colors on both. A hairline is noise where the colors already differ.
 */
function alike(a: Ink, b: Ink): boolean {
  if (typeof a === "string" || typeof b === "string") return a === b;
  const [light, other] = [a.light ?? a.dark, b.light ?? b.dark];
  return a.dark === b.dark || light === other || (near(a.dark, b.dark) && near(light, other));
}

/** Bands of one cell, bottom first, with their eighths. */
interface Share {
  layer: Layer;
  index: number;
  first: number;
  count: number;
}
function sharesOfCell(tops: number[], layers: Layer[], base: number): Share[] {
  const found: Share[] = [];
  let bottom = 0;
  for (const [index, top] of tops.entries()) {
    const first = Math.max(bottom, base);
    const count = Math.min(top, base + 8) - first;
    const layer = layers[index];
    if (count > 0 && layer) found.push({ layer, index, first: first - base, count });
    bottom = top;
  }
  return found;
}
const byWeight = (a: Share, b: Share) =>
  Number(b.layer.focused ?? false) - Number(a.layer.focused ?? false) || b.count - a.count;

/** A cell holds two colors, so only the two bands that matter most show in it. */
function areaCell(shares: Share[]): Part {
  const [only] = shares;
  if (!only) return { text: " " };
  if (shares.length === 1) return { text: EIGHTHS[only.count - 1] ?? " ", color: only.layer.ink };
  const [lower, upper] = shares
    .toSorted(byWeight)
    .slice(0, 2)
    .toSorted((a, b) => a.index - b.index);
  if (!lower || !upper) return { text: " " };
  const split = upper.first;
  if (alike(lower.layer.ink, upper.layer.ink))
    return {
      text: split <= 2 ? "▁" : split >= 6 ? "▔" : "─",
      color: "onTab",
      bg: lower.layer.ink,
    };
  return { text: EIGHTHS[split - 1] ?? " ", color: lower.layer.ink, bg: upper.layer.ink };
}

const letter = (layer: Layer): Part => ({
  text: layer.key,
  color: layer.on,
  bg: layer.ink,
  bold: true,
});

/** The place in a band that holds a whole name and has the most color around it. */
function nameSpot(
  columns: (number[] | undefined)[],
  index: number,
  size: number,
  rows: number,
  guide?: number,
): { x: number; y: number } | undefined {
  let best: { x: number; y: number; room: number } | undefined;
  for (let y = 0; y < rows; y++) {
    const base = (rows - 1 - y) * 8;
    for (let x = 1; x + size < columns.length; x++) {
      let room = Number.POSITIVE_INFINITY;
      for (let i = x - 1; i <= x + size && room > 0; i++) {
        const low = columns[i]?.[index - 1] ?? 0;
        const high = columns[i]?.[index] ?? 0;
        const inside = i !== guide && low <= base && high >= base + 8;
        room = inside ? Math.min(room, base + 4 - low, high - base - 4) : 0;
      }
      if (room > 0 && room >= (best?.room ?? 0)) best = { x, y, room };
    }
  }
  return best;
}

/**
 * The name of each band where it is thickest. A band without room for it has its key letter
 * along the middle, wherever it is wide.
 */
function nameBands(
  grid: Part[][],
  columns: (number[] | undefined)[],
  layers: Layer[],
  guide?: number,
) {
  const rows = grid.length;
  const width = columns.length;
  const spacing = Math.max(16, Math.floor(width / 4));
  for (const [index, layer] of layers.entries()) {
    const name = [...layer.name];
    // One character for each cell, which a wide character is not.
    const spot =
      name.length > 0 && widthOf(layer.name) === name.length
        ? nameSpot(columns, index, name.length, rows, guide)
        : undefined;
    if (spot) {
      for (const [i, text] of name.entries()) {
        const line = grid[spot.y];
        if (line) line[spot.x + i] = { ...letter(layer), text };
      }
      continue;
    }
    /** Middle row, from the bottom, of the cells that the band fills in a column. */
    const middle = columns.map((tops) => {
      const first = Math.ceil((tops?.[index - 1] ?? 0) / 8);
      const last = Math.floor((tops?.[index] ?? 0) / 8) - 1;
      return last < first ? undefined : Math.floor((first + last) / 2);
    });
    let placed = -spacing;
    for (let start = 0; start < width; start++) {
      if (middle[start] === undefined) continue;
      let end = start;
      while (end < width && middle[end] !== undefined) end++;
      const count = Math.ceil((end - start) / spacing);
      for (let i = 0; i < count; i++) {
        const x = start + Math.floor(((i + 0.5) * (end - start)) / count);
        const k = middle[x];
        const line = k === undefined ? undefined : grid[rows - 1 - k];
        // The guide carries its own letters.
        const marked = guide !== undefined && Math.abs(x - guide) < 4;
        if (!line || marked || x - placed < spacing / 2) continue;
        line[x] = letter(layer);
        placed = x;
      }
      start = end;
    }
  }
}

/** A dashed guide over the bands, with the key letter in the middle of each of them. */
function areaGuide(grid: Part[][], x: number, tops: number[] | undefined, layers: Layer[]) {
  const rows = grid.length;
  const owned = new Map<Layer, number[]>();
  for (const [y, line] of grid.entries()) {
    const shares = tops ? sharesOfCell(tops, layers, (rows - 1 - y) * 8) : [];
    const main = shares.toSorted(byWeight)[0]?.layer;
    if (!main) {
      line[x] = { text: "┊", color: "muted" };
      continue;
    }
    line[x] = { text: "┊", color: main.on, bg: main.ink };
    owned.set(main, [...(owned.get(main) ?? []), y]);
  }
  for (const [layer, ys] of owned) {
    const line = grid[ys[Math.floor(ys.length / 2)] ?? -1];
    if (line) line[x] = letter(layer);
  }
}

function stackedArea(data: ChartData, slots: Slot[], width: number, rows: number): Part[][] {
  const { layers, guide } = data;
  const columns: (number[] | undefined)[] = Array.from({ length: width });
  const empty = new Set<number>();
  for (const slot of slots) {
    const tops = slot.values && bandTops(slot.values, layers, rows);
    for (let x = slot.left; x < slot.right; x++) {
      columns[x] = tops;
      if (tops && !tops.some((top) => top > 0)) empty.add(x);
    }
  }
  const grid = range(0, rows).map((y) =>
    columns.map((tops, x): Part => {
      // A day without any share differs from a gap by its baseline.
      if (y === rows - 1 && empty.has(x)) return { text: "▁", color: "muted" };
      return tops ? areaCell(sharesOfCell(tops, layers, (rows - 1 - y) * 8)) : { text: " " };
    }),
  );
  const marked = guide === undefined ? undefined : slots.find((slot) => holds(slot, guide));
  const at = marked && center(marked);
  nameBands(grid, columns, layers, at);
  if (at !== undefined) areaGuide(grid, at, columns[at], layers);
  return grid;
}

/** "45% Name" at the right end of each band, by row. Bands that share a row keep the lower ones. */
function endLabels({ layers, observed }: ChartData, rows: number): Map<number, Part> {
  const last = observed.lastIndexOf(true);
  const shares = layers.map((layer) => shareOf(layer, last));
  const tops = bandTops(shares, layers, rows);
  const labels = new Map<number, Part>();
  let free = rows;
  for (const [i, layer] of layers.entries()) {
    const share = shares[i] ?? 0;
    if (share < END_SHARE) continue;
    const middle = rows - 1 - Math.floor(((tops[i - 1] ?? 0) + (tops[i] ?? 0)) / 16);
    const y = Math.min(middle, free - 1);
    if (y < 0) continue;
    free = y;
    const text = ` ${`${Math.round(share)}%`.padStart(4)} ${layer.name}`;
    labels.set(y, { text: ellipsis(text, ENDS), color: layer.ink, bold: true });
  }
  return labels;
}

/** Braille dot row of a share. A row of cells is four dots high. */
const dotOf = (share: number, rows: number) =>
  Math.round((1 - Math.min(100, share) / 100) * (rows * 4 - 1));
const rowOf = (share: number, rows: number) => Math.floor(dotOf(share, rows) / 4);

/** Lines through the middle of each span, broken at gaps. A single day is a dash. */
function drawLine(
  slots: Slot[],
  layer: number,
  rows: number,
  plot: (x: number, y: number) => void,
) {
  let previous: [number, number] | undefined;
  for (const [i, slot] of slots.entries()) {
    const value = slot.values?.[layer];
    if (value === undefined) {
      previous = undefined;
      continue;
    }
    const y = dotOf(value, rows);
    const points: [number, number][] = [[slot.left + slot.right - 0.5, y]];
    if (!previous) points.unshift([slot.left * 2, y]);
    if (slots[i + 1]?.values === undefined) points.push([slot.right * 2 - 1, y]);
    for (const to of points) {
      const from = previous ?? to;
      const steps = Math.ceil(Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]), 1));
      for (let step = 0; step <= steps; step++)
        plot(
          Math.round(from[0] + ((to[0] - from[0]) * step) / steps),
          Math.round(from[1] + ((to[1] - from[1]) * step) / steps),
        );
      previous = to;
    }
  }
}

function pairLines(data: ChartData, slots: Slot[], width: number, rows: number): Part[][] {
  const { layers, guide } = data;
  const even = rowOf(50, rows);
  const grid = range(0, rows).map((y) => {
    const dotted = [0, 25, 75, 100].some((share) => y === rowOf(share, rows));
    return range(0, width).map((x): Part => {
      if (y === even) return { text: "─", color: "muted" };
      return dotted && x % 2 === 0 ? { text: "·", color: "rule" } : { text: " " };
    });
  });
  const marked = guide === undefined ? undefined : slots.find((slot) => holds(slot, guide));
  const at = marked && center(marked);
  if (at !== undefined)
    for (const [y, line] of grid.entries())
      line[at] = { text: y === even ? "┼" : "┊", color: "muted" };

  /** Dot bits of each layer by cell. */
  const cells = new Map<number, number[]>();
  for (const index of layers.keys())
    drawLine(slots, index, rows, (dotX, dotY) => {
      const key = Math.floor(dotY / 4) * width + Math.floor(dotX / 2);
      const bits = cells.get(key) ?? layers.map(() => 0);
      bits[index] = (bits[index] ?? 0) | (DOT_BITS[dotX % 2]?.[dotY % 4] ?? 0);
      cells.set(key, bits);
    });
  for (const [key, bits] of cells) {
    const dots = bits.map((mask) => mask.toString(2).replaceAll("0", "").length);
    const weight = (i: number) => (dots[i] ? dots[i] + (layers[i]?.focused ? 8 : 0) : 0);
    const owner = [...layers.keys()].reduce((best, i) => (weight(i) > weight(best) ? i : best), 0);
    const line = grid[Math.floor(key / width)];
    if (line)
      line[key % width] = {
        text: String.fromCharCode(0x2800 + bits.reduce((all, mask) => all | mask, 0)),
        color: layers[owner]?.ink,
      };
  }

  if (at === undefined || !marked?.values) return grid;
  const taken = new Set<number>();
  for (const [index, layer] of layers.entries()) {
    const y = rowOf(marked.values[index] ?? 0, rows);
    // Two markers on one row stand side by side.
    const x = taken.has(y) ? (at + 1 < width ? at + 1 : at - 1) : at;
    taken.add(y);
    const line = grid[y];
    if (line && x >= 0) line[x] = letter(layer);
  }
  return grid;
}

/** Share labels by row. Small plots keep only the ends. */
function shareTicks(kind: ChartKind, rows: number): Map<number, Part> {
  const values =
    rows >= 5 ? [100, 75, 50, 25, 0] : rows >= 3 ? [100, 50, 0] : rows === 2 ? [100, 0] : [50];
  return new Map(
    values.map((value) => {
      const even = kind === "pair" && value === 50;
      // The label stands on the row that draws an edge at its share.
      const row =
        kind === "pair"
          ? rowOf(value, rows)
          : Math.min(rows - 1, Math.floor((1 - value / 100) * rows));
      const text = even ? "Even" : `${value}%`.padStart(GUTTER - 1);
      return [row, { text: `${text} `, color: even ? "text" : "muted" }];
    }),
  );
}

interface DayMark {
  day: number;
  x: number;
  text: string;
}
const clash = (a: DayMark, b: DayMark, gap: number) =>
  a.text === b.text || (a.x < b.x + widthOf(b.text) + gap && b.x < a.x + widthOf(a.text) + gap);

/**
 * Day labels under their columns, evenly spread over the period: as many as have room. The
 * label of the inspected day always shows, and the others give way to it.
 */
function dateLine({ labels, day }: ChartData, slots: Slot[], width: number): Line {
  const last = labels.length - 1;
  const mark = (index: number): DayMark[] => {
    const text = labels[index] ?? "";
    const slot = slots.find((item) => holds(item, index));
    if (!slot || !text || widthOf(text) > width) return [];
    const x = center(slot) - Math.floor(widthOf(text) / 2);
    return [{ day: index, x: Math.max(0, Math.min(width - widthOf(text), x)), text }];
  };
  /** Labels at the ends of `parts` equal parts of the period. */
  const spread = (parts: number) =>
    [...new Set(range(0, parts + 1).map((i) => Math.round((last * i) / parts)))].flatMap(mark);
  const roomy = (marks: DayMark[]) =>
    marks.every((item, i) => marks.slice(i + 1).every((other) => !clash(item, other, 2)));
  const even = [8, 6, 5, 4, 3, 2, 1].map(spread).find(roomy) ?? mark(0);
  const inspected = day === undefined ? [] : mark(day);
  const shown = [
    ...inspected,
    ...even.filter((item) => inspected.every((other) => !clash(item, other, 1))),
  ];
  let used = 0;
  return shown
    .toSorted((a, b) => a.x - b.x)
    .flatMap((item): Line => {
      const space = { text: " ".repeat(item.x - used) };
      used = item.x + widthOf(item.text);
      const chosen = item.day === day;
      return [space, { text: item.text, color: chosen ? "strong" : "muted", bold: chosen }];
    });
}

const sameInk = (a?: Ink, b?: Ink) =>
  a === b ||
  (typeof a === "object" && typeof b === "object" && a.dark === b.dark && a.light === b.light);
/** Join cells of one style. */
function runs(cells: Part[]): Line {
  const line: Line = [];
  for (const cell of cells) {
    const last = line.at(-1);
    if (
      last &&
      sameInk(last.color, cell.color) &&
      sameInk(last.bg, cell.bg) &&
      !last.bold === !cell.bold
    )
      last.text += cell.text;
    else line.push({ ...cell });
  }
  return line;
}

/** One click target per row for each column span of the plot. */
function dayHits(slots: Slot[], left: number, rows: number): Hit[] {
  return range(0, rows).flatMap((y) =>
    slots.map(
      (slot): Hit => ({
        x: left + slot.left,
        y,
        width: slot.right - slot.left,
        action: { type: "day", index: slot.day },
      }),
    ),
  );
}

/** A share chart of exactly `height` lines: the plot with its share labels, then the day axis. */
export function shareChart(kind: ChartKind, data: ChartData, width: number, height: number): Block {
  if (width < 1 || height < 1) return { lines: [], hits: [] };
  const gutter = width >= GUTTER + GUTTER_MIN_PLOT ? GUTTER : 0;
  const ends = kind === "area" && width - gutter - ENDS >= ENDS_MIN_PLOT ? ENDS : 0;
  const columns = width - gutter - ends;
  const axis = height > 1 ? 1 : 0;
  let rows = height - axis;
  // The even line of a pair runs through the middle of a row only when the row count is odd.
  if (kind === "pair" && rows > 2 && rows % 2 === 0) rows -= 1;
  const slots = slotsOf(data, columns);
  const grid = (kind === "pair" ? pairLines : stackedArea)(data, slots, columns, rows);
  const ticks = shareTicks(kind, rows);
  const labels = ends ? endLabels(data, rows) : new Map<number, Part>();
  const margin: Part = { text: " ".repeat(gutter) };
  const lines = grid.map(
    (cells, y): Line => [
      ...(gutter ? [ticks.get(y) ?? margin] : []),
      ...runs(cells),
      ...[labels.get(y) ?? []].flat(),
    ],
  );
  if (axis) lines.push([margin, ...dateLine(data, slots, columns)]);
  while (lines.length < height) lines.push([]);
  return { lines, hits: dayHits(slots, gutter, rows) };
}
