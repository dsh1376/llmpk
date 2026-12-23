// Round values of an axis and their labels in the format of the metric.
import type { MetricFormat } from "../model.ts";
import type { Tick } from "../slop/types.ts";

const DAY = 86_400_000;
/** Steps that read well on a clock, in seconds. */
const CLOCK = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200,
  14_400, 21_600, 43_200, 86_400,
];
const MONTHS = [1, 2, 3, 6, 12, 24, 60, 120];
const DAYS = [1, 2, 7, 14];

/** The smallest step of 1, 2 or 5 times a power of ten that is not under `rough`. */
function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * power;
}
/** Float sums such as 0.1 + 0.2 must not reach a label. */
const exact = (value: number) => Number(value.toPrecision(12));
const multiples = (low: number, high: number, step: number): number[] => {
  const found: number[] = [];
  for (let i = Math.ceil(low / step - 1e-9); exact(i * step) <= high; i++)
    found.push(exact(i * step));
  return found;
};

/** Decimals that show a step, such as 2 for 0.05, without trailing zeros. */
function trimmed(value: number, step: number): string {
  const decimals = Math.max(0, Math.min(10, Math.ceil(-Math.log10(step) - 1e-9)));
  return value
    .toFixed(decimals)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
}
/** A value with a unit suffix when it is large, such as 1.5M. */
function scaled(value: number, step: number): string {
  const [size, suffix] =
    Math.abs(value) >= 1e9
      ? [1e9, "B"]
      : Math.abs(value) >= 1e6
        ? [1e6, "M"]
        : Math.abs(value) >= 1e3
          ? [1e3, "k"]
          : [1, ""];
  return `${trimmed(value / size, step / size)}${suffix}`;
}
function clockLabel(seconds: number): string {
  const [size, suffix] =
    seconds >= DAY / 1000
      ? [DAY / 1000, "d"]
      : seconds >= 3600
        ? [3600, "h"]
        : seconds >= 60
          ? [60, "m"]
          : [1, "s"];
  return `${trimmed(seconds / size, 0.01)}${suffix}`;
}
/** `step` sets the decimals. A log axis passes a step of two significant digits. */
function label(value: number, format: MetricFormat, step: number): string {
  switch (format) {
    case "money":
      return `${value < 0 ? "-" : ""}$${scaled(Math.abs(value), step)}`;
    case "percent":
      return `${trimmed(value * 100, step * 100)}%`;
    case "duration":
      return value === 0 ? "0" : clockLabel(value);
    case "elo":
      return `${Math.round(value)}`;
    case "interval":
      return `±${Math.round(value)}`;
    case "ratio":
      return trimmed(value, step);
    default:
      return scaled(value, step);
  }
}
/** Significant digits of a log tick: enough for 0.05 and 1.5 without noise. */
const digits = (value: number) => (value > 0 ? 10 ** (Math.floor(Math.log10(value)) - 1) : 1);

function dateTicks(low: number, high: number, count: number): Tick[] {
  const rough = (high - low) / Math.max(1, count);
  const iso = (value: number) => new Date(value).toISOString();
  if (rough < 20 * DAY) {
    const days = DAYS.find((step) => step * DAY >= rough) ?? 14;
    const values = multiples(low / DAY, high / DAY, days).map((value) => value * DAY);
    return values.map((value) => ({ value, label: iso(value).slice(5, 10) }));
  }
  const months = MONTHS.find((step) => step * 30.44 * DAY >= rough) ?? 120;
  const first = new Date(low);
  const start = first.getUTCFullYear() * 12 + first.getUTCMonth();
  const ticks: Tick[] = [];
  for (let at = Math.ceil(start / months) * months; ; at += months) {
    const value = Date.UTC(Math.floor(at / 12), at % 12, 1);
    if (value > high) return ticks;
    if (value >= low) ticks.push({ value, label: iso(value).slice(0, months >= 12 ? 4 : 7) });
  }
}

/** Ticks of a linear axis, at most about `count` of them and two at least when there is a range. */
function linearTicks(low: number, high: number, format: MetricFormat, count: number): Tick[] {
  const smallest = format === "elo" || format === "interval" ? 1 : 0;
  for (let wanted = Math.max(1, count); wanted <= 64; wanted *= 2) {
    const rough = (high - low) / wanted;
    let step =
      format === "duration"
        ? (CLOCK.find((value) => value >= rough) ?? niceStep(rough / 86_400) * 86_400)
        : niceStep(rough);
    step = Math.max(smallest, step);
    const ticks = multiples(low, high, step).map((value) => ({
      value,
      label: label(value, format, step),
    }));
    if (new Set(ticks.map((tick) => tick.label)).size >= 2 || step <= smallest) return ticks;
  }
  return [];
}

function logTicks(low: number, high: number, format: MetricFormat, count: number): Tick[] {
  const decades = Math.log10(high / low);
  if (format === "duration") {
    const clock = CLOCK.filter((value) => value >= low && value <= high);
    if (clock.length >= 2) return clock.map((value) => ({ value, label: clockLabel(value) }));
  }
  const multipliers = decades < 1.5 ? [1, 1.5, 2, 3, 5, 7] : decades > 6 ? [1] : [1, 2, 5];
  const values: number[] = [];
  for (let power = Math.floor(Math.log10(low)); power <= Math.ceil(Math.log10(high)); power++)
    for (const multiplier of multipliers) {
      const value = exact(multiplier * 10 ** power);
      if (value >= low && value <= high) values.push(value);
    }
  // A narrow range has no two round values of a log axis. Linear ones still tell the scale.
  if (values.length < 2) return linearTicks(low, high, format, count);
  return values.map((value) => ({ value, label: label(value, format, digits(value)) }));
}

/**
 * Ticks inside `low` to `high`. A range with no width has one tick at its value. A log axis needs
 * a positive range.
 */
export function axisTicks(
  low: number,
  high: number,
  format: MetricFormat,
  log: boolean,
  count: number,
): Tick[] {
  if (!(high > low)) {
    const step = format === "day" ? DAY : digits(Math.abs(low));
    const text =
      format === "day" ? new Date(low).toISOString().slice(0, 10) : label(low, format, step);
    return [{ value: low, label: text }];
  }
  if (format === "day") return dateTicks(low, high, count);
  // A log axis of a range that reaches zero would never end.
  return (log && low > 0 ? logTicks : linearTicks)(low, high, format, count);
}
