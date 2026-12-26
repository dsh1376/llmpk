/**
 * Usage charts of slopalytics.com as pure functions of its T3 Code snapshot. The rules and the
 * texts are the site's, so that the same options give the same chart.
 */
import type {
  BalanceHistory,
  BalanceModel,
  Catalog,
  PairId,
  RankRow,
  Shade,
  ShareModel,
  UsageEmphasis,
  UsageId,
  UsageMetric,
  UsageMetricsRow,
  UsageModel,
  UsageOptions,
  UsageSnapshot,
} from "./types.ts";

export const HARNESSES: { id: string; name: string; lab: string; fallback: Shade }[] = [
  {
    id: "claudeAgent",
    name: "Claude Code",
    lab: "anthropic",
    fallback: { dark: "#df9477", light: "#ae5235" },
  },
  { id: "codex", name: "Codex", lab: "openai", fallback: { dark: "#f1f3f5", light: "#303840" } },
  {
    id: "opencode",
    name: "OpenCode",
    lab: "opencode",
    fallback: { dark: "#c9a2ff", light: "#7951b4" },
  },
  { id: "cursor", name: "Cursor", lab: "cursor", fallback: { dark: "#f1d185", light: "#8e701d" } },
  {
    id: "antigravity",
    name: "Antigravity",
    lab: "google",
    fallback: { dark: "#56ca80", light: "#218347" },
  },
  { id: "grok", name: "Grok", lab: "xai", fallback: { dark: "#9b94ee", light: "#6d55bd" } },
  { id: "pi", name: "Pi", lab: "pi", fallback: { dark: "#88d8e7", light: "#247b8c" } },
  { id: "devin", name: "Devin", lab: "devin", fallback: { dark: "#b7c984", light: "#667d2e" } },
  {
    id: "gemini",
    name: "Gemini CLI",
    lab: "google",
    fallback: { dark: "#56ca80", light: "#218347" },
  },
  {
    id: "githubCopilot",
    name: "GitHub Copilot",
    lab: "github",
    fallback: { dark: "#da9de6", light: "#93549e" },
  },
  { id: "other", name: "Other", lab: "other", fallback: { dark: "#77716c", light: "#77716c" } },
];

export const PAIRS: { id: PairId; label: string; harnesses: [string, string] }[] = [
  { id: "claude-codex", label: "Claude vs Codex", harnesses: ["claudeAgent", "codex"] },
  {
    id: "claude-antigravity",
    label: "Claude vs Antigravity",
    harnesses: ["claudeAgent", "antigravity"],
  },
  { id: "codex-antigravity", label: "Codex vs Antigravity", harnesses: ["codex", "antigravity"] },
];

export const USAGE_CHARTS: { id: UsageId; label: string }[] = [
  { id: "balance", label: "Head to head" },
  { id: "models", label: "Models" },
  { id: "harnesses", label: "Harnesses" },
];

export const USAGE_METRICS: { id: UsageMetric; label: string }[] = [
  { id: "prompts", label: "Turns" },
  { id: "tokens", label: "Tokens" },
  { id: "spend", label: "Est. spend" },
];

export const USAGE_DAYS: [7, 14, 30] = [7, 14, 30];
export const ALL_HARNESSES: string[] = HARNESSES.map((harness) => harness.id);

/** The harnesses of head to head, which are also the default selection. */
const MAIN = ["claudeAgent", "codex", "antigravity"];
const OTHER_MODELS = "Other models";
const UNREPORTED = "Unreported model";
const MIXED = "Mixed models";
const NO_USAGE = "No reported usage for this selection.";

const GRAY: Shade = { dark: "#77716c", light: "#77716c" };
const UNREPORTED_GRAY: Shade = { dark: "#aaa39d", light: "#625d57" };
const MIXED_BROWN: Shade = { dark: "#b9a89b", light: "#776253" };

// Formatters are costly to make, and the history chart labels hundreds of days.
const COMPACT = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const COMPACT_DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  notation: "compact",
});
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const count = (value: number) => COMPACT.format(value);
const dollars = (value: number) => (value >= 1e3 ? COMPACT_DOLLARS : DOLLARS).format(value);
const percent = (ratio: number) =>
  ratio > 0 && ratio < 0.001 ? "<0.1%" : `${(ratio * 100).toFixed(1)}%`;
const dayLabel = (day: string) => DAY.format(new Date(`${day}T12:00:00Z`));
const orElse = (value: number | null, format: (value: number) => string, missing: string) =>
  value === null ? missing : format(value);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export function usageDefaults(): UsageOptions {
  return {
    chart: "balance",
    days: 30,
    all: true,
    metric: "prompts",
    selected: [...MAIN],
    allModels: false,
  };
}

/** The last `count` days of the snapshot. */
function windowDays(snapshot: UsageSnapshot, count: number): string[] {
  const length = 864e5;
  const end = Date.parse(`${snapshot.endExclusive}T00:00:00Z`);
  const start = Math.max(Date.parse(`${snapshot.start}T00:00:00Z`), end - count * length);
  return Array.from({ length: Math.round((end - start) / length) }, (_, i) =>
    new Date(start + i * length).toISOString().slice(0, 10),
  );
}

interface Style {
  id: string;
  name: string;
  color: Shade;
}
/** Turns, tokens or USD of one harness or model. */
interface Amounts {
  id: string;
  /** For each day of the chart. */
  values: number[];
  total: number;
}
type Series = Style & Amounts;

/** Largest total first, with "Other" last. */
const bySize = (a: Amounts, b: Amounts) =>
  Number(a.id === "other") - Number(b.id === "other") || b.total - a.total;

function harnessStyle(catalog: Catalog | undefined, id: string): Style {
  const harness = HARNESSES.find((item) => item.id === id);
  return {
    id,
    name: harness?.name ?? id,
    color: catalog?.labs.find((lab) => lab.id === harness?.lab)?.color ?? harness?.fallback ?? GRAY,
  };
}

/** The usage data has model names only, so the lab and the family come from the name. */
function modelStyle(catalog: Catalog | undefined, id: string): Style {
  if (id === UNREPORTED) return { id, name: "Unreported", color: UNREPORTED_GRAY };
  const lab = /^(Opus|Sonnet|Haiku|Fable) /.test(id)
    ? "anthropic"
    : id.startsWith("GPT-")
      ? "openai"
      : id.startsWith("Gemini ")
        ? "google"
        : "other";
  const family = `${lab === "anthropic" ? "claude-" : ""}${id.toLowerCase().replace(/[ .]/g, "-")}`;
  return {
    id,
    name: id,
    color:
      catalog?.frontier.find((item) => item.family === family)?.color ??
      catalog?.notable.find((item) => item.family === family)?.color ??
      catalog?.labs.find((item) => item.id === lab)?.color ??
      HARNESSES.find((harness) => harness.lab === lab)?.fallback ??
      GRAY,
  };
}

/** Sum the rows of the days and harnesses by key. Keys keep the order of their first row. */
function sumByDay<Row extends { day: string; harness: string }>(
  rows: Row[],
  days: string[],
  harnesses: string[],
  keyOf: (row: Row) => string,
  amountIn: (row: Row) => number,
): Amounts[] {
  const places = new Map(days.map((day, i) => [day, i]));
  const selected = new Set(harnesses);
  const sums = new Map<string, Amounts>();
  for (const row of rows) {
    const place = places.get(row.day);
    if (place === undefined || !selected.has(row.harness)) continue;
    const id = keyOf(row);
    const amounts = sums.get(id) ?? { id, values: days.map(() => 0), total: 0 };
    const value = amountIn(row);
    amounts.values[place] = (amounts.values[place] ?? 0) + value;
    amounts.total += value;
    sums.set(id, amounts);
  }
  return [...sums.values()];
}

/** Turns of each selected harness. The first row of a day and harness counts, as on the site. */
function harnessTurns(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  selected: string[],
  days: string[],
): Series[] {
  const turns = new Map<string, number>();
  for (const row of snapshot.sent) {
    const key = `${row.day} ${row.harness}`;
    if (!turns.has(key)) turns.set(key, row.turns);
  }
  return HARNESSES.filter((harness) => selected.includes(harness.id))
    .map(({ id }) => {
      const values = days.map((day) => turns.get(`${day} ${id}`) ?? 0);
      return { ...harnessStyle(catalog, id), values, total: sum(values) };
    })
    .sort(bySize);
}

const amountOf = (metric: UsageMetric) =>
  metric === "tokens"
    ? (row: UsageMetricsRow) => row.input + row.output
    : (row: UsageMetricsRow) => row.estimatedCost;

/** Whether a row has what tokens or spend count. */
const reports = (metric: UsageMetric, row: UsageMetricsRow) =>
  (metric === "tokens" ? row.tokenTurns : row.pricedTurns) > 0;

/** A model with this share of some day is not part of "Other", which would hide its rise. */
const VISIBLE_SHARE = 0.1;
/**
 * The largest models and those that were large on some day, then the source's own buckets, and
 * "Other" for the rest.
 */
function topModels(
  catalog: Catalog | undefined,
  sums: Amounts[],
  days: string[],
  limit: number,
  buckets: string[],
): Series[] {
  const named = sums
    .filter((item) => item.id !== OTHER_MODELS && !buckets.includes(item.id))
    .sort(bySize);
  const daily = days.map((_, i) => sum(sums.map((item) => item.values[i] ?? 0)));
  const large = ({ values }: Amounts, i: number) =>
    i < limit || daily.some((all, day) => all > 0 && (values[day] ?? 0) / all >= VISIBLE_SHARE);
  const shown: Series[] = named
    .filter(large)
    .map((item) => ({ ...item, ...modelStyle(catalog, item.id) }));
  for (const id of buckets) {
    const amounts = sums.find((item) => item.id === id);
    if (!amounts) continue;
    const style = id === MIXED ? { id, name: id, color: MIXED_BROWN } : modelStyle(catalog, id);
    shown.push({ ...amounts, ...style });
  }
  const rest = [
    ...named.filter((item, i) => !large(item, i)),
    ...sums.filter((item) => item.id === OTHER_MODELS),
  ];
  if (rest.length)
    shown.push({
      id: "other",
      name: "Other",
      color: GRAY,
      values: days.map((_, i) => sum(rest.map((item) => item.values[i] ?? 0))),
      total: sum(rest.map((item) => item.total)),
    });
  return shown.sort(bySize);
}

/** Series of the Models or Harnesses chart, in the order of the ranking. */
function rankedSeries(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  options: UsageOptions,
  days: string[],
): Series[] {
  const { metric, selected } = options;
  const models = options.chart === "models";
  const limit = options.allModels ? Number.POSITIVE_INFINITY : 8;
  if (metric === "prompts") {
    if (!models) return harnessTurns(catalog, snapshot, selected, days);
    const turns = sumByDay(
      snapshot.models,
      days,
      selected,
      (row) => row.model,
      (row) => row.turns,
    );
    // For turns, "Mixed models" competes like any other model.
    return topModels(catalog, turns, days, limit, [UNREPORTED]);
  }
  const amounts = sumByDay(
    snapshot.metrics,
    days,
    selected,
    (row) => (models ? row.model : row.harness),
    amountOf(metric),
  ).filter((item) => item.total > 0);
  if (models) return topModels(catalog, amounts, days, limit, [UNREPORTED, MIXED]);
  return amounts.map((item) => ({ ...item, ...harnessStyle(catalog, item.id) })).sort(bySize);
}

const SUMMED = [
  "terminal",
  "tokenTurns",
  "pricedTurns",
  "input",
  "output",
  "estimatedCost",
  "cached",
  "fresh",
  "written",
  "completed",
  "interrupted",
  "subagents",
  "subagentTurns",
  "durationMs",
  "timedTurns",
] as const;
type Sums = Record<(typeof SUMMED)[number], number>;
const noSums = () => Object.fromEntries(SUMMED.map((key) => [key, 0])) as Sums;
function addRow(sums: Sums, row: UsageMetricsRow) {
  for (const key of SUMMED) sums[key] += row[key];
}

/** Averages and rates, each null without reports to divide by. */
function rates(sums: Sums) {
  const ratio = (part: number, whole: number) => (whole ? part / whole : null);
  return {
    tokensPerTurn: ratio(sums.input + sums.output, sums.tokenTurns),
    inputPerTurn: ratio(sums.input, sums.tokenTurns),
    outputPerTurn: ratio(sums.output, sums.tokenTurns),
    costPerTurn: ratio(sums.estimatedCost, sums.pricedTurns),
    cacheShare: ratio(sums.cached, sums.fresh + sums.cached + sums.written),
    tokenCoverage: ratio(sums.tokenTurns, sums.terminal),
    pricingCoverage: ratio(sums.pricedTurns, sums.tokenTurns),
    completionRate: ratio(sums.completed, sums.terminal),
    interruptionRate: ratio(sums.interrupted, sums.terminal),
    subagentRate: ratio(sums.subagents, sums.subagentTurns),
    durationSeconds: ratio(sums.durationMs / 1e3, sums.timedTurns),
  };
}

/** An index outside the chart's days inspects nothing. */
const inspected = (day: number | undefined, length: number) =>
  day !== undefined && Number.isInteger(day) && day >= 0 && day < length ? day : undefined;

const measure = (metric: UsageMetric) =>
  metric === "spend" ? "estimated spend" : metric === "prompts" ? "turns" : "tokens";

function shareModel(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  chart: "models" | "harnesses",
  options: UsageOptions,
  emphasis: UsageEmphasis,
): ShareModel {
  const models = chart === "models";
  const { metric } = options;
  const days = windowDays(snapshot, options.days);
  const dayLabels = days.map(dayLabel);
  const series = rankedSeries(catalog, snapshot, options, days);
  const dayTotals = days.map((_, i) => sum(series.map((item) => item.values[i] ?? 0)));
  const day = inspected(emphasis.day, days.length);
  const focus = series.some((item) => item.id === emphasis.focus) ? emphasis.focus : undefined;

  // One pass fills the sums of the period, of the shown days and of each series.
  const inDays = new Set(days);
  const selected = new Set(options.selected);
  const period = noSums();
  const view = noSums();
  const bySeries = new Map(series.map((item) => [item.id, noSums()]));
  const reported = new Set<string>();
  for (const row of snapshot.metrics) {
    if (!inDays.has(row.day) || !selected.has(row.harness)) continue;
    addRow(period, row);
    if (reports(metric, row)) reported.add(row.day);
    if (day !== undefined && row.day !== days[day]) continue;
    addRow(view, row);
    const own = bySeries.get(models ? row.model : row.harness);
    if (own) addRow(own, row);
    // The site's "Other" row has no unreported or mixed turns, and for spend no unpriced rows.
    const other = models ? bySeries.get("other") : undefined;
    if (
      other &&
      row.model !== UNREPORTED &&
      row.model !== MIXED &&
      (metric !== "spend" || row.pricedTurns > 0) &&
      (row.model === OTHER_MODELS || !bySeries.has(row.model))
    )
      addRow(other, row);
  }

  const observed = days.map((date, i) =>
    metric === "prompts" ? series.some((item) => (item.values[i] ?? 0) > 0) : reported.has(date),
  );
  const first = observed.indexOf(true);
  const last = observed.lastIndexOf(true);
  const periodTotal = sum(series.map((item) => item.total));
  const ranking = series.map((item, position): RankRow => {
    const whole = day === undefined ? periodTotal : (dayTotals[day] ?? 0);
    const part = day === undefined ? item.total : (item.values[day] ?? 0);
    const shareOn = (i: number) => {
      const total = dayTotals[i];
      return total ? (item.values[i] ?? 0) / total : null;
    };
    const from = shareOn(first);
    const to = shareOn(last);
    const change = from !== null && to !== null && first !== last ? (to - from) * 100 : null;
    const own = rates(bySeries.get(item.id) ?? noSums());
    return {
      id: item.id,
      rank: item.id === "other" ? "" : String(position + 1),
      name: item.name,
      color: item.color,
      ratio: whole ? part / whole : 0,
      share: whole ? percent(part / whole) : "—",
      change:
        day === undefined && change !== null
          ? `${change > 0 ? "+" : ""}${change.toFixed(1)}pp`
          : "",
      perTurn:
        metric === "prompts"
          ? ""
          : metric === "tokens"
            ? orElse(own.tokensPerTurn, count, "—")
            : orElse(own.costPerTurn, dollars, "—"),
    };
  });

  const summary = rates(focus === undefined ? view : (bySeries.get(focus) ?? noSums()));
  const stat = (value: number | null, format: (value: number) => string) =>
    orElse(value, format, "Unavailable");
  const label = series.find((item) => item.id === focus)?.name ?? "Selected harnesses";
  const shownDay = day === undefined ? undefined : dayLabels[day];
  const coverage = rates(period);
  const note =
    metric === "prompts"
      ? "Turns = completed turn events, including turns no user message started."
      : metric === "tokens"
        ? `Input + output, including cached input. Token coverage: ${stat(coverage.tokenCoverage, percent)} of terminal turns.`
        : `API-equivalent estimate at saved September rates, not bills. Priced: ${stat(coverage.pricingCoverage, percent)} of token-reporting turns. Unknown and mixed models excluded.`;

  return {
    kind: "share",
    chart,
    title: models ? "Model usage" : "Harness usage",
    days,
    dayLabels,
    observed,
    series: series.map(({ id, name, color, values }) => ({
      id,
      name,
      color,
      shares: values.map((value, i) => {
        const total = dayTotals[i];
        return total ? (value / total) * 100 : 0;
      }),
    })),
    day,
    focus,
    empty: series.length && observed.some(Boolean) ? undefined : NO_USAGE,
    notes: [
      "pp = change from first to last observed day. Hover or tap to inspect.",
      `${note} Averages use reporting terminal turns; duration uses completed turns. Steps / turn: not recorded.`,
    ],
    caption: `Daily share of ${measure(metric)}, selected harnesses`,
    range: `${dayLabels[0]} – ${dayLabels.at(-1)} · UTC`,
    rankingTitle: shownDay ?? `${days.length}-day averages`,
    ranking,
    stats: {
      title: `${label} · ${shownDay ?? "period averages & rates"}`,
      coverage: `Token reports ${stat(summary.tokenCoverage, percent)} · Priced ${stat(summary.pricingCoverage, percent)}`,
      items: [
        ["Input / turn", stat(summary.inputPerTurn, count)],
        ["Output / turn", stat(summary.outputPerTurn, count)],
        ["Est. cost / turn", stat(summary.costPerTurn, dollars)],
        ["Input from cache", stat(summary.cacheShare, percent)],
        ["With subagents", stat(summary.subagentRate, percent)],
        ["Completed", stat(summary.completionRate, percent)],
        ["Interrupted", stat(summary.interruptionRate, percent)],
        ["Avg duration", stat(summary.durationSeconds, (seconds) => `${count(seconds)}s`)],
      ],
    },
  };
}

/** The split of one day between the compared harnesses, or null for a gap. */
interface Point {
  shares: number[];
  estimated: boolean;
}
function split(values: number[], estimated: boolean): Point | null {
  const total = sum(values);
  return total > 0 ? { shares: values.map((value) => value / total), estimated } : null;
}

function historyPoints(history: BalanceHistory, ids: string[], from: string) {
  const rows = history.rows.filter((row) => row.day >= from);
  return {
    days: rows.map((row) => row.day),
    points: rows.map(({ claudeAgent, codex, antigravity, estimated }) => {
      const turns: Record<string, number> = { claudeAgent, codex, antigravity };
      return split(
        ids.map((id) => turns[id] ?? 0),
        estimated,
      );
    }),
  };
}

function snapshotPoints(
  snapshot: UsageSnapshot,
  ids: string[],
  days: string[],
  metric: UsageMetric,
) {
  const amounts =
    metric === "prompts"
      ? harnessTurns(undefined, snapshot, ids, days)
      : sumByDay(snapshot.metrics, days, ids, (row) => row.harness, amountOf(metric));
  const values = new Map(amounts.map((item) => [item.id, item.values]));
  const reported = new Set(
    snapshot.metrics
      .filter((row) => reports(metric, row))
      .map((row) => `${row.day} ${row.harness}`),
  );
  return {
    days,
    points: days.map((day, i) => {
      // Tokens and spend need a report from each harness, else the day is a gap.
      const complete = metric === "prompts" || ids.every((id) => reported.has(`${day} ${id}`));
      return complete
        ? split(
            ids.map((id) => values.get(id)?.[i] ?? 0),
            false,
          )
        : null;
    }),
  };
}

function balanceModel(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  history: BalanceHistory | undefined,
  options: UsageOptions,
  emphasis: UsageEmphasis,
): BalanceModel {
  const pair = PAIRS.find((item) => item.id === options.vs);
  const ids = pair?.harnesses ?? MAIN;
  const { metric } = options;
  const full = metric === "prompts" ? history : undefined;
  const window = windowDays(snapshot, options.days);
  const { days, points } = full
    ? historyPoints(full, ids, options.all ? "" : (window[0] ?? ""))
    : snapshotPoints(snapshot, ids, window, metric);
  const dayLabels = days.map(dayLabel);
  const series = ids.map((id, k) => ({
    ...harnessStyle(catalog, id),
    shares: points.map((point) => (point?.shares[k] ?? 0) * 100),
  }));
  const observed = points.map((point) => point !== null);
  const day = inspected(emphasis.day, days.length);
  const shown = day ?? observed.lastIndexOf(true);
  const at = points[shown];
  const first = observed.indexOf(true);
  const origin = points[first];

  /** Percentage points of the first harness of a pair over the second one. */
  const gap = ({ shares }: Point) => ((shares[0] ?? 0) - (shares[1] ?? 0)) * 100;
  const lead = pair && at ? gap(at) : null;
  const moved = lead !== null && origin ? lead - gap(origin) : null;
  const shortName = (k: number) => series[k]?.name.replace(" Code", "") ?? "";

  const estimated = dayLabels.filter((_, i) => points[i]?.estimated);
  const note =
    metric === "spend"
      ? `Saved September API rates; only priced reports, not actual bills.${ids.includes("antigravity") ? " Gemini models have no saved price, so Antigravity is understated." : ""}`
      : metric === "tokens"
        ? "Reported input + output, including cached input. Reports may be partial."
        : full
          ? `Turns count turns a user started.${estimated.length ? ` ${estimated[0]} to ${estimated.at(-1)} are estimated.` : ""}`
          : "Turns count completed turn events, including turns no user message started.";
  const gaps = metric === "prompts" ? "" : " Days without reports from every harness are gaps.";

  return {
    kind: "balance",
    chart: "balance",
    title: series.map((item) => item.name).join(" vs "),
    days,
    dayLabels,
    observed,
    series,
    day,
    // Only the stacked chart of all three can emphasize a series.
    focus: ids.includes(emphasis.focus ?? "") ? emphasis.focus : undefined,
    empty: observed.some(Boolean)
      ? undefined
      : pair
        ? "No days with reports from both harnesses."
        : NO_USAGE,
    notes: [
      `Daily share of ${measure(metric)} among ${pair ? "the two harnesses" : "the three harnesses"}. ${note}${gaps}`,
    ],
    pair: Boolean(pair),
    shown,
    scores: series.map(({ id, name, color }, k) => ({
      id,
      name,
      color,
      share: at ? percent(at.shares[k] ?? 0) : "—",
    })),
    lead: pair
      ? {
          day: dayLabels[shown] ?? "No reports",
          value: lead === null ? "—" : `${lead > 0 ? "+" : ""}${lead.toFixed(1)}`,
          leader:
            lead === null
              ? "No reports from both"
              : Math.abs(lead) < 0.05
                ? "Even"
                : `${shortName(lead > 0 ? 0 : 1)} leads`,
        }
      : undefined,
    caption: pair
      ? moved === null
        ? ""
        : `${Math.abs(moved).toFixed(1)}pp toward ${shortName(moved >= 0 ? 0 : 1)} since ${dayLabels[first]}`
      : shown < 0
        ? ""
        : `${dayLabels[shown]} · UTC`,
  };
}

export function usageModel(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  history: BalanceHistory | undefined,
  options: UsageOptions,
  emphasis: UsageEmphasis,
): UsageModel {
  return options.chart === "balance"
    ? balanceModel(catalog, snapshot, history, options, emphasis)
    : shareModel(catalog, snapshot, options.chart, options, emphasis);
}

/** Every harness with its share of all turns in the window, largest first. */
export function harnessList(
  catalog: Catalog | undefined,
  snapshot: UsageSnapshot,
  options: UsageOptions,
): { id: string; name: string; color: Shade; selected: boolean; share: string }[] {
  const days = windowDays(snapshot, options.days);
  const all = harnessTurns(catalog, snapshot, ALL_HARNESSES, days);
  const turns = sum(all.map((item) => item.total));
  return all.map(({ id, name, color, total }) => ({
    id,
    name,
    color,
    selected: options.selected.includes(id),
    share: percent(total / Math.max(1, turns)),
  }));
}

/** "All" shows the long history, which has turns only. */
export function canShowAll(options: UsageOptions, history: BalanceHistory | undefined): boolean {
  return options.metric === "prompts" && history !== undefined;
}

export function methodology(snapshot: UsageSnapshot): {
  paragraphs: string[];
  prices?: UsageSnapshot["prices"];
  queries: [string, string][];
} {
  const fetched = new Date(snapshot.fetchedAt).toISOString();
  return {
    paragraphs: [
      `Source: T3 Code release-build telemetry in Slophouse, our ClickHouse store. Complete UTC days. Fetched ${fetched.slice(0, 10)} ${fetched.slice(11, 16)} UTC.`,
      "Completed turn events (provider.turn.completed) from telemetry-reporting installs, including custom clients and turns no user message started. Usage does not measure model quality. Defaults, subscriptions, and task mix affect usage.",
      "Only shares are published. Each day is scaled to the same total and rounded, so volumes are not available and every day has equal weight in period figures.",
      "Both charts exclude entire install-days above 10,000 turns across all harnesses. Turn and token shares include Other and unreported models. Mixed-model token turns stay in a separate bucket. Spend excludes unpriced turns. Missing reports are not zero usage.",
      "Lab colors and logos match the benchmark views. No prompts, user IDs, or API keys are exported. Snapshots refresh daily at 02:17 UTC.",
      "Token and spend averages divide by turns with valid reports, not all turns. Completion and interruption rates divide by terminal events. Subagent rates use turns with a subagent flag. Cache share uses valid cache breakdowns.",
      "Token reports cover the main agent and can be partial. Early token history is incomplete. Charts leave days with no reports blank; observed shares are not market-wide shares.",
      "Estimated spend uses saved September 2026 price assumptions from Alvin’s existing report. It excludes unknown models and invalid cache breakdowns, with no imputation. Steps are not recorded; request-response events do not give a complete step count.",
    ],
    prices: snapshot.prices,
    queries: Object.entries(snapshot.queries).filter(([name]) => name !== "completed"),
  };
}

/** The site prints this below its harness list. */
export const HARNESS_NOTE =
  "Selection applies to Models and Harnesses. Head to head ignores it and compares Claude Code, Codex and Antigravity, or one pair of them. Sidebar numbers are shares of all turns.";
