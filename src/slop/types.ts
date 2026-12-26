/** Data, options and chart models of the Slopalytics board. No terminal code belongs here. */

/** Source color for each terminal background. Compatible with `Ink`. */
export interface Shade {
  dark: string;
  light: string;
}

// ---------------------------------------------------------------- source data

/** Numbers that the coding evals replace when `code` is on. */
export interface EvalMetrics {
  intelligence: number | null;
  /** USD per task. */
  cost: number | null;
  /** USD for the full run. */
  costTotal: number | null;
  /** Output tokens per task. */
  tokens: number | null;
  tokensTotal: number | null;
  /** Seconds per task. */
  time: number | null;
}
export type Metric = keyof EvalMetrics;

/** One model at one reasoning effort. */
export interface Variant extends EvalMetrics {
  id: string;
  family: string;
  name: string;
  lab: string;
  labName: string;
  /** ISO day, or empty. */
  released: string;
  open: boolean;
  /** The source flag, or a family that the site itself lists as old. */
  deprecated: boolean;
  /** Source key such as `none`, `low`, `max` or `default`. */
  effort: string;
  effortLabel: string;
  effortOrder: number;
  /** Tokens per second. */
  speed: number | null;
  /** USD per million tokens. */
  inputPrice: number | null;
  outputPrice: number | null;
  context: number | null;
  /** Metrics of the coding evals only, or null when the model has none. */
  code: EvalMetrics | null;
}
export type Tier = "Small" | "Medium" | "Large";
export interface Catalog {
  variants: Variant[];
  /** The site's default models, in source order. */
  frontier: { family: string; tier: Tier; color: Shade }[];
  notable: { family: string; color: Shade }[];
  /** In the site's display order. */
  labs: { id: string; name: string; color: Shade }[];
}

/** One day of one harness. Counts are per 100,000 turns of that day. */
export interface SentRow {
  day: string;
  harness: string;
  turns: number;
}
export interface ModelTurns extends SentRow {
  model: string;
}
export interface UsageMetricsRow {
  day: string;
  harness: string;
  model: string;
  terminal: number;
  tokenTurns: number;
  pricedTurns: number;
  input: number;
  output: number;
  fresh: number;
  cached: number;
  written: number;
  completed: number;
  failed: number;
  interrupted: number;
  subagentTurns: number;
  subagents: number;
  timedTurns: number;
  durationMs: number;
  estimatedCost: number;
}
export interface UsageSnapshot {
  /** Epoch milliseconds. */
  fetchedAt: number;
  /** ISO days. */
  start: string;
  endExclusive: string;
  sent: SentRow[];
  models: ModelTurns[];
  metrics: UsageMetricsRow[];
  prices?: { source: string; note: string; rates: Record<string, number[]> };
  /** SQL text by query name. */
  queries: Record<string, string>;
}
export interface BalanceDay {
  day: string;
  claudeAgent: number;
  codex: number;
  antigravity: number;
  estimated: boolean;
}
export interface BalanceHistory {
  rows: BalanceDay[];
}

// -------------------------------------------------------------------- options

export type BenchmarkId =
  | "cost-intelligence"
  | "speed-intelligence"
  | "tokens-task"
  | "tokens-total"
  | "cost-task"
  | "cost-total";

/** The site keeps the same options in its URL. */
export interface BenchmarkOptions {
  chart: BenchmarkId;
  /** Families in the charts. */
  selected: string[];
  /** Efforts that the charts leave out. */
  excluded: string[];
  /** Charts with a bars/scatter switch that show the scatter. */
  scatter: BenchmarkId[];
  /** Scatter charts with a linear X axis. */
  linear: BenchmarkId[];
  frontier: boolean;
  code: boolean;
  labels: boolean;
  grouped: boolean;
  sort: "asc" | "desc";
}
/** Emphasis in the chart. The site does not keep it in the URL. */
export interface Emphasis {
  /** Variant under the cursor. The site calls it hovered. */
  cursor?: string;
  /** Variant that comparisons start from. */
  pinned?: string;
  /** Highlighted families. */
  highlights: string[];
  /** Family under the cursor of the model picker. */
  focus?: string;
}

export type UsageId = "balance" | "models" | "harnesses";
export type UsageMetric = "prompts" | "tokens" | "spend";
export type PairId = "claude-codex" | "claude-antigravity" | "codex-antigravity";
export interface UsageOptions {
  chart: UsageId;
  days: 7 | 14 | 30;
  /** Full history of the head-to-head chart. It has turns only. */
  all: boolean;
  /** Two harnesses, or all three. */
  vs?: PairId;
  metric: UsageMetric;
  /** Harness ids of the Models and Harnesses charts. */
  selected: string[];
  /** Every model instead of the largest. */
  allModels: boolean;
}
export interface UsageEmphasis {
  /** Inspected index in the days of the open chart. */
  day?: number;
  /** Series that stays emphasized. */
  focus?: string;
}

// --------------------------------------------------------------- chart models

export interface Tick {
  value: number;
  label: string;
}
export interface Axis {
  title: string;
  low: number;
  high: number;
  ticks: Tick[];
}
export interface ScatterPoint {
  id: string;
  effort: string;
  x: number;
  y: number;
  /** Values as the site prints them in its crosshair. */
  xText: string;
  yText: string;
  /** Opacity on the site, from 0 to 1. */
  opacity: number;
  onFrontier: boolean;
}
export interface ScatterLine {
  family: string;
  /** Name without the leading "Claude ". */
  name: string;
  color: Shade;
  /** The site draws a dashed line. */
  deprecated: boolean;
  /** From the lowest to the highest effort. Never empty. */
  points: ScatterPoint[];
  /** Index of the highest score. The label belongs to this point. */
  best: number;
  opacity: number;
  /** Highlighted by the user or focused in the picker. */
  strong: boolean;
  labelOpacity: number;
}
export interface ScatterModel {
  kind: "scatter";
  chart: BenchmarkId;
  title: string;
  log: boolean;
  x: Axis;
  y: Axis;
  /** By best score, highest first, which is also the label order. */
  lines: ScatterLine[];
  labels: boolean;
  /** Points of the Pareto line in drawing order. Empty when it is off. */
  frontier: { x: number; y: number }[];
  cursor?: string;
  pinned?: string;
}
export interface Bar {
  id: string;
  effort: string;
  /** One or two letters, such as `L` or `Mx`. */
  short: string;
  value: number;
  /** Compact value beside the bar. */
  text: string;
  /** Color strength by effort, from 0.62 to 1. */
  strength: number;
  opacity: number;
}
export interface BarGroup {
  /** Family, or variant id when the bars are not grouped. */
  id: string;
  family: string;
  name: string;
  color: Shade;
  /** From the lowest to the highest effort. Never empty. */
  bars: Bar[];
}
export interface BarModel {
  kind: "bars";
  chart: BenchmarkId;
  title: string;
  /** What the value axis counts, such as "output tokens". */
  unit: string;
  grouped: boolean;
  /** Top of the site's value axis. */
  high: number;
  /** The largest value. The site's compact chart ends there. */
  max: number;
  ticks: Tick[];
  groups: BarGroup[];
  cursor?: string;
  pinned?: string;
}
export interface EmptyModel {
  kind: "empty";
  chart: BenchmarkId;
  title: string;
  message: string;
}
export type BenchmarkModel = ScatterModel | BarModel | EmptyModel;

/** Tooltip of the cursor or the pinned variant. */
export interface Inspection {
  variant: Variant;
  color: Shade;
  pinned: boolean;
  /** Label and value rows. */
  values: [label: string, value: string][];
  /** Set when a pinned variant is compared with the cursor. */
  comparison?: {
    pinned: Variant;
    pinnedColor: Shade;
    /** `selected` is the pinned value and `multiplier` is hovered / selected. */
    rows: { label: string; selected: string; hovered: string; multiplier: string }[];
  };
  url: string;
}

export interface ShareSeries {
  id: string;
  name: string;
  color: Shade;
  /** Percent of the day, from 0 to 100. */
  shares: number[];
}
export interface RankRow {
  id: string;
  /** Position, or empty for the "Other" row. */
  rank: string;
  name: string;
  color: Shade;
  /** Share from 0 to 1 that sizes the bar. */
  ratio: number;
  share: string;
  /** Change in percentage points such as `+3.1pp`. Empty for one day. */
  change: string;
  /** Tokens or cost per turn. Empty for turns. */
  perTurn: string;
}
interface UsageBase {
  title: string;
  days: string[];
  /** Short UTC day labels, aligned with `days`. */
  dayLabels: string[];
  /** Days with data. The others are gaps. */
  observed: boolean[];
  series: ShareSeries[];
  /** Inspected day, or undefined for the whole period. */
  day?: number;
  focus?: string;
  /** Shown in place of the chart when no day has data. */
  empty?: string;
  notes: string[];
}
/** Stacked shares with a ranking: the Models and Harnesses charts. */
export interface ShareModel extends UsageBase {
  kind: "share";
  chart: "models" | "harnesses";
  /** Such as "Daily share of turns, selected harnesses". */
  caption: string;
  /** Such as "Nov 22 – Dec 21 · UTC". */
  range: string;
  /** Such as "30-day averages" or "Dec 3". */
  rankingTitle: string;
  ranking: RankRow[];
  stats: { title: string; coverage: string; items: [label: string, value: string][] };
}
/** Three stacked shares, or two lines that share a 50% center. */
export interface BalanceModel extends UsageBase {
  kind: "balance";
  chart: "balance";
  pair: boolean;
  /** Day of the scores: the inspected one, else the last one with data. -1 without data. */
  shown: number;
  scores: { id: string; name: string; color: Shade; share: string }[];
  /** Only for a pair. `value` is such as "+12.3" and `leader` such as "Claude leads". */
  lead?: { day: string; value: string; leader: string };
  /** Such as "Dec 21 · UTC" or "3.1pp toward Claude since Mar 14". */
  caption: string;
}
export type UsageModel = ShareModel | BalanceModel;
