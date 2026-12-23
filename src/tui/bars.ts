// Effort bars of the Slopalytics benchmarks: one bar per effort, or one row per model.
import type { Bar, BarGroup, BarModel } from "../slop/types.ts";
import { clean, ellipsis, filterTail, fit, meterCells, widthOf } from "./layout.ts";
import {
  type Block,
  clip,
  type Hit,
  type Line,
  lineWidth,
  type Part,
  pad,
  scrollbar,
} from "./text.ts";
import type { Ink } from "./theme.ts";

type State = "cursor" | "pinned" | "plain";
/** Row and value marks. The cursor uses the app's mark for the chosen row. */
const MARKS: Record<State, string> = { cursor: "▌", pinned: "◆", plain: " " };
/** On a track a mark takes the place of the effort letter. The scatter uses the same two. */
const DOTS: Record<Exclude<State, "plain">, string> = { cursor: "✚", pinned: "◆" };
/** A bar or dot with less opacity than this is dim. */
const DIM = 0.4;
const NAME_MAX = 20;
/** Narrowest tracks that still separate the efforts, beside value columns or a range. */
const COLUMN_TRACK = 16;
const RANGE_TRACK = 12;

type Target = Omit<Hit, "y">;
/** A rendered row before it has a position. */
interface Row {
  line: Line;
  hits: Target[];
  /** The row holds the cursor. */
  chosen: boolean;
}
/** Cells of a row with one bar. `span` cells stand for the top of the value axis. */
interface BarLayout {
  width: number;
  name: number;
  effort: number;
  span: number;
}
/** Cells of a row with one model. */
interface ModelLayout {
  width: number;
  name: number;
  /** Value columns by effort, else one column with the range or the largest value. */
  efforts: Bar[] | undefined;
  range: boolean;
  value: number;
  track: number;
  /** Cells kept free after the last position for a two-letter effort. */
  reserve: number;
}
interface Tag {
  text: string;
  x: number;
  priority: number;
}

/** Block shade of an effort. The site fades weaker efforts, which a cell cannot do. */
const shade = (strength: number) => (strength >= 0.9 ? "█" : strength >= 0.8 ? "▓" : "▒");
const widest = (values: string[]) => Math.max(0, ...values.map((value) => widthOf(clean(value))));
/** The pin and the cursor on one bar show as the pin. */
const stateOf = (model: BarModel, bar: Bar): State =>
  bar.id === model.pinned ? "pinned" : bar.id === model.cursor ? "cursor" : "plain";
/** The mark of a model row, which can hold both the cursor and the pin. */
function groupState(model: BarModel, group: BarGroup): State {
  const states = group.bars.map((bar) => stateOf(model, bar));
  return states.includes("cursor") ? "cursor" : states.includes("pinned") ? "pinned" : "plain";
}
const holdsCursor = (model: BarModel, bars: Bar[]) => bars.some((bar) => bar.id === model.cursor);
/** The bar that a model row names: the cursor's, else the pinned one. */
const pickedBar = (model: BarModel, group: BarGroup) =>
  group.bars.find((bar) => bar.id === model.cursor) ??
  group.bars.find((bar) => bar.id === model.pinned);
const extreme = (bars: Bar[], sign: 1 | -1) =>
  bars.reduce((best, bar) => ((bar.value - best.value) * sign > 0 ? bar : best));
function rangeText({ bars }: BarGroup): string {
  const low = extreme(bars, -1);
  const high = extreme(bars, 1);
  return low === high ? clean(high.text) : `${clean(low.text)}–${clean(high.text)}`;
}
const pickedText = (bar: Bar) => `${MARKS.cursor}${clean(bar.short)} ${clean(bar.text)}`;

/** Cut names to `width`. Names that would then look alike keep their end too. */
function shortNames(groups: BarGroup[], width: number): Map<BarGroup, string> {
  const cut = groups.map((group) => ellipsis(group.name, width));
  const head = Math.ceil((width - 1) / 2);
  return new Map(
    groups.map((group, i) => {
      const alike = groups.some((other, j) => other.name !== group.name && cut[j] === cut[i]);
      const both = () =>
        `${fit(group.name, head).trimEnd()}${filterTail(clean(group.name), width - head)}`;
      return [group, alike ? both() : (cut[i] ?? "")];
    }),
  );
}

function nameCell(group: BarGroup, label: string, width: number, chosen: boolean): Part {
  const dim = group.bars.every((bar) => bar.opacity < DIM);
  return { text: fit(label, width), color: dim ? "muted" : group.color, bold: chosen };
}

function barRow(
  model: BarModel,
  group: BarGroup,
  bar: Bar,
  label: string,
  { width, name, effort, span }: BarLayout,
): Row {
  const state = stateOf(model, bar);
  const dim = bar.opacity < DIM;
  const picked = state !== "plain";
  const length = meterCells(model.high > 0 ? bar.value / model.high : 0, span);
  const named = label !== "";
  const line: Line = [
    { text: MARKS[state], color: "strong" },
    nameCell(group, label, name, holdsCursor(model, [bar])),
    { text: fit(bar.short, effort), color: dim ? "muted" : "text", bold: picked },
    { text: shade(bar.strength).repeat(length), color: dim ? "muted" : group.color },
    {
      text: `${length ? " " : ""}${clean(bar.text)}`,
      color: dim ? "muted" : picked ? "strong" : "text",
      bold: picked,
    },
  ];
  const start = named ? 1 + name : 0;
  const hits: Target[] = [
    { x: start, width: width - start, action: { type: "point", id: bar.id } },
  ];
  if (named) hits.push({ x: 0, width: 1 + name, action: { type: "family", family: group.family } });
  return { line, hits, chosen: holdsCursor(model, [bar]) };
}

/** Cells from the start of a track. The site ends this axis at the largest value. */
const position = (model: BarModel, value: number, { track, reserve }: ModelLayout) =>
  Math.round(
    Math.max(0, Math.min(1, model.max > 0 ? value / model.max : 0)) *
      Math.max(0, track - 1 - reserve),
  );

/** A line from the lowest to the highest effort with one mark per effort. */
function trackCells(model: BarModel, group: BarGroup, layout: ModelLayout) {
  const cells: Part[] = Array.from({ length: layout.track }, () => ({ text: " " }));
  const at = (bar: Bar) => position(model, bar.value, layout);
  const high = Math.min(at(extreme(group.bars, 1)), layout.track - 1);
  for (let x = at(extreme(group.bars, -1)); x <= high; x += 1)
    cells[x] = { text: "─", color: "rule" };
  // The cursor, the pin, then the higher effort keep a shared cell. No mark shows in part.
  const rank = { plain: 0, pinned: 1, cursor: 2 };
  const order = group.bars
    .map((bar, i) => ({ bar, i, state: stateOf(model, bar) }))
    .sort((a, b) => rank[b.state] - rank[a.state] || b.i - a.i);
  const taken = new Set<number>();
  const marks: { bar: Bar; x: number; size: number }[] = [];
  for (const { bar, state } of order) {
    const glyph = state === "plain" ? clean(bar.short) : DOTS[state];
    const size = Math.max(1, widthOf(glyph));
    const x = Math.max(0, Math.min(at(bar), layout.track - size));
    const span = Array.from({ length: size }, (_, i) => x + i);
    if (size > layout.track || span.some((cell) => taken.has(cell))) continue;
    for (const cell of span) {
      taken.add(cell);
      cells[cell] = { text: "" };
    }
    const color: Ink = bar.opacity < DIM ? "muted" : group.color;
    cells[x] = { text: glyph, color, ...(state === "plain" ? {} : { bold: true }) };
    marks.push({ bar, x, size });
  }
  // A mark takes one free cell on each side. The first marks come last, so they win.
  const hits = marks.toReversed().map(({ bar, x, size }): Target => {
    const from = x > 0 && !taken.has(x - 1) ? x - 1 : x;
    const to = x + size < layout.track && !taken.has(x + size) ? x + size + 1 : x + size;
    return { x: from, width: to - from, action: { type: "point", id: bar.id } };
  });
  return { line: cells.filter((part) => part.text), hits };
}

function modelRow(model: BarModel, group: BarGroup, label: string, layout: ModelLayout): Row {
  const { name, efforts, value } = layout;
  const chosen = holdsCursor(model, group.bars);
  const line: Line = [
    { text: MARKS[groupState(model, group)], color: "strong" },
    nameCell(group, label, name, chosen),
  ];
  const hits: Target[] = [
    { x: 0, width: 1 + name, action: { type: "family", family: group.family } },
  ];
  let x = 1 + name;
  const column = (text: string, bar: Bar | undefined, part: Omit<Part, "text">) => {
    line.push({ ...part, text: fit(text, value, true) });
    if (bar) hits.push({ x, width: value, action: { type: "point", id: bar.id } });
    x += value;
  };
  const style = (bar: Bar, state: State): Omit<Part, "text"> => ({
    color: bar.opacity < DIM ? "muted" : state === "plain" ? "text" : "strong",
    bold: state !== "plain",
  });
  if (efforts)
    for (const { effort } of efforts) {
      const bar = group.bars.find((item) => item.effort === effort);
      if (!bar) column("-", undefined, { color: "muted" });
      else {
        const state = stateOf(model, bar);
        column(`${MARKS[state]}${clean(bar.text)}`, bar, style(bar, state));
      }
    }
  else {
    const bar = pickedBar(model, group);
    if (bar) {
      const state = stateOf(model, bar);
      const text = `${MARKS[state]}${clean(bar.short)} ${clean(bar.text)}`;
      column(text, bar, style(bar, state));
    } else {
      const top = extreme(group.bars, 1);
      if (layout.range) column(rangeText(group), undefined, { color: "text" });
      else column(clean(top.text), top, style(top, "plain"));
    }
  }
  const track = trackCells(model, group, layout);
  line.push({ text: " " }, ...track.line);
  hits.push(...track.hits.map((hit) => ({ ...hit, x: hit.x + x + 1 })));
  return { line, hits, chosen };
}

/** Axis labels between `from` and `to`. A label that would touch an earlier one is left out. */
export function axisLine(left: Line, tags: Tag[], from: number, to: number): Line {
  const placed: Tag[] = [];
  for (const tag of tags.toSorted((a, b) => a.priority - b.priority)) {
    const size = widthOf(tag.text);
    const x = Math.max(from, Math.min(tag.x, to - size));
    const free = placed.every(
      (other) =>
        other.text !== tag.text && (x > other.x + widthOf(other.text) || other.x > x + size),
    );
    if (size && x + size <= to && free) placed.push({ ...tag, x });
  }
  const line = [...left];
  let used = lineWidth(left);
  for (const { x, text } of placed.toSorted((a, b) => a.x - b.x)) {
    line.push({ text: " ".repeat(Math.max(0, x - used)) }, { text, color: "muted" });
    used = x + widthOf(text);
  }
  return line;
}
const unitPart = (unit: string, width: number): Part => ({
  text: ` ${ellipsis(unit, width - 1)}`,
  color: "strong",
  bold: true,
});

function barLayout(model: BarModel, width: number, name: number): BarLayout {
  const bars = model.groups.flatMap((group) => group.bars);
  const effort = widest(bars.map((bar) => bar.short)) + 1;
  const room = width - 1 - name - effort;
  // Every bar keeps room for its value, so the axis ends before the right edge.
  const span = Math.max(1, room - widest(bars.map((bar) => bar.text)) - 1);
  return { width, name, effort, span };
}
/** The ticks of rows with one bar, after `left` when it reaches past the start of the bars. */
function barAxis(model: BarModel, { width, name, effort, span }: BarLayout, left: Line): Line {
  const start = 1 + name + effort;
  const tags = model.ticks
    .filter((tick) => tick.value >= 0 && tick.value <= model.high && model.high > 0)
    .map((tick, i) => {
      const text = clean(tick.label);
      const center = start + Math.round((tick.value / model.high) * span);
      return { text, x: center - Math.floor(widthOf(text) / 2), priority: i };
    });
  return axisLine(left, tags, Math.max(start, lineWidth(left) + 1), width);
}

/** Value columns when they leave a track, else the range, else the largest value. */
function modelLayout(model: BarModel, width: number, name: number): ModelLayout {
  const bars = model.groups.flatMap((group) => group.bars);
  const reserve = Math.max(0, widest(bars.map((bar) => bar.short)) - 1);
  const efforts = [...new Map(bars.map((bar) => [bar.effort, bar])).values()].sort(
    (a, b) => a.strength - b.strength,
  );
  // A column is a gap, a mark and the value.
  const column = Math.max(
    widest(bars.map((bar) => bar.text)) + 2,
    widest(efforts.map((bar) => bar.short)) + 1,
  );
  const wide = Math.max(name, widthOf(clean(model.unit)) + 1);
  const columnTrack = width - 1 - wide - column * efforts.length - 1;
  if (columnTrack >= COLUMN_TRACK)
    return {
      width,
      name: wide,
      efforts,
      range: false,
      value: column,
      track: columnTrack,
      reserve,
    };
  const picked = widest(bars.map(pickedText));
  const range = Math.max(picked, widest(model.groups.map(rangeText))) + 1;
  const rangeTrack = width - 1 - name - range - 1;
  if (rangeTrack >= RANGE_TRACK)
    return {
      width,
      name,
      efforts: undefined,
      range: true,
      value: range,
      track: rangeTrack,
      reserve,
    };
  const value = picked + 1;
  const track = Math.max(0, width - 1 - name - value - 1);
  return { width, name, efforts: undefined, range: false, value, track, reserve };
}
function modelHeader(model: BarModel, layout: ModelLayout): Line {
  const { width, name, efforts, value, track } = layout;
  const columns = efforts ? efforts.length * value : value;
  const start = 1 + name + columns + 1;
  const unit = unitPart(model.unit, efforts ? name : width);
  const left: Line = [unit];
  if (efforts) {
    left.push({ text: " ".repeat(Math.max(0, 1 + name - widthOf(unit.text))) });
    for (const bar of efforts) left.push({ text: fit(bar.short, value, true), color: "muted" });
  }
  // The largest value ends the axis. The site has no tick there, so its own text labels it.
  const top = model.groups.flatMap((group) => group.bars);
  const end = top.length ? clean(extreme(top, 1).text) : "";
  const tags = model.ticks
    .filter((tick) => tick.value >= 0 && tick.value <= model.max)
    .map((tick, i) => {
      const text = clean(tick.label);
      const center = start + position(model, tick.value, layout);
      return { text, x: center - Math.floor(widthOf(text) / 2), priority: i };
    });
  const last = start + position(model, model.max, layout) + layout.reserve + 1;
  tags.push({ text: end, x: last - widthOf(end), priority: -1 });
  const from = Math.max(start, lineWidth(left) + (efforts ? 0 : 1));
  return axisLine(left, tags, from, Math.min(width, start + track));
}

/** The focus is the cursor, else the pin, else the first bar. */
function focusOf(model: BarModel): { group: number; bar: number } {
  for (const id of [model.cursor, model.pinned])
    for (const [group, { bars }] of model.groups.entries()) {
      const bar = bars.findIndex((item) => item.id === id);
      if (bar >= 0) return { group, bar };
    }
  return { group: 0, bar: 0 };
}
/** First row in view: the whole focused model when it fits, else its focused row. */
function windowOf(
  first: number,
  size: number,
  focus: number,
  total: number,
  capacity: number,
): number {
  const start =
    size <= capacity
      ? first - Math.floor((capacity - size) / 2)
      : Math.max(first, Math.min(first + size - capacity, focus - Math.floor(capacity / 2)));
  return Math.max(0, Math.min(total - capacity, start));
}

/**
 * One row per effort when every bar fits. Else one row per model, which shows all models in
 * fewer rows, and below it the bars of the cursor's and the pinned model when they fit too.
 */
export function barView(model: BarModel, width: number, height: number): Block {
  const bars = model.groups.reduce((sum, group) => sum + group.bars.length, 0);
  // With one bar per model a row per model is not shorter, so the bars stay.
  const perModel = bars + 1 > height && model.groups.length < bars;
  const total = perModel ? model.groups.length : bars;
  const capacity = Math.max(0, height - 1);
  const scrolls = total > capacity;
  const rowWidth = width - (scrolls ? 1 : 0);
  const longest = widest(model.groups.map((group) => group.name));
  const name = Math.min(NAME_MAX, Math.max(8, Math.floor(width * 0.3)), longest) + 1;
  const focus = focusOf(model);
  const before = model.groups.slice(0, focus.group);
  const first = before.reduce((sum, group) => sum + group.bars.length, 0);
  const size = model.groups[focus.group]?.bars.length ?? 0;
  const start = perModel
    ? windowOf(focus.group, 1, focus.group, total, capacity)
    : windowOf(first, size, first + focus.bar, total, capacity);

  let header: Line;
  let rows: Row[];
  if (perModel) {
    const layout = modelLayout(model, rowWidth, name);
    const labels = shortNames(model.groups, layout.name - 1);
    header = modelHeader(model, layout);
    rows = model.groups
      .slice(start, start + capacity)
      .map((group) => modelRow(model, group, labels.get(group) ?? "", layout));
    // The site opens a row into one line per effort. Spare rows do the same here.
    const open = [model.cursor, model.pinned].flatMap(
      (id) => model.groups.find((group) => group.bars.some((bar) => bar.id === id)) ?? [],
    );
    const opened = barLayout(model, rowWidth, name);
    const openedNames = shortNames(model.groups, opened.name - 1);
    // These bars have their own scale, so the first gap row carries its ticks.
    let gap = barAxis(model, opened, []);
    for (const group of new Set(open)) {
      // A single effort says nothing that its model row does not.
      if (group.bars.length < 2 || rows.length + 1 + group.bars.length > capacity) continue;
      rows.push({ line: gap, hits: [], chosen: false });
      gap = [];
      rows.push(
        ...group.bars.map((bar, i) =>
          barRow(model, group, bar, i ? "" : (openedNames.get(group) ?? ""), opened),
        ),
      );
    }
  } else {
    const layout = barLayout(model, rowWidth, name);
    const labels = shortNames(model.groups, layout.name - 1);
    header = barAxis(model, layout, [unitPart(model.unit, layout.width)]);
    const all = model.groups.flatMap((group) => group.bars.map((bar, i) => ({ group, bar, i })));
    // A model that starts above the view names itself again on the first row.
    rows = all
      .slice(start, start + capacity)
      .map(({ group, bar, i }, y) =>
        barRow(model, group, bar, i && y ? "" : (labels.get(group) ?? ""), layout),
      );
  }

  const bar = scrollbar(total, capacity, capacity, start);
  const lines = Array.from({ length: height }, (_, y): Line => {
    if (!y) return clip(header, width);
    const row = rows[y - 1];
    const line = pad(row?.line ?? [], rowWidth, row?.chosen ? "selected" : undefined);
    const thumb = bar[y - 1];
    return thumb ? [...line, thumb] : line;
  });
  // The shared scrollbar has no targets here: its action selects a row of a ranking list.
  const hits = rows.flatMap((row, i) =>
    row.hits
      .map((hit) => ({ ...hit, y: i + 1, width: Math.min(hit.width, rowWidth - hit.x) }))
      .filter((hit) => hit.width > 0 && hit.y < height),
  );
  return { lines, hits };
}
