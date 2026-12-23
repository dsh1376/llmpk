import { describe, expect, test } from "bun:test";
import {
  BENCHMARKS,
  benchmarkDefaults,
  benchmarkModel,
  colorOf,
  effortChips,
  families,
  formatMetric,
  inspect,
  isScatter,
  listedFamilies,
  modelActions,
  modelSections,
  moveCursor,
  toggle,
  toggleAll,
  visibleVariants,
} from "../../src/slop/benchmarks.ts";
import type {
  BarModel,
  BenchmarkOptions,
  Catalog,
  Emphasis,
  ScatterModel,
  Variant,
} from "../../src/slop/types.ts";

const EFFORTS = {
  none: ["Non-reasoning", 0],
  minimal: ["minimal", 10],
  low: ["low", 20],
  medium: ["medium", 30],
  default: ["Default", 35],
  high: ["high", 40],
  max: ["max", 60],
} as const;
const LAB_NAMES: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  kimi: "Kimi",
  beta: "Beta Labs",
  alpha: "Alpha Labs",
};
function variant(
  family: string,
  effort: keyof typeof EFFORTS,
  change: Partial<Variant> = {},
): Variant {
  const lab = change.lab ?? "openai";
  const [effortLabel, effortOrder] = EFFORTS[effort];
  return {
    id: `${family}-${effort}`,
    family,
    name: family,
    lab,
    labName: LAB_NAMES[lab] ?? lab,
    released: "2026-01-01",
    open: false,
    deprecated: false,
    effort,
    effortLabel,
    effortOrder,
    intelligence: null,
    cost: null,
    costTotal: null,
    tokens: null,
    tokensTotal: null,
    time: null,
    speed: null,
    inputPrice: null,
    outputPrice: null,
    context: null,
    code: null,
    ...change,
  };
}
const shade = (name: string) => ({ dark: `${name}-dark`, light: `${name}-light` });

const gpt = (effort: keyof typeof EFFORTS, change: Partial<Variant>) =>
  variant("gpt-x", effort, { name: "GPT-X", released: "2026-10-01", ...change });
const opus = (effort: keyof typeof EFFORTS, change: Partial<Variant>) =>
  variant("claude-opus-9", effort, {
    name: "Claude Opus 9",
    lab: "anthropic",
    released: "2026-11-01",
    ...change,
  });
const haiku = (effort: keyof typeof EFFORTS, change: Partial<Variant>) =>
  variant("claude-haiku-9", effort, {
    name: "Claude Haiku 9",
    lab: "anthropic",
    released: "2026-09-01",
    ...change,
  });

const catalog: Catalog = {
  // Haiku comes first in the source, so it wins a tie with GPT-X.
  variants: [
    haiku("minimal", { tokens: 400 }),
    haiku("default", { cost: 0.01, intelligence: 50, tokens: 500 }),
    gpt("low", { cost: 0.1, intelligence: 30, tokens: 1000 }),
    gpt("max", { cost: 10, intelligence: 50 }),
    gpt("high", { cost: 1, intelligence: 50, tokens: 3000, time: 125 }),
    opus("none", { cost: 0.001, intelligence: 10 }),
    opus("high", { cost: 2, intelligence: 60, tokens: 2000 }),
    variant("zero", "default", { cost: 0, intelligence: 5 }),
    variant("old", "default", {
      name: "Claude Old 1",
      lab: "anthropic",
      released: "2025-01-01",
      deprecated: true,
    }),
    variant("open-2", "default", { name: "Open 2", lab: "google", open: true }),
    variant("kimi-z", "default", { name: "Kimi Z", lab: "kimi" }),
    variant("m-9", "default", { name: "M 9", lab: "beta" }),
    variant("m-10", "default", { name: "M 10", lab: "beta" }),
    variant("solo", "default", { name: "Solo", lab: "alpha" }),
  ],
  frontier: [
    { family: "claude-opus-9", tier: "Large", color: shade("opus") },
    { family: "gpt-x", tier: "Large", color: shade("gpt") },
    { family: "claude-haiku-9", tier: "Small", color: shade("haiku") },
  ],
  notable: [{ family: "kimi-z", color: shade("kimi-z") }],
  labs: [
    { id: "openai", name: "OpenAI", color: shade("openai") },
    { id: "anthropic", name: "Anthropic", color: shade("anthropic") },
    { id: "google", name: "Google", color: shade("google") },
  ],
};

const none: Emphasis = { highlights: [] };
const options = (change: Partial<BenchmarkOptions> = {}): BenchmarkOptions => ({
  ...benchmarkDefaults(catalog),
  ...change,
});
function scatter(change: Partial<BenchmarkOptions> = {}, emphasis = none): ScatterModel {
  const model = benchmarkModel(catalog, options(change), emphasis);
  if (model.kind !== "scatter") throw new Error(`expected a scatter, not ${model.kind}`);
  return model;
}
function bars(change: Partial<BenchmarkOptions> = {}, emphasis = none): BarModel {
  const model = benchmarkModel(catalog, options({ chart: "tokens-task", ...change }), emphasis);
  if (model.kind !== "bars") throw new Error(`expected bars, not ${model.kind}`);
  return model;
}
const points = (model: ScatterModel) => model.lines.flatMap((line) => line.points);
const opacities = (items: { id: string; opacity: number }[]) =>
  Object.fromEntries(items.map((item) => [item.id, Math.round(item.opacity * 1000) / 1000]));

describe("registry and defaults", () => {
  test("lists the six charts of the site in its order", () => {
    expect(BENCHMARKS.map((chart) => [chart.id, chart.metric, chart.scatter])).toEqual([
      ["cost-intelligence", "cost", true],
      ["speed-intelligence", "time", true],
      ["tokens-task", "tokens", false],
      ["tokens-total", "tokensTotal", false],
      ["cost-task", "cost", false],
      ["cost-total", "costTotal", false],
    ]);
    expect(BENCHMARKS.filter((chart) => chart.toggle).map((chart) => chart.id)).toEqual([
      "tokens-task",
    ]);
  });

  test("selects the frontier families and leaves out non-reasoning", () => {
    expect(benchmarkDefaults(catalog)).toEqual({
      chart: "cost-intelligence",
      selected: ["claude-opus-9", "gpt-x", "claude-haiku-9"],
      excluded: ["none"],
      scatter: [],
      linear: [],
      frontier: false,
      code: false,
      labels: true,
      grouped: true,
      sort: "asc",
    });
  });

  test("shows a scatter for scatter charts and switched charts only", () => {
    expect(isScatter(options())).toBe(true);
    expect(isScatter(options(), "tokens-task")).toBe(false);
    expect(isScatter(options({ scatter: ["tokens-task"] }), "tokens-task")).toBe(true);
    // Only a chart with a switch can change.
    expect(isScatter(options({ scatter: ["cost-total"] }), "cost-total")).toBe(false);
  });

  test("takes the model color, else the lab color, else gray", () => {
    expect(colorOf(catalog, gpt("low", {}))).toEqual(shade("gpt"));
    expect(colorOf(catalog, variant("kimi-z", "default", { lab: "kimi" }))).toEqual(
      shade("kimi-z"),
    );
    expect(colorOf(catalog, variant("old", "default", { lab: "anthropic" }))).toEqual(
      shade("anthropic"),
    );
    expect(colorOf(catalog, variant("solo", "default", { lab: "alpha" }))).toEqual({
      light: "#637082",
      dark: "#a4adb9",
    });
  });
});

describe("formatMetric", () => {
  test("formats times as the site does", () => {
    expect(formatMetric(45.25, "time")).toBe("45.3s");
    expect(formatMetric(125, "time")).toBe("2m 5s");
    expect(formatMetric(3725, "time")).toBe("1h 2m");
    expect(formatMetric(50, "time", true)).toBe("50s");
    expect(formatMetric(100, "time", true)).toBe("1.7m");
    expect(formatMetric(7200, "time", true)).toBe("2h");
  });

  test("formats money with more digits below one dollar", () => {
    expect(formatMetric(0.5, "cost")).toBe("$0.50");
    expect(formatMetric(0.1234, "cost")).toBe("$0.123");
    expect(formatMetric(1234.5, "cost")).toBe("$1,234.50");
    expect(formatMetric(0.005, "cost", true)).toBe("$0.005");
    expect(formatMetric(10, "cost", true)).toBe("$10");
    expect(formatMetric(2000, "cost", true)).toBe("$2k");
    expect(formatMetric(1234.6, "costTotal")).toBe("$1,235");
    expect(formatMetric(1500, "costTotal", true)).toBe("$1.5k");
  });

  test("shortens counts and keeps one decimal of a score", () => {
    expect(formatMetric(1234, "tokens")).toBe("1.2k");
    expect(formatMetric(1234, "tokens", true)).toBe("1k");
    expect(formatMetric(2_500_000, "tokensTotal")).toBe("2.5M");
    expect(formatMetric(3e9, "tokensTotal", true)).toBe("3B");
    expect(formatMetric(61.25, "intelligence", true)).toBe("61.3");
    expect(formatMetric(146.845, "speed")).toBe("146.8");
    expect(formatMetric(null, "cost")).toBe("—");
  });
});

describe("visibleVariants", () => {
  test("keeps selected families without the excluded efforts", () => {
    expect(visibleVariants(catalog, options()).map((v) => v.id)).toEqual([
      "claude-haiku-9-minimal",
      "claude-haiku-9-default",
      "gpt-x-low",
      "gpt-x-max",
      "gpt-x-high",
      "claude-opus-9-high",
    ]);
  });

  test("replaces all six numbers with the coding evals when code is on", () => {
    const code = {
      intelligence: 70,
      cost: 3,
      costTotal: null,
      tokens: null,
      tokensTotal: 9,
      time: null,
    };
    const coded: Catalog = {
      ...catalog,
      variants: [
        gpt("low", { cost: 0.1, intelligence: 30, tokens: 1000, speed: 5, code }),
        gpt("high", { cost: 1, intelligence: 50 }),
      ],
    };
    const [first, second] = visibleVariants(coded, options({ code: true }));
    expect(first).toMatchObject({ ...code, speed: 5 });
    // A model without coding evals has no numbers at all.
    expect(second).toMatchObject({ intelligence: null, cost: null, tokens: null });
    expect(coded.variants[1]?.cost).toBe(1);
  });
});

describe("scatter", () => {
  test("orders lines by best score and keeps the source order on a tie", () => {
    const model = scatter();
    expect(model.lines.map((line) => line.name)).toEqual(["Opus 9", "Haiku 9", "GPT-X"]);
    const gptLine = model.lines[2];
    expect(gptLine?.points.map((point) => point.effort)).toEqual(["low", "high", "max"]);
    // High and max both score 50, so the label stays at the lower effort.
    expect(gptLine?.best).toBe(1);
  });

  test("builds the log axis, its ticks and the score axis", () => {
    const model = scatter();
    expect(model.log).toBe(true);
    expect(model.x.low).toBeCloseTo(0.007);
    expect(model.x.high).toBeCloseTo(10.8);
    expect(model.x.ticks.map((tick) => tick.label)).toEqual([
      "$0.01",
      "$0.02",
      "$0.05",
      "$0.1",
      "$0.2",
      "$0.5",
      "$1",
      "$2",
      "$5",
      "$10",
    ]);
    expect([model.y.low, model.y.high]).toEqual([20, 65]);
    expect(model.y.ticks.map((tick) => tick.label)).toEqual(["20", "30", "40", "50", "60"]);
    expect(model.x.title).toBe("Cost per task (USD, log scale)");
    expect(model.y.title).toBe("Intelligence index");
    expect(model.title).toBe("Cost vs intelligence");
  });

  test("uses denser log ticks below one and a half decades", () => {
    const narrow: Catalog = {
      ...catalog,
      variants: [
        gpt("low", { cost: 1, intelligence: 30 }),
        gpt("high", { cost: 2, intelligence: 40 }),
      ],
    };
    const model = benchmarkModel(narrow, options(), none) as ScatterModel;
    expect(model.x.ticks.map((tick) => tick.label)).toEqual(["$0.7", "$1", "$1.5", "$2"]);
  });

  test("leaves a zero cost out of the log scale but keeps it on the linear one", () => {
    const selected = ["gpt-x", "zero"];
    expect(points(scatter({ selected })).map((point) => point.id)).not.toContain("zero-default");
    const linear = scatter({ selected, linear: ["cost-intelligence"] });
    expect(points(linear).map((point) => point.id)).toContain("zero-default");
    expect(linear.log).toBe(false);
    expect(linear.x.low).toBe(0);
    expect(linear.x.ticks.map((tick) => tick.label)).toEqual(["$0", "$5", "$10"]);
    expect(linear.x.title).toBe("Cost per task (USD)");
  });

  test("prints the crosshair values of a point", () => {
    const point = points(scatter()).find((item) => item.id === "gpt-x-high");
    expect(point).toMatchObject({ x: 1, y: 50, xText: "$1.00", yText: "50" });
  });

  test("draws the Pareto line through variants that nothing beats", () => {
    const model = scatter({ frontier: true });
    // GPT-X high costs more than Haiku for the same score, so it is not on the line.
    expect(model.frontier).toEqual([
      { x: 0.01, y: 50 },
      { x: 2, y: 60 },
    ]);
    expect(
      points(model)
        .filter((point) => point.onFrontier)
        .map((point) => point.id),
    ).toEqual(["claude-opus-9-high", "claude-haiku-9-default"]);
    expect(opacities(points(model))).toEqual({
      "claude-opus-9-high": 1,
      "claude-haiku-9-default": 1,
      "gpt-x-low": 0.15,
      "gpt-x-high": 0.15,
      "gpt-x-max": 0.15,
    });
    expect(model.lines.map((line) => [line.opacity, line.labelOpacity])).toEqual([
      [0.25, 1],
      [0.25, 1],
      [0.08, 0.2],
    ]);
    expect(scatter().frontier).toEqual([]);
  });

  test("dims the whole family that is not highlighted, path and points", () => {
    const model = scatter({}, { highlights: ["claude-opus-9"] });
    const [opusLine, haikuLine] = model.lines;
    expect([opusLine?.strong, opusLine?.opacity, opusLine?.labelOpacity]).toEqual([true, 1, 1]);
    expect(haikuLine?.opacity).toBeCloseTo(0.12);
    expect(haikuLine?.points[0]?.opacity).toBeCloseTo(0.15);
    expect(haikuLine?.labelOpacity).toBe(0.4);
  });

  test("treats the family under the picker cursor as highlighted", () => {
    const model = scatter({}, { highlights: [], focus: "gpt-x" });
    expect(model.lines.map((line) => line.strong)).toEqual([false, false, true]);
  });

  test("dims the other points under a cursor and ignores a hidden variant", () => {
    const model = scatter({}, { highlights: [], cursor: "gpt-x-low", pinned: "gpt-x-max" });
    expect([model.cursor, model.pinned]).toEqual(["gpt-x-low", "gpt-x-max"]);
    expect(opacities(points(model))).toEqual({
      "claude-opus-9-high": 0.45,
      "claude-haiku-9-default": 0.45,
      "gpt-x-low": 1,
      "gpt-x-high": 0.45,
      "gpt-x-max": 1,
    });
    const hidden = scatter({}, { highlights: ["solo"], cursor: "claude-opus-9-none" });
    expect(hidden.cursor).toBeUndefined();
    expect(points(hidden).every((point) => point.opacity === 1)).toBe(true);
  });

  test("names a switched chart and formats a time axis", () => {
    const tokens = scatter({ chart: "tokens-task", scatter: ["tokens-task"] });
    expect(tokens.title).toBe("Tokens per task vs intelligence");
    const times: Catalog = {
      ...catalog,
      variants: [
        gpt("low", { time: 50, intelligence: 30 }),
        gpt("high", { time: 2000, intelligence: 40 }),
      ],
    };
    const model = benchmarkModel(times, options({ chart: "speed-intelligence" }), none);
    expect((model as ScatterModel).x.ticks.map((tick) => tick.label)).toEqual([
      "50s",
      "1.7m",
      "3.3m",
      "8.3m",
      "16.7m",
      "33.3m",
    ]);
    expect((model as ScatterModel).x.title).toBe("Time per task (lower is better, log scale)");
  });
});

describe("bars", () => {
  test("groups by model, sorted by the largest value of each group", () => {
    const model = bars();
    expect(model.groups.map((group) => [group.name, group.bars.map((bar) => bar.text)])).toEqual([
      ["Haiku 9", ["400", "500"]],
      ["Opus 9", ["2k"]],
      ["GPT-X", ["1k", "3k"]],
    ]);
    expect(bars({ sort: "desc" }).groups.map((group) => group.name)).toEqual([
      "GPT-X",
      "Opus 9",
      "Haiku 9",
    ]);
    expect(model.unit).toBe("output tokens");
    expect([model.max, model.high]).toEqual([3000, 3000 * 1.15]);
    expect(model.ticks.map((tick) => tick.label)).toEqual(["0", "1k", "2k", "3k"]);
  });

  test("shortens efforts to letters and sets the strength by effort", () => {
    const [first, , last] = bars().groups;
    expect(first?.bars.map((bar) => bar.short)).toEqual(["mi", "D"]);
    expect(last?.bars.map((bar) => bar.short)).toEqual(["L", "H"]);
    expect(last?.bars[0]?.strength).toBeCloseTo(0.62 + (0.38 * 20) / 70);
  });

  test("shows one bar for each variant when not grouped", () => {
    const model = bars({ grouped: false });
    expect(model.groups.map((group) => group.id)).toEqual([
      "claude-haiku-9-minimal",
      "claude-haiku-9-default",
      "gpt-x-low",
      "claude-opus-9-high",
      "gpt-x-high",
    ]);
    // Without a letter, an ungrouped bar names the effort in full.
    expect(model.groups[0]?.bars[0]?.short).toBe("minimal");
  });

  test("dims for the cursor and the picker, not for highlights", () => {
    const all = (model: BarModel) => opacities(model.groups.flatMap((group) => group.bars));
    const lit = bars({}, { highlights: ["gpt-x"] });
    expect(Object.values(all(lit))).toEqual([1, 1, 1, 1, 1]);
    const chosen = bars({}, { highlights: [], cursor: "gpt-x-low", pinned: "claude-opus-9-high" });
    expect(all(chosen)).toMatchObject({
      "gpt-x-low": 1,
      "claude-opus-9-high": 1,
      "gpt-x-high": 0.45,
    });
    const focused = bars({}, { highlights: [], focus: "claude-opus-9" });
    expect(all(focused)).toMatchObject({ "claude-opus-9-high": 1, "gpt-x-low": 0.25 });
  });

  test("renames the run totals for the coding evals", () => {
    const code = {
      intelligence: 1,
      cost: 1,
      costTotal: 1,
      tokens: 1,
      tokensTotal: 9,
      time: 1,
    };
    const coded: Catalog = { ...catalog, variants: [gpt("low", { code })] };
    const model = benchmarkModel(coded, options({ chart: "tokens-total", code: true }), none);
    expect((model as BarModel).unit).toBe("output tokens, coding evals run");
  });

  test("says why nothing shows", () => {
    const message = (change: Partial<BenchmarkOptions>) => {
      const model = benchmarkModel(catalog, options(change), none);
      return model.kind === "empty" ? model.message : model.kind;
    };
    expect(message({ selected: [] })).toBe("No models selected");
    expect(message({ selected: ["claude-opus-9"], excluded: ["none", "high"] })).toBe(
      "No reasoning levels enabled",
    );
    expect(message({ chart: "cost-total" })).toBe("No data for this view");
  });
});

describe("inspect", () => {
  test("lists the metrics of the chart for the cursor", () => {
    const tooltip = inspect(catalog, options(), { highlights: [], cursor: "gpt-x-high" });
    expect(tooltip?.values).toEqual([
      ["Intelligence index", "50"],
      ["Cost per task", "$1.00"],
      ["Tokens per task", "3k"],
      ["Time per task", "2m 5s"],
    ]);
    expect(tooltip?.pinned).toBe(false);
    expect(tooltip?.comparison).toBeUndefined();
    expect(tooltip?.url).toBe("https://artificialanalysis.ai/models/gpt-x-high");
    const tokens = inspect(catalog, options({ chart: "tokens-task" }), {
      highlights: [],
      pinned: "gpt-x-high",
    });
    expect(tokens?.pinned).toBe(true);
    expect(tokens?.values.map(([label]) => label)).toEqual([
      "Intelligence index",
      "Tokens per task",
      "Cost per task",
    ]);
  });

  test("compares the cursor with the pinned variant", () => {
    const tooltip = inspect(catalog, options(), {
      highlights: [],
      pinned: "claude-opus-9-high",
      cursor: "gpt-x-high",
    });
    expect(tooltip?.variant.id).toBe("gpt-x-high");
    expect(tooltip?.comparison?.pinned.id).toBe("claude-opus-9-high");
    expect(tooltip?.comparison?.rows).toEqual([
      { label: "Intelligence index", selected: "60", hovered: "50", multiplier: "0.833×" },
      { label: "Cost per task", selected: "$2.00", hovered: "$1.00", multiplier: "0.5×" },
      { label: "Tokens per task", selected: "2k", hovered: "3k", multiplier: "1.5×" },
      { label: "Time per task", selected: "—", hovered: "2m 5s", multiplier: "—" },
    ]);
  });

  test("shows nothing without a visible cursor or pin", () => {
    expect(inspect(catalog, options(), none)).toBeUndefined();
    expect(inspect(catalog, options(), { highlights: [], cursor: "solo-default" })).toBeUndefined();
  });
});

describe("moveCursor", () => {
  const model = scatter();
  const move = (emphasis: Partial<Emphasis>, lines: number, efforts: number) =>
    moveCursor(model, { highlights: [], ...emphasis }, lines, efforts);

  test("starts at the best point of the first line", () => {
    expect(move({}, 1, 0)).toBe("claude-opus-9-high");
    expect(move({ cursor: "claude-opus-9-none" }, 0, 1)).toBe("claude-opus-9-high");
  });

  test("keeps the effort across lines, else takes the nearest one", () => {
    expect(move({ cursor: "claude-opus-9-high" }, 1, 0)).toBe("claude-haiku-9-default");
    expect(move({ cursor: "claude-opus-9-high" }, 2, 0)).toBe("gpt-x-high");
    expect(move({ cursor: "gpt-x-max" }, -1, 0)).toBe("claude-haiku-9-default");
  });

  test("stops at both ends of the lines and of the efforts", () => {
    expect(move({ cursor: "claude-opus-9-high" }, -5, 0)).toBe("claude-opus-9-high");
    expect(move({ cursor: "gpt-x-low" }, 0, -1)).toBe("gpt-x-low");
    expect(move({ cursor: "gpt-x-low" }, 0, 1)).toBe("gpt-x-high");
    expect(move({ cursor: "gpt-x-low" }, 0, 9)).toBe("gpt-x-max");
  });

  test("moves from the pin when there is no cursor", () => {
    expect(move({ pinned: "gpt-x-low" }, 0, 1)).toBe("gpt-x-high");
  });

  test("starts bars at the first bar of the first group", () => {
    expect(moveCursor(bars(), none, 0, 1)).toBe("claude-haiku-9-minimal");
    expect(moveCursor(bars(), { highlights: [], cursor: "claude-haiku-9-default" }, 2, 0)).toBe(
      "gpt-x-high",
    );
    const empty = benchmarkModel(catalog, options({ selected: [] }), none);
    expect(moveCursor(empty, none, 1, 0)).toBeUndefined();
  });
});

describe("model lists", () => {
  const closed = { all: false, open: false, older: false };
  const names = (query: string, change: Partial<BenchmarkOptions> = {}, browse = closed) =>
    modelSections(catalog, query, options(change), browse).map((section) => [
      section.label,
      section.items.map((item) => item.family),
    ]);

  test("takes the last variant of a family at the place of the first", () => {
    const all = families(catalog);
    expect(all.slice(0, 3).map((item) => item.id)).toEqual([
      "claude-haiku-9-default",
      "gpt-x-high",
      "claude-opus-9-high",
    ]);
  });

  test("orders curated models by lab and release, and drops empty sections", () => {
    expect(names("")).toEqual([
      ["Frontier", ["gpt-x", "claude-opus-9", "claude-haiku-9"]],
      ["Notable", ["kimi-z"]],
    ]);
  });

  test("adds other models by the browse switches and keeps selected ones", () => {
    const other = (browse: typeof closed, change: Partial<BenchmarkOptions> = {}) =>
      names("", change, browse).find(([label]) => label === "Other")?.[1];
    // Labs outside the site's list come last, by name; then the higher number first.
    expect(other({ ...closed, all: true })).toEqual(["zero", "solo", "m-10", "m-9"]);
    expect(other({ all: true, open: true, older: true })).toEqual([
      "zero",
      "old",
      "open-2",
      "solo",
      "m-10",
      "m-9",
    ]);
    // The two switches do nothing until all models show.
    expect(other({ all: false, open: true, older: true })).toBeUndefined();
    expect(other(closed, { selected: ["old"] })).toEqual(["old"]);
  });

  test("searches names and labs in one list", () => {
    expect(names("  CLAUDE ")).toEqual([["Results", ["claude-opus-9", "claude-haiku-9", "old"]]]);
    expect(names("alpha labs")).toEqual([["Results", ["solo"]]]);
    expect(names("nothing")).toEqual([]);
  });

  test("counts every family as listed during a search", () => {
    expect(listedFamilies(catalog, "", options(), closed)).toEqual([
      "gpt-x",
      "claude-opus-9",
      "claude-haiku-9",
      "kimi-z",
    ]);
    expect(listedFamilies(catalog, "solo", options(), closed)).toHaveLength(
      families(catalog).length,
    );
  });

  test("offers the efforts of the selected families", () => {
    expect(effortChips(catalog, options())).toEqual([
      { effort: "none", label: "none", on: false },
      { effort: "minimal", label: "minimal", on: true },
      { effort: "low", label: "low", on: true },
      { effort: "default", label: "default", on: true },
      { effort: "high", label: "high", on: true },
      { effort: "max", label: "max", on: true },
    ]);
  });

  test("toggles one value or a set of values without changing the input", () => {
    const list = ["a", "b"];
    expect(toggle(list, "a")).toEqual(["b"]);
    expect(toggle(list, "c")).toEqual(["a", "b", "c"]);
    expect(toggleAll(list, ["a", "b"])).toEqual([]);
    expect(toggleAll(list, ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(list).toEqual(["a", "b"]);
  });
});

describe("modelActions", () => {
  const listed = ["gpt-x", "claude-opus-9", "claude-haiku-9", "kimi-z"];
  const actions = (target: { family?: string; lab?: string }, emphasis = none) =>
    modelActions(catalog, options(), emphasis, target, listed);
  const patch = (target: { family?: string; lab?: string }, label: string) =>
    actions(target).find((action) => action.label === label)?.options?.selected;

  test("offers family, lab and list actions for a model", () => {
    const target = { family: "claude-opus-9" };
    expect(actions(target).map((action) => [action.label, Boolean(action.separator)])).toEqual([
      ["Hide this family", false],
      ["Show only this family", false],
      ["Show all except this family", false],
      ["Highlight this family", false],
      ["Show all Anthropic", true],
      ["Hide Anthropic", false],
      ["Show only Anthropic", false],
      ["Show all except Anthropic", false],
      ["Show all listed models", true],
      ["Reset model selection", false],
      ["Clear model selection", false],
    ]);
    expect(patch(target, "Hide this family")).toEqual(["gpt-x", "claude-haiku-9"]);
    expect(patch(target, "Show all except this family")).toEqual([
      "gpt-x",
      "claude-haiku-9",
      "kimi-z",
    ]);
    expect(patch(target, "Show only Anthropic")).toEqual(["claude-opus-9", "claude-haiku-9"]);
    expect(patch(target, "Show all except Anthropic")).toEqual(["gpt-x", "kimi-z"]);
    expect(patch(target, "Reset model selection")).toEqual(benchmarkDefaults(catalog).selected);
    expect(actions(target)[3]?.highlights).toEqual(["claude-opus-9"]);
  });

  test("hides every family of a lab, also one that the list does not show", () => {
    const hidden = modelActions(
      catalog,
      options({ selected: ["old", "gpt-x"] }),
      none,
      { lab: "anthropic" },
      listed,
    ).find((action) => action.label === "Hide Anthropic");
    expect(hidden?.options?.selected).toEqual(["gpt-x"]);
  });

  test("shows list actions alone without a target, and clears highlights", () => {
    expect(actions({}).map((action) => action.label)).toEqual([
      "Show all listed models",
      "Reset model selection",
      "Clear model selection",
    ]);
    expect(actions({}, { highlights: ["gpt-x"] }).at(-1)).toMatchObject({
      label: "Clear highlights",
      highlights: [],
    });
    expect(actions({ lab: "openai" })[0]).toMatchObject({
      label: "Show all OpenAI",
      separator: false,
    });
  });
});
