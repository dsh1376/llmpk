import {
  BENCHMARKS,
  benchmarkDefaults,
  benchmarkModel,
  isScatter,
  moveCursor,
  toggle,
} from "../slop/benchmarks.ts";
import { parseSiteLink, type Section, type SiteView } from "../slop/link.ts";
import type {
  BalanceHistory,
  BenchmarkModel,
  BenchmarkOptions,
  Catalog,
  Emphasis,
  UsageEmphasis,
  UsageModel,
  UsageOptions,
  UsageSnapshot,
} from "../slop/types.ts";
import {
  canShowAll,
  PAIRS,
  USAGE_CHARTS,
  USAGE_DAYS,
  USAGE_METRICS,
  usageDefaults,
  usageModel,
} from "../slop/usage.ts";
import { type Menu, menuKey, openMenu, type Picker, pickerKey } from "./picker.ts";

export interface UsageData {
  snapshot: UsageSnapshot;
  history?: BalanceHistory;
  warning?: string;
}
/** State of a board that shows charts with their own options in place of a list. */
export interface Explorer extends SiteView {
  catalog: Catalog;
  emphasis: Emphasis;
  usageEmphasis: UsageEmphasis;
  /** The site loads usage data only when its section opens. */
  usageData?: UsageData;
  usageLoading?: boolean;
  usageError?: string;
  /** Model or harness list. */
  picker?: Picker;
  /** Actions for one model. */
  menu?: Menu;
}

export function createExplorer(catalog: Catalog, link?: string): Explorer {
  const view = link
    ? parseSiteLink(catalog, link)
    : {
        section: "benchmarks" as const,
        benchmarks: benchmarkDefaults(catalog),
        usage: usageDefaults(),
      };
  return { ...view, catalog, emphasis: { highlights: [] }, usageEmphasis: {} };
}
/**
 * Use new data and keep the options, except models that the source no longer has. The first
 * data opens the view of `link`.
 */
export function refreshExplorer(
  old: Explorer | undefined,
  catalog: Catalog,
  link?: string,
): Explorer {
  if (!old) return createExplorer(catalog, link);
  const known = new Set(catalog.variants.map((variant) => variant.family));
  const before = benchmarkDefaults(old.catalog).selected;
  const { selected } = old.benchmarks;
  const untouched = selected.length === before.length && before.every((f) => selected.includes(f));
  return {
    ...old,
    catalog,
    benchmarks: {
      ...old.benchmarks,
      selected: untouched
        ? benchmarkDefaults(catalog).selected
        : selected.filter((family) => known.has(family)),
    },
  };
}

export const benchmarkOf = (state: Explorer): BenchmarkModel =>
  benchmarkModel(state.catalog, state.benchmarks, state.emphasis);
export const usageOf = (state: Explorer): UsageModel | undefined =>
  state.usageData &&
  usageModel(
    state.catalog,
    state.usageData.snapshot,
    state.usageData.history,
    state.usage,
    state.usageEmphasis,
  );
/** The variant that details, the menu and copy act on. */
export function inspectedId(state: Explorer, model = benchmarkOf(state)): string | undefined {
  if (model.kind === "empty") return;
  return model.cursor ?? model.pinned;
}

/** The name that copy uses: the variant, or the emphasized series in Usage. */
export function selectionName(state: Explorer): string | undefined {
  if (state.section === "usage") {
    const model = usageOf(state);
    return model?.series.find((series) => series.id === model.focus)?.name;
  }
  const id = inspectedId(state);
  const variant = state.catalog.variants.find((item) => item.id === id);
  return variant && `${variant.name} [${variant.effortLabel}]`;
}

export const setBenchmarks = (state: Explorer, change: Partial<BenchmarkOptions>): Explorer => ({
  ...state,
  benchmarks: { ...state.benchmarks, ...change },
});
/** A day index belongs to one list of days, so it does not survive a change of the list. */
export function setUsage(state: Explorer, change: Partial<UsageOptions>): Explorer {
  const daysChange =
    "chart" in change ||
    "days" in change ||
    "all" in change ||
    "vs" in change ||
    ("metric" in change && state.usage.chart === "balance");
  return {
    ...state,
    usage: { ...state.usage, ...change },
    usageEmphasis: {
      day: daysChange ? undefined : state.usageEmphasis.day,
      focus: "chart" in change || "vs" in change ? undefined : state.usageEmphasis.focus,
    },
  };
}
export function setSection(state: Explorer, section: Section): Explorer {
  if (section === state.section) return state;
  return { ...state, section, picker: undefined, menu: undefined };
}
export function setScatter(state: Explorer, on: boolean): Explorer {
  const { chart, scatter } = state.benchmarks;
  const others = scatter.filter((id) => id !== chart);
  return setBenchmarks(state, { scatter: on ? [...others, chart] : others });
}
export function setLog(state: Explorer, on: boolean): Explorer {
  const { chart, linear } = state.benchmarks;
  const others = linear.filter((id) => id !== chart);
  return setBenchmarks(state, { linear: on ? others : [...others, chart] });
}
export const isLog = (options: BenchmarkOptions) => !options.linear.includes(options.chart);
/** A click selects a point first. A second click pins it. */
export function selectPoint(state: Explorer, id: string): Explorer {
  if (state.emphasis.cursor === id) return togglePin(state);
  return { ...state, emphasis: { ...state.emphasis, cursor: id } };
}
export function togglePin(state: Explorer): Explorer {
  const id = inspectedId(state);
  if (!id) return state;
  const pinned = state.emphasis.pinned === id ? undefined : id;
  return { ...state, emphasis: { ...state.emphasis, cursor: id, pinned } };
}
export const toggleHighlight = (state: Explorer, family: string): Explorer => ({
  ...state,
  emphasis: { ...state.emphasis, highlights: toggle(state.emphasis.highlights, family) },
});
export const inspectDay = (state: Explorer, day: number): Explorer => ({
  ...state,
  usageEmphasis: { ...state.usageEmphasis, day },
});
export const toggleFocus = (state: Explorer, id: string): Explorer => ({
  ...state,
  usageEmphasis: {
    ...state.usageEmphasis,
    focus: state.usageEmphasis.focus === id ? undefined : id,
  },
});

const cycle = <T>(items: readonly T[], current: T, delta: number): T =>
  items[(items.indexOf(current) + delta + items.length) % items.length] as T;
export function moveFamily(state: Explorer, families: number, efforts: number): Explorer {
  const cursor = moveCursor(benchmarkOf(state), state.emphasis, families, efforts);
  return cursor ? { ...state, emphasis: { ...state.emphasis, cursor } } : state;
}
function moveDay(state: Explorer, delta: number): Explorer {
  const model = usageOf(state);
  if (!model?.days.length) return state;
  const last = model.days.length - 1;
  const from = model.day ?? (model.kind === "balance" && model.shown >= 0 ? model.shown : last);
  return inspectDay(state, Math.max(0, Math.min(last, from + delta)));
}
function moveFocus(state: Explorer, delta: number): Explorer {
  const model = usageOf(state);
  // The ranking shows the largest share first. The stack starts at the bottom.
  const ids = (model?.kind === "share" ? model.ranking : (model?.series ?? [])).map((s) => s.id);
  if (!ids.length) return state;
  const at = ids.indexOf(state.usageEmphasis.focus ?? "");
  const next = at < 0 ? (delta > 0 ? 0 : ids.length - 1) : at + delta;
  const focus = ids[Math.max(0, Math.min(ids.length - 1, next))];
  return { ...state, usageEmphasis: { ...state.usageEmphasis, focus } };
}

function benchmarkKey(state: Explorer, key: string): Explorer {
  const options = state.benchmarks;
  const scatter = isScatter(options);
  const charts = BENCHMARKS.map((chart) => chart.id);
  const far = Number.MAX_SAFE_INTEGER;
  switch (key) {
    case "m":
    case "M":
      return setBenchmarks(state, { chart: cycle(charts, options.chart, key === "m" ? 1 : -1) });
    case "up":
      return moveFamily(state, -1, 0);
    case "down":
      return moveFamily(state, 1, 0);
    case "left":
      return moveFamily(state, 0, -1);
    case "right":
      return moveFamily(state, 0, 1);
    case "first":
      return moveFamily(state, -far, 0);
    case "last":
      return moveFamily(state, far, 0);
    case "pageup":
      return moveFamily(state, -10, 0);
    case "pagedown":
      return moveFamily(state, 10, 0);
    case "space":
      return togglePin(state);
    case "f": {
      const id = inspectedId(state);
      const variant = state.catalog.variants.find((item) => item.id === id);
      return variant ? toggleHighlight(state, variant.family) : state;
    }
    case "c":
      return setBenchmarks(state, { code: !options.code });
    case "p":
      return scatter ? setBenchmarks(state, { frontier: !options.frontier }) : state;
    case "s":
      return scatter ? setLog(state, !isLog(options)) : state;
    case "n":
      return scatter ? setBenchmarks(state, { labels: !options.labels }) : state;
    case "t":
      return BENCHMARKS.find((chart) => chart.id === options.chart)?.toggle
        ? setScatter(state, !scatter)
        : state;
    case "v":
      return scatter ? state : setBenchmarks(state, { grouped: !options.grouped });
    case "o":
      return scatter
        ? state
        : setBenchmarks(state, { sort: options.sort === "asc" ? "desc" : "asc" });
    default:
      return state;
  }
}
function usageKey(state: Explorer, key: string): Explorer {
  const { usage } = state;
  const balance = usage.chart === "balance";
  switch (key) {
    case "m":
    case "M":
      return setUsage(state, {
        chart: cycle(
          USAGE_CHARTS.map((chart) => chart.id),
          usage.chart,
          key === "m" ? 1 : -1,
        ),
      });
    case "left":
      return moveDay(state, -1);
    case "right":
      return moveDay(state, 1);
    case "pageup":
      return moveDay(state, -10);
    case "pagedown":
      return moveDay(state, 10);
    case "first":
      return moveDay(state, -Number.MAX_SAFE_INTEGER);
    case "last":
      return moveDay(state, Number.MAX_SAFE_INTEGER);
    case "up":
      return moveFocus(state, -1);
    case "down":
      return moveFocus(state, 1);
    case "t":
      return setUsage(state, {
        metric: cycle(
          USAGE_METRICS.map((metric) => metric.id),
          usage.metric,
          1,
        ),
      });
    case "w": {
      const all = balance && canShowAll(usage, state.usageData?.history);
      const spans = all ? [...USAGE_DAYS, "all" as const] : USAGE_DAYS;
      const next = cycle<number | "all">(spans, all && usage.all ? "all" : usage.days, 1);
      if (next === "all") return setUsage(state, { all: true });
      const days = next as UsageOptions["days"];
      return setUsage(state, balance ? { days, all: false } : { days });
    }
    case "b":
      return balance
        ? setUsage(state, { vs: cycle([undefined, ...PAIRS.map((pair) => pair.id)], usage.vs, 1) })
        : state;
    case "v":
      return usage.chart === "models" ? setUsage(state, { allModels: !usage.allModels }) : state;
    default:
      return state;
  }
}

/** Without an open layer, Esc clears what the chart emphasizes. */
function clearEmphasis(state: Explorer): Explorer {
  if (state.section === "usage") return { ...state, usageEmphasis: {} };
  return { ...state, emphasis: { highlights: [] } };
}

/**
 * Apply one key. `key` is a printable character or a name such as `up`, `space` or `esc`.
 * The result is the same object when the key does nothing.
 */
export function explorerKey(state: Explorer, key: string): Explorer {
  if (state.menu) return menuKey(state, key);
  if (state.picker) {
    const next = pickerKey(state, key);
    if (next) return next;
  }
  if (key === "esc") return clearEmphasis(state);
  if (key === "u") return setSection(state, state.section === "usage" ? "benchmarks" : "usage");
  if (key === "/") return { ...state, picker: { query: "", editing: true, browse: {} } };
  if (key === "a" && state.section === "benchmarks") {
    const id = inspectedId(state);
    const variant = state.catalog.variants.find((item) => item.id === id);
    return openMenu(state, variant);
  }
  return state.section === "usage" ? usageKey(state, key) : benchmarkKey(state, key);
}
/** Text goes to the search field, so letters are not commands. */
export const isTyping = (state: Explorer | undefined): boolean =>
  Boolean(state?.picker?.editing && !state.menu && state.section === "benchmarks");
