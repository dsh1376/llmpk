/**
 * The Usage section of Slopalytics: head to head, models and harnesses. Small sizes keep the
 * chart and drop detail around it. The caller draws the line above that names the chart.
 */
import type { BalanceModel, RankRow, ShareModel, UsageModel } from "../slop/types.ts";
import { type ChartKind, type Layer, shareChart } from "./areachart.ts";
import { EMPTY_SQUARE, ellipsis, fit, meterCells, SQUARE, widthOf, wrap } from "./layout.ts";
import { windowStart } from "./state.ts";
import {
  type Block,
  cell,
  clip,
  type Line,
  lineWidth,
  type Part,
  pad,
  shift,
  spread,
} from "./text.ts";
import type { Ink } from "./theme.ts";

/** Legend letters in stacking order. */
const KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** From this width the ranking stands beside the chart. */
const SIDE_WIDTH = 100;
const PANEL_MIN = 46;
const PANEL_MAX = 66;
const PANEL_SHARE = 0.42;
/** Two plot rows and the axis. */
const CHART_MIN = 3;
/** Above this a stacked chart gives its lines to the ranking and the stats. */
const CHART_IDEAL = 16;
const BAR_MIN = 6;
const BAR_MAX = 20;

/** The choices of the user, without the ones that the data no longer has. */
interface Choice {
  focus?: string;
  day?: number;
  keys: Map<string, string>;
}
function choiceOf({ series, days, focus, day }: UsageModel): Choice {
  return {
    focus: series.some((item) => item.id === focus) ? focus : undefined,
    day: day !== undefined && days[day] !== undefined ? day : undefined,
    keys: new Map(series.map((item, i) => [item.id, KEYS[i] ?? "•"])),
  };
}
const dimmed = ({ focus }: Choice, id: string) => focus !== undefined && focus !== id;

const nothing: Block = { lines: [], hits: [] };
const blank = (count: number): Block => ({
  lines: Array.from({ length: Math.max(0, count) }, (): Line => []),
  hits: [],
});
const plain = (lines: Line[]): Block => ({ lines, hits: [] });
function stack(...blocks: Block[]): Block {
  const result: Block = { lines: [], hits: [] };
  for (const block of blocks) {
    result.hits.push(...shift(block.hits, 0, result.lines.length));
    result.lines.push(...block.lines);
  }
  return result;
}
function beside(left: Block, leftWidth: number, right: Block): Block {
  const x = leftWidth + 2;
  return {
    lines: Array.from({ length: Math.max(left.lines.length, right.lines.length) }, (_, y) => [
      ...pad(left.lines[y] ?? [], x),
      ...(right.lines[y] ?? []),
    ]),
    hits: [...left.hits, ...shift(right.hits, x, 0)],
  };
}

function chart(
  model: UsageModel,
  choice: Choice,
  kind: ChartKind,
  width: number,
  height: number,
): Block {
  if (model.empty) {
    const text = wrap(model.empty, Math.max(1, width - 4)).map(
      (line): Line => [{ text: `  ${line}`, color: "muted" }],
    );
    const above = Math.max(0, Math.floor((height - text.length) / 2));
    return plain([...blank(above).lines, ...text, ...blank(height).lines].slice(0, height));
  }
  const layers = model.series.map((series, i): Layer => {
    const dim = dimmed(choice, series.id);
    return {
      key: KEYS[i] ?? "•",
      ink: dim ? "rule" : series.color,
      on: dim ? "text" : "onTab",
      shares: series.shares,
      focused: series.id === choice.focus,
    };
  });
  // A pair marks its shown day also without an inspection, as the site does.
  const shown = kind === "pair" && model.kind === "balance" ? model.shown : -1;
  const guide = choice.day ?? (shown >= 0 ? shown : undefined);
  return shareChart(
    kind,
    { layers, observed: model.observed, labels: model.dayLabels, guide, day: choice.day },
    width,
    height,
  );
}

// ---------------------------------------------------------------- head to head

/** One score or the lead between a pair. A score has the id of its series. */
interface Slot {
  id?: string;
  lines: Line[];
}
type Align = "left" | "center" | "right";

/**
 * Lines of slots side by side: the first at the left, the last at the right and the others
 * between them. Undefined when they do not fit with two cells between neighbors.
 */
function columns(slots: Slot[], width: number): Block | undefined {
  const sizes = slots.map((slot) => Math.max(...slot.lines.map(lineWidth)));
  const last = slots.length - 1;
  if (sizes.reduce((sum, size) => sum + size, 2 * last) > width) return undefined;
  const starts = sizes.map((size, i) => Math.round((width - size) * (last ? i / last : 0)));
  for (let i = 1; i <= last; i++)
    starts[i] = Math.max(starts[i] ?? 0, (starts[i - 1] ?? 0) + (sizes[i - 1] ?? 0) + 2);
  // Pull the slots back that the first pass pushed past the right edge.
  for (let i = last; i >= 0; i--)
    starts[i] = Math.min(
      starts[i] ?? 0,
      i === last ? width - (sizes[i] ?? 0) : (starts[i + 1] ?? 0) - (sizes[i] ?? 0) - 2,
    );
  const block: Block = { lines: [], hits: [] };
  for (let y = 0; y < (slots[0]?.lines.length ?? 0); y++) {
    const line: Line = [];
    let used = 0;
    for (const [i, slot] of slots.entries()) {
      const parts = slot.lines[y] ?? [];
      const free = (sizes[i] ?? 0) - lineWidth(parts);
      const align: Align = i === 0 ? "left" : i === last ? "right" : "center";
      const x =
        (starts[i] ?? 0) + (align === "left" ? 0 : align === "right" ? free : Math.floor(free / 2));
      if (x > used) line.push({ text: " ".repeat(x - used) });
      line.push(...parts);
      used = x + lineWidth(parts);
      if (slot.id !== undefined)
        block.hits.push({
          x,
          y,
          width: lineWidth(parts),
          action: { type: "focus", id: slot.id },
        });
    }
    block.lines.push(line);
  }
  return block;
}

/**
 * Give short names their full length and let the long ones share the rest. Undefined when a
 * name would be left with less than `least` cells.
 */
function shortened(names: string[], room: number, least: number): string[] | undefined {
  const sizes = names.map(widthOf);
  let left = names.length;
  let free = room;
  const limits = new Map<number, number>();
  for (const [i, size] of [...sizes.entries()].toSorted((a, b) => a[1] - b[1])) {
    const limit = Math.min(size, Math.floor(free / left--));
    if (limit < Math.min(size, least)) return undefined;
    limits.set(i, limit);
    free -= limit;
  }
  return names.map((name, i) => ellipsis(name, limits.get(i) ?? 0));
}

/** A name keeps this much on a line that it shares with a share. */
const NAME_MIN = 6;

/**
 * The shares of the shown day, with the lead in the middle of a pair. The first form that fits
 * wins. A share is never cut: the lead gives way, then the names shorten, then they go.
 */
function scores(
  model: BalanceModel,
  choice: Choice,
  width: number,
  tall: boolean,
  maxLines: number,
): Block {
  const items = model.scores.map((score) => {
    const ink: Ink = dimmed(choice, score.id) ? "muted" : score.color;
    return {
      id: score.id,
      name: score.name,
      ink,
      key: { text: `${choice.keys.get(score.id) ?? " "} `, color: ink, bold: true } as Part,
      share: { text: score.share, color: ink, bold: true } as Part,
    };
  });
  const names = items.map((item) => item.name);
  const { lead } = model;
  const value: Part = {
    text: lead && lead.value !== "—" ? `${lead.value}pp` : (lead?.value ?? ""),
    color: "strong",
    bold: true,
  };
  const day: Part = { text: lead?.day ?? "", color: "muted" };
  const leader: Part = { text: lead?.leader ?? "", color: "muted" };
  const full: Line = [day, { text: "  " }, value, { text: " " }, leader];
  const short: Line = [value, { text: " " }, leader];

  /** Lay the scores out, with the lead between the two of a pair. */
  const laid = (lines: (item: number) => Line[], middle?: Line[]) => {
    const slots: Slot[] = items.map((item, i) => ({ id: item.id, lines: lines(i) }));
    if (lead && middle) slots.splice(1, 0, { lines: middle });
    return columns(slots, width);
  };
  /** One line, with names that leave `middle` its cells. */
  const oneLine = (middle: Line | undefined, least: number) => {
    const rest =
      items.reduce((sum, item) => sum + 3 + widthOf(item.share.text), 0) +
      2 * (items.length - 1) +
      (lead && middle ? lineWidth(middle) + 2 : 0);
    const texts = shortened(names, width - rest, least);
    return (
      texts &&
      laid((i) => {
        const { key, ink, share } = items[i] as (typeof items)[number];
        return [[key, { text: `${texts[i]} `, color: ink }, share]];
      }, middle && [middle])
    );
  };
  /** Names above the shares. */
  const twoLines = (least: number, middle?: Line[]) => {
    const texts = shortened(names, width - 2 * (items.length - 1) - 2 * items.length, least);
    return (
      texts &&
      laid((i) => {
        const { key, ink, share } = items[i] as (typeof items)[number];
        return [[key, { text: texts[i] ?? "", color: ink }], [share]];
      }, middle)
    );
  };
  const belowLead = (block: Block | undefined) =>
    block && lead ? stack(block, leadLine(lead, value, width)) : block;
  const bare = (middle?: Line) =>
    laid((i) => {
      const { key, share } = items[i] as (typeof items)[number];
      return [[key, share]];
    }, middle && [middle]);

  const roomy = maxLines >= 2;
  return (
    (tall && roomy ? twoLines(Number.POSITIVE_INFINITY, [[day], short]) : undefined) ??
    oneLine(full, Number.POSITIVE_INFINITY) ??
    oneLine(short, Number.POSITIVE_INFINITY) ??
    (lead && roomy ? belowLead(oneLine(undefined, NAME_MIN)) : undefined) ??
    oneLine([value], NAME_MIN) ??
    oneLine(undefined, NAME_MIN) ??
    (roomy ? twoLines(4, lead && [[value], []]) : undefined) ??
    (roomy ? twoLines(4) : undefined) ??
    bare([value]) ??
    bare() ??
    plain([items.flatMap((item) => [item.key, item.share, { text: " " }])])
  );
}
/** The lead on its own line. The day leaves first, then the value. */
function leadLine(lead: { day: string; leader: string }, value: Part, width: number): Block {
  const shown = value.text === "—" ? "" : value.text;
  const forms = [[lead.day, shown, lead.leader], [shown, lead.leader], [lead.leader]].map((parts) =>
    parts.filter(Boolean).join(" · "),
  );
  const text = forms.find((form) => widthOf(form) <= width) ?? ellipsis(lead.leader, width);
  const space = " ".repeat(Math.max(0, Math.floor((width - widthOf(text)) / 2)));
  return plain([[{ text: `${space}${text}`, color: "muted" }]]);
}

function balanceView(model: BalanceModel, width: number, height: number): Block {
  const choice = choiceOf(model);
  const caption =
    height >= 8 && model.caption
      ? plain([[{ text: ellipsis(model.caption, width), color: "muted" }]])
      : nothing;
  // The names of three harnesses need a second line already on a small screen.
  const scoreLines = height >= 8 || (height >= 5 && !model.pair) ? 2 : 1;
  const head = scores(model, choice, width, height >= 16, scoreLines);
  const gap = height >= 14 ? 1 : 0;
  const rest = height - head.lines.length - gap - caption.lines.length;
  return stack(
    head,
    blank(gap),
    chart(model, choice, model.pair ? "pair" : "area", width, rest),
    caption,
  );
}

// ---------------------------------------------------------- models, harnesses

/** Cells of the ranking columns. A column of zero cells is left out. */
function rankingColumns(rows: RankRow[], width: number) {
  const longest = (pick: (row: RankRow) => string, least: number) =>
    Math.max(least, ...rows.map((row) => widthOf(pick(row))));
  const rank = longest((row) => row.rank, 1);
  const share = longest((row) => row.share, 5);
  const wanted = longest((row) => row.name, 0);
  /** The gutter, the rank and the key, with their spaces. */
  const lead = rank + 4;
  let room = width - lead - share - 1;
  /** Take a column when the names keep `keep` cells beside it. */
  const take = (size: number, keep: number) => {
    if (!size || room - size - 1 < Math.min(wanted, keep)) return 0;
    room -= size + 1;
    return size;
  };
  const change = take(rows.some((row) => row.change) ? longest((row) => row.change, 6) : 0, 10);
  const turn = take(rows.some((row) => row.perTurn) ? longest((row) => row.perTurn, 8) : 0, 12);
  const meter = take(BAR_MIN, 16);
  const name = Math.max(0, Math.min(wanted, room));
  const bar = meter && Math.min(BAR_MAX, meter + room - name);
  return { rank, lead, name, bar, turn, share, change };
}

/** The ranking also is the legend of the chart. `count` rows keep the focused one in view. */
function ranking(
  model: ShareModel,
  choice: Choice,
  width: number,
  count: number,
  heading: boolean,
): Block {
  const rows = model.ranking;
  const size = rankingColumns(rows, width);
  const shown = Math.max(0, Math.min(rows.length, count));
  const at = rows.findIndex((row) => row.id === choice.focus);
  const start = windowStart(Math.max(0, at), rows.length, shown);
  const used =
    size.lead +
    size.name +
    [size.bar, size.turn, size.share, size.change].reduce((sum, n) => sum + (n ? n + 1 : 0), 0);
  const block: Block = { lines: [], hits: [] };
  if (heading) {
    const tally = shown < rows.length ? ` · ${shown} of ${rows.length}` : "";
    const room =
      used - [size.turn, size.share, size.change].reduce((s, n) => s + (n ? n + 1 : 0), 0);
    const title = widthOf(model.rankingTitle + tally) <= room ? model.rankingTitle + tally : "";
    const head = (text: string, cells: number): Line =>
      cells ? [{ text: ` ${fit(text, cells, true)}`, color: "muted" }] : [];
    block.lines.push([
      cell(title || model.rankingTitle, room, { color: "strong", bold: true }),
      ...head("Per turn", size.turn),
      ...head("Share", size.share),
      ...head("Change", size.change),
    ]);
  }
  for (const row of rows.slice(start, start + shown)) {
    const focused = row.id === choice.focus;
    const dim = dimmed(choice, row.id);
    const ink: Ink = dim ? "muted" : row.color;
    const filled = meterCells(row.ratio, size.bar);
    const value = (text: string, cells: number, style: Omit<Part, "text">): Line =>
      cells ? [{ text: " " }, cell(text, cells, style, true)] : [];
    const line: Line = [
      { text: focused ? "▌" : " ", color: "strong" },
      { text: `${fit(row.rank, size.rank, true)} `, color: "muted" },
      { text: `${choice.keys.get(row.id) ?? " "} `, color: ink, bold: true },
      cell(row.name, size.name, {
        color: dim ? "muted" : focused ? "strong" : "text",
        bold: focused,
      }),
      ...(size.bar
        ? [
            { text: " " },
            { text: SQUARE.repeat(filled), color: dim ? ("rule" as const) : row.color },
            { text: EMPTY_SQUARE.repeat(size.bar - filled), color: "rule" as const },
          ]
        : []),
      ...value(row.perTurn, size.turn, { color: dim ? "muted" : "text" }),
      ...value(row.share, size.share, { color: dim ? "muted" : "strong", bold: !dim }),
      ...value(row.change, size.change, { color: "muted" }),
    ];
    block.hits.push({
      x: 0,
      y: block.lines.length,
      width: used,
      action: { type: "focus", id: row.id },
    });
    block.lines.push(focused ? pad(line, used, "selected") : line);
  }
  return block;
}

/** Title, coverage and a grid of label and value pairs. */
function stats(model: ShareModel, width: number): Line[] {
  const { title, coverage, items } = model.stats;
  const note: Part = { text: coverage, color: "muted" };
  const name: Part = { text: ellipsis(title, width), color: "strong", bold: true };
  const head: Line[] =
    widthOf(title) + widthOf(coverage) + 2 <= width
      ? [spread([name], [note], width)]
      : [[name], ...wrap(coverage, width).map((text): Line => [{ ...note, text }])];
  const labels = Math.max(0, ...items.map(([label]) => widthOf(label)));
  const values = Math.max(0, ...items.map(([, value]) => widthOf(value)));
  const size = Math.min(width, labels + 1 + values);
  const across = Math.max(1, Math.min(items.length, Math.floor((width + 2) / (size + 2))));
  const gap = " ".repeat(Math.max(2, Math.min(4, Math.floor((width - across * size) / across))));
  const rows = Array.from(
    { length: Math.ceil(items.length / across) },
    (_, y): Line =>
      items
        .slice(y * across, (y + 1) * across)
        .flatMap(
          ([label, value], x): Line => [
            { text: x ? gap : "" },
            cell(label, size - values - 1, { color: "muted" }),
            { text: " " },
            cell(value, values, { color: "strong", bold: true }, true),
          ],
        ),
  );
  return [...head, ...rows];
}

function shareHeader(model: ShareModel, width: number, height: number): Line[] {
  if (height < 7) return [];
  const text: Part = { text: ellipsis(model.caption, width), color: "muted" };
  const range: Part = { text: ellipsis(model.range, width), color: "muted" };
  if (widthOf(model.caption) + widthOf(model.range) + 2 <= width)
    return [spread([text], [range], width)];
  return height >= 20 ? [[text], [range]] : [[text]];
}

/** The chart at the left, the ranking at the right, and the stats below the ranking or both. */
function wideShare(model: ShareModel, choice: Choice, width: number, height: number): Block {
  const panel = Math.max(PANEL_MIN, Math.min(PANEL_MAX, Math.round(width * PANEL_SHARE)));
  const left = width - panel - 2;
  const rows = model.ranking.length;
  const aside = stats(model, panel);
  if (height >= rows + 2 + aside.length)
    return beside(
      chart(model, choice, "area", left, height),
      left,
      stack(ranking(model, choice, panel, rows, true), blank(1), plain(aside)),
    );
  const below = stats(model, width);
  const room = height - below.length - 1;
  const main = room >= Math.max(rows + 1, 10) ? room : height;
  return stack(
    beside(
      chart(model, choice, "area", left, main),
      left,
      ranking(model, choice, panel, Math.min(rows, Math.max(1, main - 1)), main > 1),
    ),
    main < height ? stack(blank(1), plain(below)) : nothing,
  );
}

/** Chart, ranking and stats from top to bottom. The stats leave first, then ranking rows. */
function narrowShare(model: ShareModel, choice: Choice, width: number, height: number): Block {
  const rows = model.ranking.length;
  const below = stats(model, width);
  const ideal = Math.max(CHART_MIN, Math.min(CHART_IDEAL, Math.round(height / 2)));
  const full = height - (rows + 1) - (below.length + 1) - 1;
  if (full >= ideal)
    return stack(
      chart(model, choice, "area", width, full),
      blank(1),
      ranking(model, choice, width, rows, true),
      blank(1),
      plain(below),
    );
  const fits = height - rows - 1;
  const main =
    fits >= ideal ? fits : Math.max(Math.min(height, CHART_MIN), Math.min(ideal, height - 1));
  const heading = height - main >= 3;
  return stack(
    chart(model, choice, "area", width, main),
    ranking(model, choice, width, height - main - (heading ? 1 : 0), heading),
  );
}

function shareView(model: ShareModel, width: number, height: number): Block {
  const choice = choiceOf(model);
  const head = shareHeader(model, width, height);
  const gap = head.length && height >= 18 ? 1 : 0;
  const rest = height - head.length - gap;
  const body = width >= SIDE_WIDTH ? wideShare : narrowShare;
  return stack(plain(head), blank(gap), body(model, choice, width, rest));
}

/** Exactly `height` lines of at most `width` cells, with the click targets inside them. */
export function usageView(model: UsageModel, width: number, height: number): Block {
  const block =
    model.kind === "balance" ? balanceView(model, width, height) : shareView(model, width, height);
  return {
    lines: Array.from({ length: Math.max(0, height) }, (_, y) => clip(block.lines[y] ?? [], width)),
    hits: block.hits.flatMap((hit) =>
      hit.y < height && hit.x < width && hit.width > 0
        ? [{ ...hit, width: Math.min(hit.width, width - hit.x) }]
        : [],
    ),
  };
}
