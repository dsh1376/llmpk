/**
 * Benchmark charts and model lists of slopalytics.com as pure functions. The rules are the
 * site's, with its quirks, so that the same options give the same chart.
 */
import type {
  BarModel,
  BenchmarkId,
  BenchmarkModel,
  BenchmarkOptions,
  Catalog,
  Emphasis,
  Inspection,
  Metric,
  ScatterModel,
  Shade,
  Variant,
} from "./types.ts";

export const BENCHMARKS: {
  id: BenchmarkId;
  label: string;
  metric: Metric;
  scatter: boolean;
  /** The chart has a bars/scatter switch. */
  toggle?: boolean;
}[] = [
  { id: "cost-intelligence", label: "Cost vs intelligence", metric: "cost", scatter: true },
  {
    id: "speed-intelligence",
    label: "Time per task vs intelligence",
    metric: "time",
    scatter: true,
  },
  { id: "tokens-task", label: "Tokens per task", metric: "tokens", scatter: false, toggle: true },
  { id: "tokens-total", label: "Total tokens", metric: "tokensTotal", scatter: false },
  { id: "cost-task", label: "Cost per task", metric: "cost", scatter: false },
  { id: "cost-total", label: "Total cost", metric: "costTotal", scatter: false },
];

const METRICS: Record<Metric, { label: string; unit: string }> = {
  intelligence: { label: "Intelligence index", unit: "Artificial Analysis" },
  cost: { label: "Cost per task", unit: "USD" },
  costTotal: { label: "Total cost", unit: "USD, full index run" },
  tokens: { label: "Tokens per task", unit: "output tokens" },
  tokensTotal: { label: "Total tokens", unit: "output tokens, full index run" },
  time: { label: "Time per task", unit: "lower is better" },
};

const UNKNOWN_COLOR: Shade = { dark: "#a4adb9", light: "#637082" };

/** Effort orders of the source. The chart models do not carry them. */
const EFFORT_ORDER: Record<string, number> = {
  none: 0,
  minimal: 10,
  low: 20,
  medium: 30,
  default: 35,
  high: 40,
  xhigh: 50,
  max: 60,
  persistent: 70,
};

const EFFORT_LETTERS: Record<string, string> = {
  none: "N",
  low: "L",
  medium: "M",
  high: "H",
  xhigh: "X",
  max: "Mx",
  default: "D",
};

// Formatters are costly to make, and every render formats many values.
const numberFormat = (most: number, least = 0) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: least, maximumFractionDigits: most });
const WHOLE = numberFormat(0);
const TENTHS = numberFormat(1);
const HUNDREDTHS = numberFormat(2);
const THOUSANDTHS = numberFormat(3);
const PRICE = numberFormat(2, 2);
const SMALL_PRICE = numberFormat(3, 2);
const RATIO = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });
const LAB_NAMES = new Intl.Collator("en");
const MODEL_NAMES = new Intl.Collator("en", { numeric: true });

export function benchmarkDefaults(catalog: Catalog): BenchmarkOptions {
  return {
    chart: "cost-intelligence",
    selected: catalog.frontier.map((item) => item.family),
    excluded: ["none"],
    scatter: [],
    linear: [],
    frontier: false,
    code: false,
    labels: true,
    grouped: true,
    sort: "asc",
  };
}

export function colorOf(catalog: Catalog, variant: Pick<Variant, "family" | "lab">): Shade {
  return (
    catalog.frontier.find((item) => item.family === variant.family)?.color ??
    catalog.notable.find((item) => item.family === variant.family)?.color ??
    catalog.labs.find((lab) => lab.id === variant.lab)?.color ??
    UNKNOWN_COLOR
  );
}

const suffixed = (value: number, digits: number, suffix: string) =>
  value.toFixed(digits).replace(/\.0$/, "") + suffix;

function formatTime(seconds: number, compact: boolean): string {
  if (compact) {
    if (seconds < 60) return `${TENTHS.format(seconds)}s`;
    return seconds < 3600 ? `${TENTHS.format(seconds / 60)}m` : `${TENTHS.format(seconds / 3600)}h`;
  }
  if (seconds < 60) return `${TENTHS.format(seconds)}s`;
  const whole = Math.round(seconds);
  return whole < 3600
    ? `${Math.floor(whole / 60)}m ${whole % 60}s`
    : `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`;
}

export function formatMetric(
  value: number | null,
  metric: Metric | "speed",
  compact = false,
): string {
  if (value === null) return "—";
  if (metric === "time") return formatTime(value, compact);
  if (metric === "cost" || metric === "costTotal") {
    if (compact && value >= 1e3) return `$${suffixed(value / 1e3, 1, "k")}`;
    if (metric === "costTotal") return `$${WHOLE.format(value)}`;
    if (compact) return `$${(value < 1 ? THOUSANDTHS : HUNDREDTHS).format(value)}`;
    return `$${(value < 1 ? SMALL_PRICE : PRICE).format(value)}`;
  }
  if (value >= 1e9) return suffixed(value / 1e9, 1, "B");
  if (value >= 1e6) return suffixed(value / 1e6, 1, "M");
  if (value >= 1e3) return suffixed(value / 1e3, compact ? 0 : 1, "k");
  return (compact && metric !== "intelligence" ? WHOLE : TENTHS).format(value);
}

const metricLabel = (metric: Metric, code: boolean) =>
  code && metric === "intelligence" ? "Coding score" : METRICS[metric].label;

const metricUnit = (metric: Metric, code: boolean) =>
  code ? METRICS[metric].unit.replace("full index run", "coding evals run") : METRICS[metric].unit;

const benchmarkOf = (id: BenchmarkId) =>
  BENCHMARKS.find((item) => item.id === id) as (typeof BENCHMARKS)[number];

export function isScatter(options: BenchmarkOptions, id: BenchmarkId = options.chart): boolean {
  const { scatter, toggle } = benchmarkOf(id);
  return scatter || (toggle === true && options.scatter.includes(id));
}

/** The coding evals replace all six numbers, also those that they do not have. */
function codeOnly(variant: Variant): Variant {
  const { code } = variant;
  return {
    ...variant,
    intelligence: code?.intelligence ?? null,
    cost: code?.cost ?? null,
    costTotal: code?.costTotal ?? null,
    tokens: code?.tokens ?? null,
    tokensTotal: code?.tokensTotal ?? null,
    time: code?.time ?? null,
  };
}

export function visibleVariants(catalog: Catalog, options: BenchmarkOptions): Variant[] {
  const selected = new Set(options.selected);
  const excluded = new Set(options.excluded);
  const variants = catalog.variants.filter(
    (variant) => selected.has(variant.family) && !excluded.has(variant.effort),
  );
  return options.code ? variants.map(codeOnly) : variants;
}

/** A variant that the open chart draws. */
interface Plotted {
  variant: Variant;
  /** Value of the chart's metric. */
  value: number;
  /** Intelligence. A scatter has it for every row; bars do not use it. */
  score: number;
}

function plot(catalog: Catalog, options: BenchmarkOptions) {
  const benchmark = benchmarkOf(options.chart);
  const scatter = isScatter(options);
  const log = scatter && !options.linear.includes(options.chart);
  const visible = visibleVariants(catalog, options);
  const rows: Plotted[] = [];
  for (const variant of visible) {
    const value = variant[benchmark.metric];
    if (value === null) continue;
    if (scatter && (variant.intelligence === null || (log && value <= 0))) continue;
    rows.push({ variant, value, score: variant.intelligence ?? 0 });
  }
  return { benchmark, scatter, log, visible, rows };
}

/** Steps of 1, 2 or 5 times a power of ten, for about five intervals. */
function linearTicks(low: number, high: number): number[] {
  const rough = (high - low) / 5 || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  const step = (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * power;
  const ticks: number[] = [];
  // Summing keeps the site's rounding error, which can decide whether the last tick fits.
  for (let value = Math.ceil(low / step) * step; value <= high; value += step) ticks.push(value);
  return ticks;
}

/** A range below 1.5 decades gets denser steps. The site has no tick above 70,000. */
function logTicks(low: number, high: number): number[] {
  const steps = Math.log10(high / low) < 1.5 ? [1, 1.5, 2, 3, 5, 7] : [1, 2, 5];
  return [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4]
    .flatMap((exponent) => steps.map((step) => step * 10 ** exponent))
    .filter((value) => value >= low && value <= high);
}

/** Variants that no other one beats on both axes, from the lowest metric up. */
function paretoLine(rows: Plotted[]): Plotted[] {
  const line: Plotted[] = [];
  for (const row of rows.toSorted((a, b) => a.value - b.value || b.score - a.score))
    if (row.score > (line.at(-1)?.score ?? -Infinity)) line.push(row);
  return line;
}

const byEffort = (a: Plotted, b: Plotted) => a.variant.effortOrder - b.variant.effortOrder;

function scatterModel(
  catalog: Catalog,
  options: BenchmarkOptions,
  emphasis: Emphasis,
  title: string,
  { benchmark: { metric }, log, rows }: ReturnType<typeof plot>,
): ScatterModel {
  const pinned = rows.find((row) => row.variant.id === emphasis.pinned)?.variant.id;
  const cursor = rows.find((row) => row.variant.id === emphasis.cursor)?.variant.id;
  const active = cursor ?? pinned;
  const focus = rows.some((row) => row.variant.family === emphasis.focus)
    ? emphasis.focus
    : undefined;
  const highlights = new Set(emphasis.highlights);
  const highlighting =
    focus !== undefined || rows.some((row) => highlights.has(row.variant.family));

  const front = options.frontier ? paretoLine(rows) : [];
  const frontIds = new Set(front.map((row) => row.variant.id));
  const frontFamilies = new Set(front.map((row) => row.variant.family));

  const lines = [...Map.groupBy(rows, (row) => row.variant.family)].map(([family, items]) => {
    items.sort(byEffort);
    const top = Math.max(...items.map((row) => row.score));
    const best = items.findIndex((row) => row.score === top);
    const strong = highlights.has(family) || family === focus;
    // The site dims a whole family, and its path and points have their own opacity inside.
    const group = !options.frontier && highlighting && !strong ? 0.15 : 1;
    const path = options.frontier
      ? strong
        ? 0.6
        : frontFamilies.has(family)
          ? 0.25
          : 0.08
      : strong
        ? 1
        : 0.8;
    const labelOpacity = options.frontier
      ? frontFamilies.has(family)
        ? 1
        : 0.2
      : highlighting && !strong
        ? 0.4
        : 1;
    const { variant } = items[best] as Plotted;
    return {
      family,
      name: variant.name.replace("Claude ", ""),
      color: colorOf(catalog, variant),
      deprecated: items[0]?.variant.deprecated ?? false,
      points: items.map(({ variant: { id, effort }, value, score }) => {
        const chosen = id === active || id === pinned;
        const own = options.frontier
          ? frontIds.has(id) || chosen
            ? 1
            : 0.15
          : highlighting || !active || chosen
            ? 1
            : 0.45;
        return {
          id,
          effort,
          x: value,
          y: score,
          xText: formatMetric(value, metric),
          yText: formatMetric(score, "intelligence"),
          opacity: group * own,
          onFrontier: frontIds.has(id),
        };
      }),
      best,
      opacity: group * path,
      strong,
      labelOpacity,
    };
  });
  // Stable, so that families with equal scores keep the order of the source.
  lines.sort((a, b) => (b.points[b.best]?.y ?? 0) - (a.points[a.best]?.y ?? 0));

  const values = rows.map((row) => row.value);
  const scores = rows.map((row) => row.score);
  const high = Math.max(...values, 1e-6) * 1.08;
  const low = log ? Math.max(Math.min(...values) * 0.7, 1e-6) : 0;
  const floor = Math.max(0, Math.floor((Math.min(...scores, 30) - 4) / 10) * 10);
  const ceiling = Math.ceil((Math.max(...scores, 50) + 2) / 5) * 5;
  const unit = `${metricUnit(metric, options.code)}${log ? ", log scale" : ""}`;

  return {
    kind: "scatter",
    chart: options.chart,
    title,
    log,
    x: {
      title: `${METRICS[metric].label} (${unit})`,
      low,
      high,
      ticks: (log ? logTicks(low, high) : linearTicks(0, high)).map((value) => ({
        value,
        label: formatMetric(value, metric, true),
      })),
    },
    y: {
      title: metricLabel("intelligence", options.code),
      low: floor,
      high: ceiling,
      ticks: linearTicks(floor, ceiling).map((value) => ({ value, label: String(value) })),
    },
    lines,
    labels: options.labels,
    frontier: front.map((row) => ({ x: row.value, y: row.score })),
    cursor,
    pinned,
  };
}

function barModel(
  catalog: Catalog,
  options: BenchmarkOptions,
  emphasis: Emphasis,
  title: string,
  { benchmark: { metric }, rows }: ReturnType<typeof plot>,
): BarModel {
  const pinned = rows.find((row) => row.variant.id === emphasis.pinned)?.variant.id;
  const cursor = rows.find((row) => row.variant.id === emphasis.cursor)?.variant.id;
  const active = cursor ?? pinned;
  const focus = rows.some((row) => row.variant.family === emphasis.focus)
    ? emphasis.focus
    : undefined;
  // Highlights do not change the bars. The model list, the cursor and the pin do.
  const opacity = ({ id, family }: Variant) =>
    focus !== undefined
      ? family === focus
        ? 1
        : 0.25
      : !active || id === active || id === pinned
        ? 1
        : 0.45;

  const { grouped } = options;
  const direction = options.sort === "desc" ? -1 : 1;
  const groups = [...Map.groupBy(rows, (row) => (grouped ? row.variant.family : row.variant.id))]
    .map(([id, items]) => ({
      id,
      items: items.sort(byEffort),
      size: Math.max(...items.map((row) => row.value)),
    }))
    .sort((a, b) => (a.size - b.size) * direction)
    .map(({ id, items }) => {
      const { variant } = items[0] as Plotted;
      return {
        id,
        family: variant.family,
        name: variant.name.replace("Claude ", ""),
        color: colorOf(catalog, variant),
        bars: items.map(({ variant: bar, value }) => ({
          id: bar.id,
          effort: bar.effort,
          // Ungrouped bars name an effort without a letter in full.
          short:
            EFFORT_LETTERS[bar.effort] ?? (grouped ? bar.effortLabel.slice(0, 2) : bar.effortLabel),
          value,
          text: formatMetric(value, metric, true),
          strength: 0.62 + (0.38 * bar.effortOrder) / 70,
          opacity: opacity(bar),
        })),
      };
    });

  const max = Math.max(...rows.map((row) => row.value));
  const high = Math.max(max, 1e-6) * 1.15;
  return {
    kind: "bars",
    chart: options.chart,
    title,
    unit: metricUnit(metric, options.code),
    grouped,
    high,
    max,
    ticks: linearTicks(0, high).map((value) => ({
      value,
      label: formatMetric(value, metric, true),
    })),
    groups,
    cursor,
    pinned,
  };
}

export function benchmarkModel(
  catalog: Catalog,
  options: BenchmarkOptions,
  emphasis: Emphasis,
): BenchmarkModel {
  const chart = plot(catalog, options);
  const { benchmark, scatter, visible, rows } = chart;
  const title =
    scatter && !benchmark.scatter ? `${benchmark.label} vs intelligence` : benchmark.label;
  if (!rows.length) {
    const message = !options.selected.length
      ? "No models selected"
      : !visible.length
        ? "No reasoning levels enabled"
        : "No data for this view";
    return { kind: "empty", chart: options.chart, title, message };
  }
  return (scatter ? scatterModel : barModel)(catalog, options, emphasis, title, chart);
}

export function inspect(
  catalog: Catalog,
  options: BenchmarkOptions,
  emphasis: Emphasis,
): Inspection | undefined {
  const { benchmark, rows } = plot(catalog, options);
  const pinned = rows.find((row) => row.variant.id === emphasis.pinned)?.variant;
  const cursor = rows.find((row) => row.variant.id === emphasis.cursor)?.variant;
  const variant = cursor ?? pinned;
  if (!variant) return undefined;
  const { metric } = benchmark;
  const shown: Metric[] = [
    ...new Set<Metric>([
      "intelligence",
      metric,
      ...(metric === "cost" ? (["tokens", "time"] as const) : (["cost"] as const)),
    ]),
  ];
  const text = (of: Variant, key: Metric) => formatMetric(of[key], key);
  const multiplier = (hovered: number | null, selected: number | null) =>
    hovered === null || selected === null || selected === 0
      ? "—"
      : `${RATIO.format(hovered / selected)}×`;
  return {
    variant,
    color: colorOf(catalog, variant),
    pinned: pinned?.id === variant.id,
    values: shown.map((key) => [metricLabel(key, options.code), text(variant, key)]),
    comparison:
      pinned && cursor && pinned.id !== cursor.id
        ? {
            pinned,
            pinnedColor: colorOf(catalog, pinned),
            rows: shown.map((key) => ({
              label: metricLabel(key, options.code),
              selected: text(pinned, key),
              hovered: text(cursor, key),
              multiplier: multiplier(cursor[key], pinned[key]),
            })),
          }
        : undefined,
    url: `https://artificialanalysis.ai/models/${variant.id}`,
  };
}

/** Index of the same effort in `points`, else of the nearest one, the lower one on a tie. */
function sameEffort(points: { effort: string }[], effort: string, index: number): number {
  const same = points.findIndex((point) => point.effort === effort);
  if (same >= 0) return same;
  const wanted = EFFORT_ORDER[effort];
  // An effort without a known order keeps its position.
  if (wanted === undefined) return Math.min(index, points.length - 1);
  const gaps = points.map((point) => Math.abs((EFFORT_ORDER[point.effort] ?? Infinity) - wanted));
  return gaps.indexOf(Math.min(...gaps));
}

const clamp = (value: number, length: number) => Math.max(0, Math.min(length - 1, value));

export function moveCursor(
  model: BenchmarkModel,
  emphasis: Emphasis,
  families: number,
  efforts: number,
): string | undefined {
  if (model.kind === "empty") return undefined;
  const lists: { id: string; effort: string }[][] =
    model.kind === "scatter"
      ? model.lines.map((line) => line.points)
      : model.groups.map((group) => group.bars);
  const find = (id: string | undefined) => {
    for (const [list, points] of lists.entries()) {
      const index = points.findIndex((point) => point.id === id);
      if (index >= 0) return { list, index };
    }
    return undefined;
  };
  const from = find(emphasis.cursor) ?? find(emphasis.pinned);
  if (!from) return lists[0]?.[model.kind === "scatter" ? (model.lines[0]?.best ?? 0) : 0]?.id;

  let { index } = from;
  const list = clamp(from.list + families, lists.length);
  const points = lists[list] ?? [];
  if (list !== from.list)
    index = sameEffort(points, lists[from.list]?.[from.index]?.effort ?? "", index);
  return points[clamp(index + efforts, points.length)]?.id;
}

/** One variant for each family: the last one of the source, at the place of the first one. */
export function families(catalog: Catalog): Variant[] {
  return [...new Map(catalog.variants.map((variant) => [variant.family, variant])).values()];
}

/** By lab in the site's order, then the newest release, then the highest name. */
function pickerOrder(catalog: Catalog): (a: Variant, b: Variant) => number {
  const places = new Map(catalog.labs.map((lab, index) => [lab.id, index]));
  const place = (variant: Variant) => places.get(variant.lab) ?? catalog.labs.length;
  return (a, b) =>
    place(a) - place(b) ||
    LAB_NAMES.compare(a.labName, b.labName) ||
    LAB_NAMES.compare(b.released, a.released) ||
    MODEL_NAMES.compare(b.name, a.name);
}

interface Browse {
  /** Show also the models that are not selected. */
  all: boolean;
  /** With `all`, include open weights. */
  open: boolean;
  /** With `all`, include deprecated models. */
  older: boolean;
}

function pickerLists(catalog: Catalog) {
  const all = families(catalog);
  const byFamily = new Map(all.map((variant) => [variant.family, variant]));
  const order = pickerOrder(catalog);
  const curated = new Set([...catalog.frontier, ...catalog.notable].map((item) => item.family));
  const pick = (items: { family: string }[]) =>
    items.flatMap((item) => byFamily.get(item.family) ?? []).sort(order);
  return {
    all,
    order,
    frontier: pick(catalog.frontier),
    notable: pick(catalog.notable),
    others: all.filter((variant) => !curated.has(variant.family)).sort(order),
  };
}

/** Whether "Other" lists a model. A selected one is always there. */
function browsable(options: BenchmarkOptions, { all, open, older }: Browse) {
  const selected = new Set(options.selected);
  return (variant: Variant) =>
    selected.has(variant.family) ||
    (all && (open || !variant.open) && (older || !variant.deprecated));
}

export function modelSections(
  catalog: Catalog,
  query: string,
  options: BenchmarkOptions,
  browse: Browse,
): { id: "frontier" | "notable" | "other" | "search"; label: string; items: Variant[] }[] {
  const needle = query.trim().toLowerCase();
  const lists = pickerLists(catalog);
  const sections = needle
    ? [
        {
          id: "search" as const,
          label: "Results",
          items: lists.all
            .filter((variant) =>
              `${variant.name} ${variant.labName}`.toLowerCase().includes(needle),
            )
            .sort(lists.order),
        },
      ]
    : [
        { id: "frontier" as const, label: "Frontier", items: lists.frontier },
        { id: "notable" as const, label: "Notable", items: lists.notable },
        {
          id: "other" as const,
          label: "Other",
          items: lists.others.filter(browsable(options, browse)),
        },
      ];
  return sections.filter((section) => section.items.length > 0);
}

/** The families that the context menu calls listed. A search counts every family. */
export function listedFamilies(
  catalog: Catalog,
  query: string,
  options: BenchmarkOptions,
  browse: Browse,
): string[] {
  const { frontier, notable, others } = pickerLists(catalog);
  const rest = query.trim() ? others : others.filter(browsable(options, browse));
  return [...frontier, ...notable, ...rest].map((variant) => variant.family);
}

export function effortChips(
  catalog: Catalog,
  options: BenchmarkOptions,
): { effort: string; label: string; on: boolean }[] {
  const selected = new Set(options.selected);
  const variants = catalog.variants
    .filter((variant) => selected.has(variant.family))
    .sort((a, b) => a.effortOrder - b.effortOrder);
  return [...new Map(variants.map((variant) => [variant.effort, variant])).values()].map(
    ({ effort, effortLabel }) => ({
      effort,
      label: effort === "none" ? "none" : effortLabel.toLowerCase(),
      on: !options.excluded.includes(effort),
    }),
  );
}

export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** Remove the values when the list has them all, else add the missing ones. */
export function toggleAll(list: string[], values: string[]): string[] {
  return values.every((value) => list.includes(value))
    ? list.filter((item) => !values.includes(item))
    : [...new Set([...list, ...values])];
}

interface ModelAction {
  id: string;
  label: string;
  /** The action starts a new block of the menu. */
  separator?: boolean;
  /** Options to change. */
  options?: Partial<BenchmarkOptions>;
  /** The new highlights. */
  highlights?: string[];
}

export function modelActions(
  catalog: Catalog,
  options: BenchmarkOptions,
  emphasis: Emphasis,
  target: { family?: string; lab?: string },
  listed: string[],
): ModelAction[] {
  const all = families(catalog);
  const byFamily = new Map(all.map((variant) => [variant.family, variant]));
  const { selected } = options;
  const actions: ModelAction[] = [];
  const select = (id: string, label: string, next: string[], separator?: boolean) =>
    actions.push({ id, label, separator, options: { selected: next } });

  const model = byFamily.get(target.family ?? "");
  if (model) {
    const { family } = model;
    const verb = selected.includes(family) ? "Hide" : "Show";
    select("toggle-family", `${verb} this family`, toggle(selected, family));
    select("only-family", "Show only this family", [family]);
    select(
      "except-family",
      "Show all except this family",
      listed.filter((item) => item !== family),
    );
    actions.push({
      id: "highlight-family",
      label: `${emphasis.highlights.includes(family) ? "Unhighlight" : "Highlight"} this family`,
      highlights: toggle(emphasis.highlights, family),
    });
  }
  const lab = model?.lab ?? target.lab;
  if (lab) {
    const ofLab = (family: string) => byFamily.get(family)?.lab === lab;
    const name =
      catalog.labs.find((item) => item.id === lab)?.name ??
      all.find((variant) => variant.lab === lab)?.labName ??
      lab;
    const own = listed.filter(ofLab);
    select("show-lab", `Show all ${name}`, [...new Set([...selected, ...own])], Boolean(model));
    select(
      "hide-lab",
      `Hide ${name}`,
      selected.filter((family) => !ofLab(family)),
    );
    select("only-lab", `Show only ${name}`, own);
    select(
      "except-lab",
      `Show all except ${name}`,
      listed.filter((family) => !ofLab(family)),
    );
  }
  select("show-listed", "Show all listed models", [...listed], true);
  select("reset-selection", "Reset model selection", benchmarkDefaults(catalog).selected);
  select("clear-selection", "Clear model selection", []);
  if (emphasis.highlights.length)
    actions.push({ id: "clear-highlights", label: "Clear highlights", highlights: [] });
  return actions;
}
