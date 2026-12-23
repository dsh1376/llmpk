import { BENCHMARKS, benchmarkDefaults } from "./benchmarks.ts";
import type { BenchmarkId, BenchmarkOptions, Catalog, UsageOptions } from "./types.ts";
import {
  ALL_HARNESSES,
  PAIRS,
  USAGE_CHARTS,
  USAGE_DAYS,
  USAGE_METRICS,
  usageDefaults,
} from "./usage.ts";

export type Section = "benchmarks" | "usage";
export interface SiteView {
  section: Section;
  benchmarks: BenchmarkOptions;
  usage: UsageOptions;
}

export const SITE = "https://slopalytics.com";
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/** The site's address for a view. Like the site, it leaves out default values. */
export function siteLink(catalog: Catalog, view: SiteView): string {
  const query: string[] = [];
  const add = (key: string, value: string | number | boolean) => query.push(`${key}=${value}`);
  if (view.section === "usage") {
    const { usage } = view;
    const standard = usageDefaults();
    if (usage.chart !== standard.chart) add("chart", usage.chart);
    if (usage.days !== standard.days) add("days", usage.days);
    if (usage.all !== standard.all) add("all", usage.all);
    if (usage.vs) add("vs", usage.vs);
    if (usage.metric !== standard.metric) add("metric", usage.metric);
    if (!same(usage.selected, standard.selected)) add("harnesses", usage.selected.join(","));
  } else {
    const options = view.benchmarks;
    const standard = benchmarkDefaults(catalog);
    if (options.chart !== standard.chart) add("chart", options.chart);
    if (!same(options.selected, standard.selected)) add("models", options.selected.join(","));
    if (!same(options.excluded, standard.excluded))
      add("hide-reasoning", options.excluded.join(","));
    for (const key of ["scatter", "linear"] as const)
      if (options[key].length) add(key, options[key].join(","));
    for (const key of ["frontier", "code", "labels", "grouped", "sort"] as const)
      if (options[key] !== standard[key]) add(key, options[key]);
  }
  const path = view.section === "usage" ? "/usage" : "/";
  return `${SITE}${path}${query.length ? `?${query.join("&")}` : ""}`;
}

export function siteAddress(link: string): URL {
  const url = URL.parse(link.includes("://") ? link : `https://${link}`);
  if (url?.hostname !== "slopalytics.com" && url?.hostname !== "www.slopalytics.com")
    throw new Error("the link must be a slopalytics.com address");
  return url;
}
/** Read a site address. Unknown names and values fall back to the defaults, as on the site. */
export function parseSiteLink(catalog: Catalog, link: string): SiteView {
  const url = siteAddress(link);
  const get = (key: string) => url.searchParams.get(key);
  const list = <T extends string>(key: string, known: readonly T[], fallback: T[]): T[] =>
    get(key)
      ?.split(",")
      .flatMap((value) => known.find((item) => item === value) ?? []) ?? fallback;
  const one = <T extends string | number>(key: string, known: readonly T[]): T | undefined =>
    known.find((item) => `${item}` === get(key));
  const flag = (key: string, fallback: boolean) =>
    get(key) === "true" ? true : get(key) === "false" ? false : fallback;

  const standard = benchmarkDefaults(catalog);
  const charts: BenchmarkId[] = BENCHMARKS.map((chart) => chart.id);
  const usage = usageDefaults();
  return {
    section: url.pathname === "/usage" ? "usage" : "benchmarks",
    benchmarks: {
      chart: one("chart", charts) ?? standard.chart,
      selected: list(
        "models",
        catalog.variants.map((variant) => variant.family),
        standard.selected,
      ),
      excluded: list(
        "hide-reasoning",
        catalog.variants.map((variant) => variant.effort),
        standard.excluded,
      ),
      scatter: list(
        "scatter",
        BENCHMARKS.flatMap((chart) => (chart.toggle ? [chart.id] : [])),
        standard.scatter,
      ),
      linear: list(
        "linear",
        BENCHMARKS.flatMap((chart) => (chart.scatter || chart.toggle ? [chart.id] : [])),
        standard.linear,
      ),
      frontier: flag("frontier", standard.frontier),
      code: flag("code", standard.code),
      labels: flag("labels", standard.labels),
      grouped: flag("grouped", standard.grouped),
      sort: one("sort", ["asc", "desc"] as const) ?? standard.sort,
    },
    usage: {
      ...usage,
      chart:
        one(
          "chart",
          USAGE_CHARTS.map((chart) => chart.id),
        ) ?? usage.chart,
      days: one("days", USAGE_DAYS) ?? usage.days,
      all: flag("all", usage.all),
      vs: one(
        "vs",
        PAIRS.map((pair) => pair.id),
      ),
      metric:
        one(
          "metric",
          USAGE_METRICS.map((metric) => metric.id),
        ) ?? usage.metric,
      selected: list("harnesses", ALL_HARNESSES, usage.selected),
    },
  };
}
