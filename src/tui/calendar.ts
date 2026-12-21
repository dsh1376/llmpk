import type { Row } from "../model.ts";
import { ellipsis, fit, widthOf } from "./layout.ts";
import { resetStats, windowStart } from "./state.ts";
import { type Block, clip, type Hit, type Line, lineWidth, type Part, pad, shift } from "./text.ts";
import type { Tone } from "./theme.ts";

export interface CalendarOptions {
  /** Filtered events in list order. Never empty. */
  rows: Row[];
  /** All events, for the 90-day statistics. */
  all: Row[];
  /** Index into `rows`. */
  selected: number;
  width: number;
  height: number;
  now: number;
  /** Only recent events are known, so statistics are unavailable. */
  partial: boolean;
}

const TONES: Record<string, Tone> = {
  confirmed: "good",
  release: "good",
  likely_completed: "warn",
  leak: "warn",
  announced: "info",
};
/** Tone of a reset status, a release stage, or any other status text. */
export const statusTone = (status: string): Tone => TONES[status] ?? "muted";
/** Readable status text. */
export const statusLabel = (status: string): string =>
  status === "likely_completed" ? "likely" : status.replaceAll("_", " ");

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_CELL = 6;
const CALENDAR_WIDTH = DAY_CELL * WEEKDAYS.length;
/** Title, weekday header and six weeks. */
const MAX_MONTH_LINES = 8;
/** Two lines each for the legend and the statistics. */
const MAX_KEY_LINES = 4;
/** Gutter, date and symbol of an event row, with the spaces after them. */
const ROW_LEAD = 14;
const DATE_WIDTH = 10;
/** Widest usual event name, so that short lists use the same columns as long ones. */
const NAME_WIDTH = 12;

const muted = (text: string): Part => ({ text, color: "muted" });
const dayOf = (row: Row | undefined): string => row?.event?.day ?? "";
const monthOf = (row: Row | undefined): string => dayOf(row).slice(0, 7);
const isoDay = (time: number): string => new Date(time).toISOString().slice(0, 10);
const monthStart = (month: string): Date => new Date(`${month}-01T00:00:00Z`);
const monthName = (month: string): string =>
  monthStart(month).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function symbolOf(row: Row): string {
  if (row.event?.kind === "direct_reset") return "●";
  return row.event?.kind === "reset_credit" ? "◆" : "·";
}
function isLater(row: Row | undefined, other: Row | undefined): boolean {
  if (dayOf(row) !== dayOf(other)) return dayOf(row) > dayOf(other);
  return (row?.event?.timestamp ?? 0) > (other?.event?.timestamp ?? 0);
}

/**
 * Index of the event to select when moving `delta` months (-1 or 1): the latest event
 * of the nearest month with events. Returns `selected` when there is none.
 */
export function monthStep(rows: Row[], selected: number, delta: number): number {
  const from = monthOf(rows[selected]);
  if (!from) return selected;
  let best = selected;
  let nearest = "";
  for (const [index, row] of rows.entries()) {
    const month = monthOf(row);
    if (!month || (delta < 0 ? month >= from : month <= from)) continue;
    const nearer = !nearest || (delta < 0 ? month > nearest : month < nearest);
    if (nearer || (month === nearest && isLater(row, rows[best]))) {
      best = index;
      nearest = month;
    }
  }
  return best;
}

function append(target: Block, source: Block, x = 0): void {
  target.hits.push(...shift(source.hits, x, target.lines.length));
  target.lines.push(...source.lines);
}
const plain = (lines: Line[]): Block => ({ lines, hits: [] });

/** Join whole items with `gap`. Start a new line when one does not fit, up to `limit` lines. */
function flow(items: Line[], gap: string, width: number, limit: number): Line[] {
  const lines: Line[] = [];
  for (const item of items) {
    const last = lines.at(-1);
    if (last && lineWidth(last) + widthOf(gap) + lineWidth(item) <= width)
      last.push(muted(gap), ...item);
    else if (lines.length < limit) lines.push([{ text: " " }, ...item]);
  }
  return lines;
}
function legend(width: number, limit: number): Line[] {
  const statuses = ["confirmed", "likely_completed", "announced"].map(
    (status, i): Part => ({
      text: `${i ? " " : ""}${statusLabel(status)}`,
      color: statusTone(status),
    }),
  );
  return flow([[muted("● reset  ◆ credit  + several  UTC")], statuses], "  ", width, limit);
}
function statistics({ all, now, partial }: CalendarOptions, width: number, limit: number): Line[] {
  if (partial) {
    const items: Line[] = [
      [{ text: "Recent events only", color: "warn" }],
      [muted("90-day statistics unavailable")],
    ];
    return flow(items, " · ", width, limit);
  }
  const { resets, credits, medianDays, last } = resetStats(all, now);
  const counts = `${plural(resets, "reset")} · ${plural(credits, "credit")}`;
  const items: Line[] = [
    [muted("90 days  "), { text: counts, bold: true }],
    [muted(`median gap ${medianDays === null ? "-" : `${medianDays.toFixed(1)}d`}`)],
  ];
  if (last !== undefined) items.push([muted(`last reset ${isoDay(last)}`)]);
  return flow(items, " · ", width, limit);
}

/** Indexes of the events of each day, in list order. */
function eventsByDay(rows: Row[]): Map<string, number[]> {
  const days = new Map<string, number[]>();
  for (const [index, row] of rows.entries()) {
    const day = dayOf(row);
    if (!day) continue;
    const known = days.get(day);
    if (known) known.push(index);
    else days.set(day, [index]);
  }
  return days;
}
interface Month {
  options: CalendarOptions;
  days: Map<string, number[]>;
  /** "YYYY-MM" */
  month: string;
  cell: number;
}
function monthTitle({ options, month }: Month): Block {
  const { rows, selected } = options;
  const name = monthName(month);
  const moves = (delta: number) => monthStep(rows, selected, delta) !== selected;
  const hits: Hit[] = [];
  const arrow = (text: string, x: number, delta: number): Part => {
    if (!moves(delta)) return { text: "  " };
    hits.push({ x, y: 0, width: 2, action: { type: "month", delta } });
    return muted(text);
  };
  const line: Line = [
    arrow("‹ ", 0, -1),
    { text: name, color: "strong", bold: true },
    arrow(" ›", 2 + widthOf(name), 1),
  ];
  return { lines: [line], hits };
}
function dayCell({ options, days, cell }: Month, day: string): { parts: Line; target?: number } {
  const { rows, selected, now } = options;
  const events = days.get(day) ?? [];
  const position = events.indexOf(selected);
  const shown = rows[events[Math.max(0, position)] ?? -1];
  const today = day === isoDay(now);
  const style: Partial<Part> = {
    color: shown ? statusTone(shown.event?.status ?? "") : today ? "strong" : "muted",
    bold: today || Boolean(shown),
    bg: position >= 0 ? "selected" : undefined,
  };
  const digits = `${Number(day.slice(-2))}`;
  const mark = `${shown ? symbolOf(shown) : " "}${events.length > 1 ? "+" : " "}`;
  return {
    parts: [
      { ...style, text: " ".repeat(cell - 2 - digits.length) },
      { ...style, text: digits, underline: today },
      { ...style, text: mark },
    ],
    // With the selected event on this day, the target is the next one, so clicks cycle.
    target: events[(position + 1) % events.length],
  };
}
function monthGrid(view: Month): Block {
  const { month, cell } = view;
  const first = monthStart(month);
  const offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const block = plain([
    WEEKDAYS.map((name) => muted(fit(`${" ".repeat(cell - 4)}${name}`, cell))),
    [{ text: " ".repeat(offset * cell) }],
  ]);
  for (let number = 1; number <= count; number++) {
    const column = (offset + number - 1) % 7;
    if (column === 0 && number > 1) block.lines.push([]);
    const { parts, target } = dayCell(view, `${month}-${`${number}`.padStart(2, "0")}`);
    block.lines.at(-1)?.push(...parts);
    if (target === undefined) continue;
    const y = block.lines.length - 1;
    block.hits.push({ x: column * cell, y, width: cell, action: { type: "row", index: target } });
  }
  return block;
}
function selectedMonth(options: CalendarOptions, width: number): Month {
  return {
    options,
    days: eventsByDay(options.rows),
    month: monthOf(options.rows[options.selected]) || isoDay(options.now).slice(0, 7),
    cell: Math.min(DAY_CELL, Math.floor(width / WEEKDAYS.length)),
  };
}
function monthBlock(month: Month): Block {
  const block = monthTitle(month);
  append(block, monthGrid(month));
  return block;
}
/** Add earlier months under the selected one while they fit `height`. */
function stackMonths(block: Block, start: Month, height: number): void {
  const known = start.options.all.map(monthOf).filter(Boolean).sort();
  const oldest = known[0] ?? start.month;
  let month = start.month;
  while (month > oldest) {
    month = isoDay(monthStart(month).getTime() - 86_400_000).slice(0, 7);
    const earlier = plain([[], [{ text: `  ${monthName(month)}`, color: "muted", bold: true }]]);
    append(earlier, monthGrid({ ...start, month }));
    if (block.lines.length + earlier.lines.length > height) return;
    append(block, earlier);
  }
}

function eventLine(row: Row, on: boolean, nameWidth: number, statusWidth: number): Line {
  const day = dayOf(row);
  const status = row.event?.status ?? "";
  const tone = statusTone(status);
  const text: Partial<Part> = on ? { color: "strong", bold: true } : {};
  const date: Partial<Part> = on || day ? text : { color: "muted" };
  return [
    { text: on ? "▌" : " ", color: "strong" },
    { ...date, text: `${fit(day || "-", DATE_WIDTH)} ` },
    { text: `${symbolOf(row)} `, color: tone },
    { ...text, text: `${fit(ellipsis(row.name, nameWidth), nameWidth)} ` },
    { text: ellipsis(statusLabel(status), statusWidth), color: tone, bold: on },
  ];
}
/** Scroll indicator for a list that is longer than its window. */
function scrollBar(start: number, length: number, capacity: number): Block {
  const size = Math.max(1, Math.round((capacity * capacity) / length));
  const top = Math.round((start / (length - capacity)) * (capacity - size));
  const block = plain([]);
  for (let y = 0; y < capacity; y++) {
    const thumb = y >= top && y < top + size;
    block.lines.push([{ text: thumb ? "┃" : "│", color: thumb ? "muted" : "rule" }]);
    const ratio = capacity > 1 ? y / (capacity - 1) : 0;
    block.hits.push({ x: 0, y, width: 1, action: { type: "scroll", ratio } });
  }
  return block;
}
function eventList({ rows, selected }: CalendarOptions, width: number, capacity: number): Block {
  const start = windowStart(selected, rows.length, capacity);
  const overflow = rows.length > capacity;
  const rowWidth = width - Number(overflow);
  const room = rowWidth - ROW_LEAD - 1;
  const names = Math.max(NAME_WIDTH, ...rows.map((row) => widthOf(row.name)));
  const statuses = Math.max(...rows.map((row) => widthOf(statusLabel(row.event?.status ?? ""))));
  // The name gives way first. A status longer than half the room is cut too.
  const statusWidth = Math.min(statuses, Math.max(room - names, Math.floor(room / 2)));
  const nameWidth = Math.min(names, room - statusWidth);
  const block = plain([]);
  for (const [y, row] of rows.slice(start, start + capacity).entries()) {
    const index = start + y;
    const on = index === selected;
    const line = eventLine(row, on, nameWidth, statusWidth);
    block.lines.push(pad(line, rowWidth, on ? "selected" : undefined));
    block.hits.push({ x: 0, y, width: rowWidth, action: { type: "row", index } });
  }
  if (!overflow) return block;
  const bar = scrollBar(start, rows.length, capacity);
  return {
    lines: block.lines.map((line, y) => [...line, ...(bar.lines[y] ?? [])]),
    hits: [...block.hits, ...shift(bar.hits, rowWidth, 0)],
  };
}

/** Calendar with a list on its right. */
function wideView(options: CalendarOptions): Block {
  const { rows, width, height } = options;
  const month = selectedMonth(options, CALENDAR_WIDTH);
  const left = monthBlock(month);
  // The keys go under the calendar when they fit there in every month. Otherwise they take
  // one full-width line each, so that the layout does not change between months.
  const tall = height >= MAX_MONTH_LINES + MAX_KEY_LINES;
  const keyWidth = tall ? CALENDAR_WIDTH : width;
  const limit = tall ? 2 : 1;
  const keys = [...legend(keyWidth, limit), ...statistics(options, keyWidth, limit)];
  if (tall) {
    stackMonths(left, month, height - keys.length - 1);
    if (left.lines.length + keys.length < height) left.lines.push([]);
    left.lines.push(...keys);
  }
  const room = tall ? height : height - keys.length;
  const size = Math.min(room, Math.max(left.lines.length, rows.length + 1));
  const right = plain([[muted(" Events")]]);
  append(right, eventList(options, width - CALENDAR_WIDTH - 1, size - 1));
  const lines = Array.from(
    { length: size },
    (_, y): Line => [
      ...pad(left.lines[y] ?? [], CALENDAR_WIDTH),
      { text: "│", color: "rule" },
      ...(right.lines[y] ?? []),
    ],
  );
  return {
    lines: tall ? lines : [...lines, ...keys],
    hits: [...left.hits, ...shift(right.hits, CALENDAR_WIDTH + 1, 0)],
  };
}
/** Calendar above a list. */
function stackedView(options: CalendarOptions): Block {
  const { width, height } = options;
  const block = monthBlock(selectedMonth(options, width));
  append(block, plain([...legend(width, 2), ...statistics(options, width, 2), []]));
  append(block, eventList(options, width, height - block.lines.length));
  return block;
}
function listView(options: CalendarOptions): Block {
  const { width, height } = options;
  const block = plain(height < 4 ? [] : statistics(options, width, 1));
  append(block, eventList(options, width, height - block.lines.length));
  return block;
}
/** Uses as many lines as it needs, at most `height`. */
export function calendarView(options: CalendarOptions): Block {
  const { width, height } = options;
  const wide = width >= CALENDAR_WIDTH + 37;
  const view = wide && height >= 10 ? wideView : !wide && height >= 17 ? stackedView : listView;
  const { lines, hits } = view(options);
  return { lines: lines.map((line) => clip(line, width)), hits };
}
