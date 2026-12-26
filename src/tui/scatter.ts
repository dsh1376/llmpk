// Score scatter of the Slopalytics board: one braille line per family through its effort points.
import type { Axis, ScatterLine, ScatterModel, ScatterPoint, Tick } from "../slop/types.ts";
import { clean, ellipsis, fit, middleEllipsis, widthOf } from "./layout.ts";
import { type Block, clip, type Hit, type Line, lineWidth, type Part } from "./text.ts";
import type { Ink } from "./theme.ts";

/** Cells that the plot keeps beside a label column. */
const MIN_PLOT = 32;
export const LABEL_SHARE = 0.3;
/** Free cells between the plot and the labels, so a leader is visible at the right edge. */
const LEADER_CELLS = 2;
/** Longest label inside the plot. */
const CALLOUT_MAX = 28;
/** A name with a place worse than this would read as the name of another line. */
const UNCLEAR = 40;
/** The cost of a name that stands beside another point than the wanted one. */
const AWAY = 36;
/** From this height the x title can have its own row. */
const TITLE_ROW_HEIGHT = 8;
/** Fewer free cells than this on the first line show no readable line name. */
const TITLE_LABEL = 7;
/** An item with less opacity than this is dim. A dim line under FAINT uses the faintest gray. */
const DIM = 0.4;
const FAINT = 0.2;
/** A cell shows only its highest layer. Points are above all lines, so none disappears. */
const LAYER = {
  grid: 1,
  leader: 2,
  dimLine: 3,
  crosshair: 4,
  line: 5,
  strongLine: 6,
  frontier: 7,
  dimPoint: 8,
  point: 9,
  strongPoint: 10,
  pinned: 11,
  cursor: 12,
};
/** Colors nearer than this look alike on a terminal. */
const SIMILAR = 130;
/** No two of these look alike, and none looks like the cursor or the pin. */
const MARKS = "▲■○△□▼×*▽^#@%&svwU?";
/** The shapes differ, so the cursor, the pin and the marked points need no color. */
const CURSOR = "✚";
const PINNED = "◆";
const MARKED_CURSOR = "◈";
/** Dots drawn and skipped along a path. A deprecated line is thin, the Pareto line thick. */
const DEPRECATED_DASH = [3, 3] as const;
const FRONTIER_DASH = [6, 4] as const;
/** Braille dot bits by column and row inside a cell. */
const DOT_BITS = [
  [1, 2, 4, 64],
  [8, 16, 32, 128],
];

interface Cell {
  layer: number;
  dots: number;
  glyph: string;
  ink?: Ink;
  bold?: boolean;
  /** Variant of the point in this cell. */
  owner?: string;
}
type Dot = [x: number, y: number];
export interface PlotLine extends Omit<ScatterLine, "color"> {
  color: Ink;
  /**
   * Inline labels for single points, in place of the one label of the line. A suffix stays
   * whole when the name is cut.
   */
  labels?: { id: string; name: string; suffix: string }[];
  /** The point that the name should stand beside, when it has a clear place there. */
  nameAt?: string;
}
/** What the view reads of a chart model. A `ScatterModel` is one. */
export interface Plot
  extends Pick<ScatterModel, "log" | "x" | "y" | "labels" | "frontier" | "cursor" | "pinned"> {
  /** By the height of the labeled point, highest first, which is the label order. */
  lines: PlotLine[];
  /** Variants to compare. They draw like the pin, without a crosshair. */
  marked?: ReadonlySet<string>;
  /** Give lines of like colors a point shape each. Default: true. */
  shapes?: boolean;
  /** A message at the right of the first line, before the line names. */
  note?: string;
  /** Draw only the labeled point of each line, the cursor and the pins. */
  bare?: boolean;
  /**
   * Where the names stand: in a column at the right, beside a point of their line, or both.
   * Default: "column".
   */
  names?: "column" | "beside" | "both";
  /**
   * Draw no crosshair and no dim line, and a thin Pareto line. A line without a name has gray
   * points of one shape.
   */
  quiet?: boolean;
  /** The first line, when it depends on the families whose names found no place. */
  top?: (unnamed: ReadonlySet<string>) => { title: string; note?: string };
}
interface Entry {
  line: PlotLine;
  /** Position in the model, which is the label order. */
  order: number;
  mark?: string;
  /** Cursor, pin or highlight symbol of the label. */
  state: string;
  /** Lower ranks keep their label longer. */
  rank: number;
}
/** A label on the x axis row, centered on a cell of the block. */
interface Tag {
  text: string;
  center: number;
  priority: number;
  color: Ink;
  bold?: boolean;
}
interface Placed extends Tag {
  x: number;
}

const column = (dotX: number) => Math.floor(Math.round(dotX) / 2);
const row = (dotY: number) => Math.floor(Math.round(dotY) / 4);

/** Dots from the low end of an axis. The limits of the model are the first and last dot. */
function axisDots({ low, high }: Axis, dots: number, log: boolean): (value: number) => number {
  // A log axis has no place for zero. Three decades stand in for a range that has no start.
  const top = log && !(high > 0) ? 1 : high;
  const bottom = log && !(low > 0) ? top / 1000 : low;
  const transform = (value: number) => (log ? Math.log10(value > 0 ? value : bottom) : value);
  const from = transform(bottom);
  const span = transform(top) - from;
  return (value) => {
    const ratio = span > 0 ? (transform(value) - from) / span : 0.5;
    return Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0.5)) * (dots - 1);
  };
}

const channels = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) || 0);
/** A cheap estimate of the visible difference of two colors ("redmean"). */
function difference(a: string, b: string): number {
  const [r1 = 0, g1 = 0, b1 = 0] = channels(a);
  const [r2 = 0, g2 = 0, b2 = 0] = channels(b);
  const mean = (r1 + r2) / 2;
  return Math.sqrt(
    (2 + mean / 256) * (r1 - r2) ** 2 +
      4 * (g1 - g2) ** 2 +
      (2 + (255 - mean) / 256) * (b1 - b2) ** 2,
  );
}
const alike = (a: Ink, b: Ink) =>
  typeof a === "object" &&
  typeof b === "object" &&
  (difference(a.dark, b.dark) < SIMILAR ||
    difference(a.light ?? a.dark, b.light ?? b.dark) < SIMILAR);
/** A point shape for each line that shares a color with another. It ignores cursor and pin. */
function marksFor(lines: PlotLine[]): Map<PlotLine, string> {
  const marked = lines.filter((line) =>
    lines.some((other) => other !== line && alike(line.color, other.color)),
  );
  return new Map(marked.map((line, i) => [line, MARKS[i % MARKS.length] ?? "•"]));
}

function paint(cell: Cell, layer: number, ink: Ink): boolean {
  if (layer < cell.layer) return false;
  if (layer > cell.layer)
    Object.assign(cell, { layer, dots: 0, glyph: "", bold: false, owner: undefined });
  cell.ink = ink;
  return true;
}
function drawDot(grid: Cell[][], x: number, y: number, layer: number, ink: Ink) {
  const cell = grid[Math.floor(y / 4)]?.[Math.floor(x / 2)];
  const bit = DOT_BITS[x % 2]?.[y % 4];
  if (cell && bit && paint(cell, layer, ink)) cell.dots |= bit;
}
/**
 * Draw a line through dots. A dash pattern runs along the whole path, because a pattern that
 * starts again at every point shows no gap in a short segment. A thick line adds a second dot
 * in the same cell, so it takes no more cells than a thin one.
 */
function drawPath(
  grid: Cell[][],
  path: Dot[],
  layer: number,
  ink: Ink,
  dash?: readonly [number, number],
  thick = false,
) {
  let travelled = 0;
  for (const [i, to] of path.entries()) {
    const from = path[i - 1];
    if (!from) continue;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), 1));
    for (let step = 0; step <= steps; step += 1) {
      const distance = travelled + (length * step) / steps;
      if (dash && distance % (dash[0] + dash[1]) >= dash[0]) continue;
      const x = Math.round(from[0] + (dx * step) / steps);
      const y = Math.round(from[1] + (dy * step) / steps);
      drawDot(grid, x, y, layer, ink);
      if (!thick) continue;
      if (Math.abs(dx) >= Math.abs(dy)) drawDot(grid, x, y % 4 === 3 ? y - 1 : y + 1, layer, ink);
      else drawDot(grid, x % 2 === 1 ? x - 1 : x + 1, y, layer, ink);
    }
    travelled += length;
  }
}
function drawGlyph(cell: Cell | undefined, layer: number, ink: Ink, glyph: string, bold = false) {
  if (cell && paint(cell, layer, ink)) Object.assign(cell, { glyph, bold });
}
/** Lines through a point across the plot, as on the site: solid for the pin, dashed for the cursor. */
function drawCrosshair(grid: Cell[][], [x, y]: Dot, columns: number, ink: Ink, solid: boolean) {
  for (let i = 0; i < columns; i += 1)
    drawGlyph(grid[row(y)]?.[i], LAYER.crosshair, ink, solid ? "─" : "╌");
  for (const cells of grid) drawGlyph(cells[column(x)], LAYER.crosshair, ink, solid ? "│" : "╎");
}

/** Join cells of one style. A blank cell shows no style, so it joins any run. */
function runs(cells: Cell[]): Line {
  const key = (ink?: Ink) => (typeof ink === "object" ? `${ink.dark}/${ink.light}` : (ink ?? ""));
  const line: Line = [];
  for (const cell of cells) {
    const text = cell.glyph || (cell.dots ? String.fromCharCode(0x2800 + cell.dots) : " ");
    const last = line.at(-1);
    const same = last && key(last.color) === key(cell.ink) && !last.bold === !cell.bold;
    if (last && (same || text === " ")) last.text += text;
    else line.push({ text, color: cell.ink, ...(cell.bold ? { bold: true } : {}) });
  }
  return line;
}

/**
 * Give each label its own row with the least total squared distance from its point.
 * Labels that compete for rows form a block, which is centered on its points.
 */
function labelRows(targets: number[], rows: number): number[] {
  const blocks: { sum: number; size: number }[] = [];
  for (const [i, target] of targets.entries()) {
    let block = { sum: target - i, size: 1 };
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
  const last = rows - targets.length;
  return starts.map((start, i) => Math.max(0, Math.min(last, start)) + i);
}
function labelPart(
  { line, mark, state }: Entry,
  marked: boolean,
  width: number,
  cut = ellipsis,
): Part {
  const prefix = `${marked ? (mark ?? " ") : ""}${state}`;
  const text = prefix + cut(line.name, width - widthOf(prefix));
  const color: Ink = line.labelOpacity < DIM ? "muted" : line.color;
  return line.strong
    ? { text: fit(text, width), color, bold: true, bg: "selected" }
    : { text, color };
}

/** A label inside the plot. A click on it selects the point `id`. */
interface Callout {
  x: number;
  y: number;
  width: number;
  part: Part;
  id: string;
}
/** A label that asks for a place beside one of its `points`. */
interface Wanted {
  family: string;
  name: string;
  suffix: string;
  color: Ink;
  rank: number;
  points: ScatterPoint[];
  /** The point that the name should stand beside. */
  nameAt?: string;
}
/** Models of one provider have equal colors, but each row has its own swatch. */
const inkKey = (ink?: Ink) => (typeof ink === "object" ? ink.dark : ink);
/** The labels inside the plot: one for each line, or one for each chosen point of a line. */
function wantedLabels(entries: Entry[], { cursor, pinned }: Plot): Wanted[] {
  return entries
    .filter(({ line }) => line.labelOpacity >= DIM)
    .flatMap(({ line, rank }): Wanted[] => {
      const { family, color, points, nameAt } = line;
      if (!line.labels)
        return [{ family, color, name: line.name, suffix: "", rank, points, nameAt }];
      return line.labels.map(({ id, name, suffix }) => ({
        family,
        color,
        name,
        suffix,
        // A point ranks by its own state: a marked mode of the selected model is not selected.
        rank: id === cursor && id !== pinned ? 0 : 1,
        points: points.filter((point) => point.id === id),
      }));
    });
}
/**
 * Labels beside points. Every place next to every point of a line competes. It costs to cover a
 * line and to stand near a point or a line of another model, because a reader takes the nearest
 * line for the owner. No label covers a point, except that of a chosen point when `forced`: it
 * then covers as few as it can, never a chosen one.
 */
function callouts(
  grid: Cell[][],
  wanted: Wanted[],
  at: (x: number, y: number) => Dot,
  forced: boolean,
): (Callout & { family: string })[] {
  type Place = Callout & { family: string; cost: number };
  const columns = grid[0]?.length ?? 0;
  const longest = Math.min(CALLOUT_MAX, Math.floor(columns * 0.45));
  const placed: Place[] = [];
  const lineLayers = [LAYER.line, LAYER.strongLine, LAYER.frontier];

  const placesOf = (item: Wanted, crowded = false) => {
    const { family, name, suffix, color, rank, points, nameAt } = item;
    // The end of a name often tells the host or the model of an agent.
    const text = middleEllipsis(clean(name), longest - widthOf(suffix)) + suffix;
    const width = widthOf(text);
    const own = new Set(points.map((point) => point.id));
    const part: Part =
      rank === 0 ? { text, color, bold: true, bg: "selected" } : { text, color, bold: true };
    const costAt = (x: number, y: number): number | undefined => {
      let cost = 0;
      for (let cy = y - 1; cy <= y + 1; cy++)
        for (let cx = x - 5; cx < x + width + 5; cx++) {
          const cell = grid[cy]?.[cx];
          if (!cell?.layer) continue;
          const under = cy === y && cx >= x && cx < x + width;
          const near = cx >= x - 2 && cx < x + width + 2;
          if (cell.owner !== undefined) {
            if (under && (!crowded || cell.layer >= LAYER.pinned)) return;
            if (own.has(cell.owner)) continue;
            // Beside a point the name would read as the name of that point.
            if (cell.layer === LAYER.dimPoint) cost += near ? 0.5 : 0;
            else {
              // The same color leaves only the shape to tell the models apart.
              const alike = inkKey(cell.ink) === inkKey(color) ? 1.5 : 1;
              if (cy === y) cost += (near ? 14 : 9) * alike;
              else cost += near ? 4 * alike : 0;
            }
          } else if (near && lineLayers.includes(cell.layer)) {
            const mine = cell.ink === color && cell.layer !== LAYER.frontier;
            cost += under ? (mine ? 1 : 6) : mine ? 0 : 1.5;
          }
        }
      return cost;
    };
    return points.flatMap((point): Place[] => {
      const [dotX, dotY] = at(point.x, point.y);
      const [px, py] = [column(dotX), row(dotY)];
      // A covered point cannot show whose name this is.
      if (!width || grid[py]?.[px]?.owner !== point.id) return [];
      const away = nameAt && nameAt !== point.id ? AWAY : 0;
      const middle = px - Math.floor(width / 2);
      const around = [
        [px + 2, py, 0],
        [px - width - 1, py, 0],
        [px + 1, py + 1, 2],
        [px - width, py - 1, 2],
        [px + 1, py - 1, 3],
        [px - width, py + 1, 3],
        [middle, py - 1, 3],
        [middle, py + 1, 3],
      ] as const;
      return around.flatMap(([x, y, base]): Place[] => {
        if (x < 0 || y < 0 || y >= grid.length || x + width > columns) return [];
        if (placed.some((o) => o.y === y && x <= o.x + o.width && o.x <= x + width)) return [];
        const cost = costAt(x, y);
        return cost === undefined
          ? []
          : [{ family, x, y, width, part, id: point.id, cost: base + cost + away }];
      });
    });
  };
  const byCost = (a: Place, b: Place) => a.cost - b.cost;

  const chosen = (item: Wanted) => forced && item.rank < 3;
  for (const item of wanted.filter(chosen).sort((a, b) => a.rank - b.rank)) {
    const [best] = placesOf(item).sort(byCost);
    const found = best ?? placesOf(item, true).sort(byCost)[0];
    if (found) placed.push(found);
  }
  const rest = new Set(wanted.filter((item) => !chosen(item)));
  while (rest.size) {
    // A label with a wanted point comes first, then the label that loses most by waiting.
    const turns = [...rest].map((item) => {
      const [first, second] = placesOf(item).sort(byCost);
      const loss = first ? (second?.cost ?? UNCLEAR * 2) - first.cost * 1.01 : 0;
      return { item, first, loss };
    });
    for (const { item, first } of turns)
      if (!first || first.cost >= UNCLEAR + (item.nameAt ? AWAY : 0)) rest.delete(item);
    const wished = turns.filter(({ item }) => rest.has(item) && item.nameAt);
    const next = (wished.length ? wished : turns)
      .filter(({ item }) => rest.has(item))
      .reduce<(typeof turns)[number] | undefined>(
        (a, b) => (a && a.loss >= b.loss ? a : b),
        undefined,
      );
    if (!next?.first) break;
    placed.push(next.first);
    rest.delete(next.item);
  }
  return placed;
}

/** Rows of the y labels. Labels do not touch while at least two of them remain. */
function yLabels(ticks: Tick[], rowOf: (value: number) => number): Map<number, string> {
  const ordered = ticks.toSorted((a, b) => a.value - b.value);
  const spaced = (gap: number) => {
    const rows = new Map<number, string>();
    let last = Number.POSITIVE_INFINITY;
    for (const tick of ordered) {
      const at = rowOf(tick.value);
      if (at > last - gap) continue;
      rows.set(at, clean(tick.label));
      last = at;
    }
    return rows;
  };
  const apart = spaced(2);
  return apart.size >= 2 ? apart : spaced(1);
}
/** Which x labels to keep first: round values of a log axis, else an even spread. */
export function tickPriority({ value }: Tick, index: number, log: boolean): number {
  if (log) {
    const digit = Math.round((value / 10 ** Math.floor(Math.log10(value))) * 100) / 100;
    return digit === 1 ? 0 : digit === 5 ? 1 : digit === 2 ? 2 : 3;
  }
  let halvings = 0;
  while (index && index % 2 ** (halvings + 1) === 0) halvings += 1;
  return index ? 100 - halvings : 0;
}
/** The first cell of a label that is centered on its value and stays inside the row. */
const tagStart = ({ text, center }: Tag, end: number) =>
  Math.max(0, Math.min(center - Math.floor(widthOf(text) / 2), end - widthOf(text)));
/** Center each label on its value. A label that would touch a placed one is left out. */
function placeTags(tags: Tag[], end: number): Placed[] {
  const placed: Placed[] = [];
  for (const tag of tags.toSorted((a, b) => a.priority - b.priority)) {
    const size = widthOf(tag.text);
    const x = tagStart(tag, end);
    const free = placed.every(
      (other) =>
        other.text !== tag.text && (x > other.x + widthOf(other.text) || other.x > x + size),
    );
    if (size && size <= end && free) placed.push({ ...tag, x });
  }
  return placed.toSorted((a, b) => a.x - b.x);
}
/**
 * Move two crosshair values apart while each still covers its point, so that both show.
 * Values that cannot move far enough stay, and the second one is then left out.
 */
function spread(values: Tag[], end: number): Tag[] {
  const [low, high] = values.toSorted((a, b) => a.center - b.center);
  if (!low || !high || low.text === high.text) return values;
  const from = tagStart(low, end);
  const to = tagStart(high, end);
  const size = widthOf(low.text);
  const overlap = from + size + 1 - to;
  // How far each label can move away from the other one.
  const left = from - Math.max(0, low.center - size + 1);
  const right = Math.min(high.center, end - widthOf(high.text)) - to;
  if (overlap <= 0 || left + right < overlap) return values;
  const push = Math.max(overlap - left, Math.min(right, Math.ceil(overlap / 2)));
  const moved = (tag: Tag, x: number) => ({
    ...tag,
    center: x + Math.floor(widthOf(tag.text) / 2),
  });
  return values.map((tag) =>
    tag === low ? moved(tag, from - (overlap - push)) : moved(tag, to + push),
  );
}
/** Tick labels and crosshair values. The values yield until two ticks stay readable. */
function axisTags(ticks: Tag[], values: Tag[], end: number): Placed[] {
  const needed = Math.min(2, placeTags(ticks, end).length);
  for (let kept = values.length; kept > 0; kept -= 1) {
    const placed = placeTags([...spread(values.slice(0, kept), end), ...ticks], end);
    if (placed.filter((tag) => tag.priority >= 0).length >= needed) return placed;
  }
  return placeTags(ticks, end);
}
/** Parts for labels at fixed cells. */
function rowOfTags(tags: Placed[]): Line {
  const line: Line = [];
  let used = 0;
  for (const { x, text, color, bold } of tags) {
    if (x > used) line.push({ text: " ".repeat(x - used) });
    line.push({ text, color, ...(bold ? { bold } : {}) });
    used = x + widthOf(text);
  }
  return line;
}
/** A title without its unit note, such as "(USD, log scale)". */
const shortTitle = (title: string) => clean(title).replace(/\s*\([^()]*\)\s*$/, "");
/** The whole title, else the short one. Undefined when neither fits. */
const wholeTitle = (title: string, room: number): string | undefined =>
  [clean(title), shortTitle(title)].find((text) => text && widthOf(text) <= room);
/** As `wholeTitle`, with cut words when there is room for more than a stub. */
function fitTitle(title: string, room: number): string | undefined {
  const short = shortTitle(title);
  return wholeTitle(title, room) ?? (short && room >= 8 ? ellipsis(short, room) : undefined);
}

export function scatterView(model: Plot, width: number, height: number): Block {
  const points = model.lines.flatMap((line) => line.points);
  // The gutter also holds every crosshair value, so the plot does not move with the cursor.
  const gutter = Math.min(
    Math.max(1, Math.floor(width / 4)),
    Math.max(
      1,
      ...model.y.ticks.map((tick) => widthOf(clean(tick.label))),
      ...points.map((point) => widthOf(clean(point.yText))),
    ),
  );
  const left = gutter + 1;
  const names = model.names ?? "column";
  const marks =
    model.shapes === false
      ? new Map<PlotLine, string>()
      : marksFor(model.quiet ? model.lines.filter((l) => l.labelOpacity >= DIM) : model.lines);
  const prefix = marks.size ? 2 : 1;
  const longest = Math.max(0, ...model.lines.map((line) => widthOf(clean(line.name))));
  const share = Math.floor(width * LABEL_SHARE);
  const fitsPlot = (size: number) => width - left - LEADER_CELLS - size >= MIN_PLOT;
  const titleWidth = widthOf(shortTitle(model.x.title));
  // The column also holds the x title under the labels, when the plot stays wide enough.
  const labelWidth =
    model.labels && longest && names !== "beside"
      ? ([Math.max(longest + prefix, titleWidth), longest + prefix]
          .map((size) => Math.min(share, size))
          .find(fitsPlot) ?? 0)
      : 0;
  const leader = labelWidth ? LEADER_CELLS : 0;
  const columns = Math.max(1, width - left - leader - labelWidth);
  // Without room under the labels the x title gets a row, if the height allows.
  const underLabels = labelWidth > 0 && titleWidth <= labelWidth;
  const titleRow = !underLabels && height >= TITLE_ROW_HEIGHT ? 1 : 0;
  const rows = Math.max(1, height - 2 - titleRow);

  const xDots = axisDots(model.x, columns * 2, model.log);
  const yDots = axisDots(model.y, rows * 4, false);
  const at = (x: number, y: number): Dot => [xDots(x), rows * 4 - 1 - yDots(y)];

  const has = (line: PlotLine, id?: string) => line.points.some((point) => point.id === id);
  const marked = (id?: string) => id !== undefined && Boolean(model.marked?.has(id));
  const entries = model.lines.map((line, order): Entry => {
    const pinned = has(line, model.pinned);
    const cursor = has(line, model.cursor) && model.cursor !== model.pinned;
    const compared = pinned || line.points.some((point) => marked(point.id));
    return {
      line,
      order,
      mark: marks.get(line),
      state: cursor
        ? marked(model.cursor)
          ? MARKED_CURSOR
          : CURSOR
        : compared
          ? PINNED
          : line.strong
            ? "▌"
            : " ",
      rank: cursor ? 0 : compared ? 1 : line.strong ? 2 : 3,
    };
  });
  const chosen = entries.toSorted((a, b) => a.rank - b.rank || a.order - b.order);

  const grid = Array.from({ length: rows }, () =>
    Array.from({ length: columns + leader }, (): Cell => ({ layer: 0, dots: 0, glyph: "" })),
  );
  // A tick outside its axis has no true position, so it is not drawn at an edge.
  const inside = (axis: Axis) =>
    axis.ticks.filter((tick) => tick.value >= axis.low && tick.value <= axis.high);
  const ticks = yLabels(inside(model.y), (value) => row(at(0, value)[1]));
  for (const y of ticks.keys())
    for (let x = 0; x < columns; x += 2) drawGlyph(grid[y]?.[x], LAYER.grid, "rule", "·");

  const labeled = labelWidth ? chosen.slice(0, rows).toSorted((a, b) => a.order - b.order) : [];
  const best = (line: PlotLine) => line.points[line.best] ?? line.points[0];
  const placed = labelRows(
    labeled.map(({ line }) => row(at(0, best(line)?.y ?? 0)[1])),
    rows,
  );
  for (const [i, { line }] of labeled.entries()) {
    const point = best(line);
    if (!point) continue;
    const [x, y] = at(point.x, point.y);
    const end = (columns + leader) * 2 - 1;
    const path: Dot[] = [
      [Math.min(end, x + 3), y],
      [end, (placed[i] ?? 0) * 4 + 1.5],
    ];
    drawPath(grid, path, LAYER.leader, "rule");
  }

  // The pin and the cursor on one variant draw once, as the pin.
  const targets = [model.pinned, model.cursor === model.pinned ? undefined : model.cursor];
  const target = (id?: string) => {
    for (const line of model.lines)
      for (const point of line.points) if (point.id === id) return { line, point };
  };
  for (const [i, id] of targets.entries()) {
    const found = target(id);
    if (!found || model.quiet) continue;
    drawCrosshair(grid, at(found.point.x, found.point.y), columns, found.line.color, i === 0);
  }

  // Better lines draw last, so they keep a shared cell.
  const drawLine = (line: PlotLine, gray = false) => {
    const dim = line.opacity < DIM;
    if (dim && model.quiet) return;
    const layer = dim ? LAYER.dimLine : line.strong ? LAYER.strongLine : LAYER.line;
    const ink: Ink = gray || (dim && line.opacity < FAINT) ? "rule" : dim ? "muted" : line.color;
    const path = line.points.map((point) => at(point.x, point.y));
    drawPath(grid, path, layer, ink, line.deprecated ? DEPRECATED_DASH : undefined);
  };
  for (const { line } of entries.toReversed()) drawLine(line);
  drawPath(
    grid,
    model.frontier.map((point) => at(point.x, point.y)),
    LAYER.frontier,
    "strong",
    model.quiet ? undefined : FRONTIER_DASH,
    !model.quiet,
  );

  // The names of bare lines can differ only at their end, where the host is.
  const cut = model.bare ? middleEllipsis : ellipsis;
  const layerOf = (line: PlotLine, point: ScatterPoint) => {
    if (point.id === model.pinned) return LAYER.pinned;
    if (point.id === model.cursor) return LAYER.cursor;
    if (marked(point.id)) return LAYER.pinned;
    if (point.opacity < DIM) return LAYER.dimPoint;
    return line.strong ? LAYER.strongPoint : LAYER.point;
  };
  const dots = entries
    .toReversed()
    .flatMap(({ line, mark }) =>
      line.points.map((point) => ({ line, mark, point, layer: layerOf(line, point) })),
    )
    .toSorted(
      (a, b) => a.layer - b.layer || Number(a.point.onFrontier) - Number(b.point.onFrontier),
    );
  for (const { line, mark, point, layer } of dots) {
    const [x, y] = at(point.x, point.y);
    const cell = grid[row(y)]?.[column(x)];
    const picked = layer >= LAYER.pinned;
    if (model.bare && !picked && point !== line.points[line.best]) continue;
    const glyph =
      layer === LAYER.cursor
        ? marked(point.id)
          ? MARKED_CURSOR
          : CURSOR
        : layer === LAYER.pinned
          ? PINNED
          : (mark ?? (line.strong || names !== "column" ? "●" : "•"));
    const ink: Ink = layer === LAYER.dimPoint ? "muted" : line.color;
    drawGlyph(cell, layer, ink, glyph, picked || line.strong || point.onFrontier);
    if (cell?.layer === layer) cell.owner = point.id;
  }

  const labelsOf =
    names !== "column" && model.labels
      ? callouts(grid, wantedLabels(chosen, model), at, names === "beside")
      : [];
  const read = new Set(labelsOf.map((label) => label.family));
  const unnamed = new Set(
    model.lines.flatMap(({ family, labelOpacity }) =>
      labelOpacity < DIM || (names === "beside" && model.labels && !read.has(family))
        ? [family]
        : [],
    ),
  );
  // A color and a shape that no name explains would only be noise.
  if (model.quiet) {
    const gray = new Set(
      model.lines.flatMap(({ family, points }) =>
        unnamed.has(family) ? points.map((point) => point.id) : [],
      ),
    );
    for (const cell of grid.flat())
      if (cell.owner !== undefined && cell.layer < LAYER.pinned && gray.has(cell.owner))
        Object.assign(cell, { glyph: "•", ink: "muted" });
    const [nameless = [], named = []] = [true, false].map((state) =>
      entries.toReversed().filter(({ line }) => unnamed.has(line.family) === state),
    );
    // The lines with a name draw again, so they keep the cells that they share.
    if (nameless.length) {
      for (const { line } of nameless) drawLine(line, true);
      for (const { line } of named) drawLine(line);
    }
  }

  // Crosshair values replace tick labels, the cursor first, while two ticks stay readable.
  const yText = new Map(
    [...ticks].map(([y, text]): [number, Part] => [y, { text, color: "muted" }]),
  );
  const shown: Tag[] = [];
  let kept = ticks.size;
  const taken = new Set<number>();
  for (const id of targets.toReversed()) {
    const found = target(id);
    if (!found) continue;
    const { line, point } = found;
    const [x, y] = at(point.x, point.y);
    const style = { color: line.color, bold: true };
    shown.push({ text: clean(point.xText), center: left + column(x), priority: -1, ...style });
    const replaced = ticks.has(row(y)) && !taken.has(row(y));
    if (taken.has(row(y)) || (replaced && kept <= Math.min(2, ticks.size))) continue;
    if (replaced) kept -= 1;
    taken.add(row(y));
    yText.set(row(y), { text: clean(point.yText), ...style });
  }

  const xTicks = inside(model.x).map(
    (tick, i): Tag => ({
      text: clean(tick.label),
      center: left + column(xDots(tick.value)),
      priority: tickPriority(tick, i, model.log),
      color: "muted",
    }),
  );
  const end = left + columns + (leader ? leader - 1 : 0);
  const axis = rowOfTags(axisTags(xTicks, shown, end));

  const hits: Hit[] = [];
  const top = model.top?.(unnamed) ?? { title: model.y.title, note: model.note };
  const yTitle = fitTitle(top.title, width - 1) ?? ellipsis(top.title, width - 1);
  const title: Line = [{ text: ` ${yTitle}`, color: "strong", bold: true }];
  let xTitleRow: Line | undefined;
  /** The x title, when neither the tick row nor its own row takes it. */
  let spare: string | undefined;
  if (titleRow) {
    const text = fitTitle(model.x.title, width - left) ?? "";
    const indent = left + Math.max(0, Math.floor((columns - widthOf(text)) / 2));
    xTitleRow = [
      { text: " ".repeat(Math.max(0, Math.min(indent, width - widthOf(text)))) },
      { text, color: "strong" },
    ];
  } else {
    const beside = wholeTitle(model.x.title, width - lineWidth(axis) - 1);
    if (beside) {
      // Aligned with the labels, or from further left when the title is wider.
      const start = Math.min(left + columns + leader + 1, width - widthOf(beside));
      axis.push({ text: " ".repeat(start - lineWidth(axis)) }, { text: beside, color: "strong" });
    } else spare = model.x.title;
  }

  // Without a label column the chosen lines name themselves on the first line.
  const named: { part: Part; family: string }[] = [];
  let free = width - lineWidth(title);
  const note = top.note && free > TITLE_LABEL + 2 ? ellipsis(top.note, free - 2) : undefined;
  if (note) free -= widthOf(note) + 2;
  if (!labelWidth && model.labels && names !== "beside")
    for (const entry of chosen) {
      if (entry.rank === 3) break;
      const part = labelPart(entry, marks.size > 0, width);
      part.text = part.text.trimEnd();
      // The first name is cut to fit. A later line never takes the place of an earlier one.
      if (!named.length && free > TITLE_LABEL) part.text = ellipsis(part.text, free - 1);
      if (widthOf(part.text) + 1 > free) break;
      named.push({ part, family: entry.line.family });
      free -= widthOf(part.text) + 1;
    }
  // The names and then the x title go to the right end of the first line.
  const extra = spare ? wholeTitle(spare, free - 2) : undefined;
  if (extra) free -= widthOf(extra) + 2;
  if (named.length || extra || note) title.push({ text: " ".repeat(Math.max(0, free)) });
  if (extra) title.push({ text: "  " }, { text: extra, color: "strong" });
  for (const { part, family } of named) {
    title.push({ text: " " });
    const x = lineWidth(title);
    hits.push({ x, y: 0, width: widthOf(part.text), action: { type: "family", family } });
    title.push(part);
  }
  if (note) title.push({ text: "  " }, { text: note, color: "muted" });

  const plot = grid.map((cells, y): Line => {
    const tick = yText.get(y) ?? { text: "" };
    const i = placed.indexOf(y);
    const entry = i < 0 ? undefined : labeled[i];
    if (entry)
      hits.push({
        x: left + columns + leader,
        y: y + 1,
        width: labelWidth,
        action: { type: "family", family: entry.line.family },
      });
    const body: Line = [];
    let from = 0;
    for (const label of labelsOf.filter((item) => item.y === y).sort((a, b) => a.x - b.x)) {
      body.push(...runs(cells.slice(from, label.x)), label.part);
      from = label.x + label.width;
    }
    body.push(...runs(cells.slice(from)));
    return [
      { ...tick, text: `${fit(ellipsis(tick.text, gutter), gutter, true)} ` },
      ...body,
      ...(entry ? [labelPart(entry, marks.size > 0, labelWidth, cut)] : []),
    ];
  });

  // A point takes its own cell and one on each side that no other point holds.
  const owners = grid.flatMap((cells, y) =>
    cells.flatMap(({ owner, layer }, x) => (owner === undefined ? [] : [{ owner, layer, x, y }])),
  );
  for (const { owner, x, y } of owners.toSorted((a, b) => a.layer - b.layer)) {
    const open = (at: number) => grid[y]?.[at] !== undefined && grid[y]?.[at]?.owner === undefined;
    const from = open(x - 1) ? x - 1 : x;
    const to = open(x + 1) ? x + 2 : x + 1;
    hits.push({ x: left + from, y: y + 1, width: to - from, action: { type: "point", id: owner } });
  }
  // A label covers what is under it, also the free cells beside a point.
  for (const { x, y, width: size, id } of labelsOf)
    hits.push({ x: left + x, y: y + 1, width: size, action: { type: "point", id } });

  const lines = [title, ...plot, axis, ...(xTitleRow ? [xTitleRow] : [])];
  return {
    lines: Array.from({ length: height }, (_, y) => clip(lines[y] ?? [], width)),
    hits: hits.filter((hit) => hit.y < height && hit.x + hit.width <= width),
  };
}
