import { formatValue } from "../model.ts";
import { BENCHMARKS, inspect, isScatter } from "../slop/benchmarks.ts";
import type { BenchmarkModel, Inspection, UsageModel } from "../slop/types.ts";
import {
  canShowAll,
  methodology,
  PAIRS,
  USAGE_CHARTS,
  USAGE_DAYS,
  USAGE_METRICS,
} from "../slop/usage.ts";
import { barView } from "./bars.ts";
import {
  benchmarkOf,
  type Explorer,
  isLog,
  setBenchmarks,
  setLog,
  setScatter,
  setSection,
  setUsage,
  usageOf,
} from "./explorer.ts";
import { fitItems, widthOf, wrap, wrapUrl } from "./layout.ts";
import { menuView, pickerView } from "./picker.ts";
import { scatterView } from "./scatter.ts";
import { type Block, cell, type Hit, type Line, type Part, pad, shift } from "./text.ts";
import { usageView } from "./usageview.ts";

/** Names for the tab line when the full ones do not fit. */
const SHORT: Record<string, string> = {
  "cost-intelligence": "Cost/IQ",
  "speed-intelligence": "Time/IQ",
  "tokens-task": "Tokens",
  "tokens-total": "Total tokens",
  "cost-task": "Cost",
  "cost-total": "Total cost",
  balance: "Head to head",
};
/** Below this body height the option line gives its row to the chart. */
const OPTIONS_HEIGHT = 10;
/** Cells and rows from which the model list or the details stay beside the chart. */
const PANE_MIN_WIDTH = 116;
const PANE_MIN_HEIGHT = 16;

type Update = (state: Explorer) => Explorer;
const hit = (x: number, y: number, text: string, apply: Update): Hit => ({
  x,
  y,
  width: widthOf(text),
  action: { type: "explorer", apply },
});

/** Sections and charts. The names shrink, then only the open chart keeps its name. */
function navigation(state: Explorer, width: number): Block {
  const usage = state.section === "usage";
  const charts: { id: string; label: string; open: Update }[] = usage
    ? USAGE_CHARTS.map(({ id, label }) => ({ id, label, open: (s) => setUsage(s, { chart: id }) }))
    : BENCHMARKS.map(({ id, label }) => ({
        id,
        label,
        open: (s) => setBenchmarks(s, { chart: id }),
      }));
  const current: string = usage ? state.usage.chart : state.benchmarks.chart;
  const names = (short: boolean) =>
    charts.map((chart) => (short ? (SHORT[chart.id] ?? chart.label) : chart.label));
  const place = (sections: [string, string], labels: string[]) => {
    const line: Line = [];
    const hits: Hit[] = [];
    let x = 0;
    const add = (text: string, style: Omit<Part, "text">, apply?: Update) => {
      if (apply) hits.push(hit(x, 0, text, apply));
      line.push({ ...style, text });
      x += widthOf(text);
    };
    const tab = (text: string, active: boolean, apply: Update) => {
      add(" ", {});
      add(
        text,
        active ? { color: "strong", bold: true, underline: true } : { color: "muted" },
        apply,
      );
    };
    tab(sections[0], !usage, (s) => setSection(s, "benchmarks"));
    tab(sections[1], usage, (s) => setSection(s, "usage"));
    add(" │", { color: "rule" });
    for (const [i, chart] of charts.entries())
      tab(labels[i] ?? "", chart.id === current, chart.open);
    return { lines: [line], hits, width: x };
  };
  const at = charts.findIndex((chart) => chart.id === current);
  const numbered = (short: boolean) =>
    names(short).map((name, i) => (i === at ? name : `${i + 1}`));
  const choices = [
    place(["Benchmarks", "Usage"], names(false)),
    place(["Benchmarks", "Usage"], names(true)),
    place(["Bench", "Usage"], numbered(false)),
    place(["Bench", "Usage"], numbered(true)),
    place(usage ? ["B", "Usage"] : ["Bench", "U"], numbered(true)),
  ];
  return choices.find((choice) => choice.width <= width) ?? { lines: [[]], hits: [] };
}

/** One key with its switch or its choices. */
interface Option {
  key: string;
  /** Dropped first when high. */
  priority: number;
  choices: { label: string; on: boolean; apply: Update }[];
  /** A single on/off switch in place of named choices. */
  check?: boolean;
}
function optionsOf(state: Explorer): Option[] {
  if (state.section === "usage") {
    const { usage } = state;
    const balance = usage.chart === "balance";
    const all = balance && canShowAll(usage, state.usageData?.history);
    const spans: Option["choices"] = USAGE_DAYS.map((days) => ({
      label: `${days}d`,
      on: usage.days === days && !(all && usage.all),
      apply: (s) => setUsage(s, balance ? { days, all: false } : { days }),
    }));
    if (all) spans.push({ label: "All", on: usage.all, apply: (s) => setUsage(s, { all: true }) });
    return [
      {
        key: "t",
        priority: 0,
        choices: USAGE_METRICS.map(({ id, label }) => ({
          label,
          on: usage.metric === id,
          apply: (s) => setUsage(s, { metric: id }),
        })),
      },
      { key: "w", priority: 1, choices: spans },
      ...(balance
        ? [
            {
              key: "b",
              priority: 2,
              choices: [
                {
                  label: "All three",
                  on: !usage.vs,
                  apply: (s: Explorer) => setUsage(s, { vs: undefined }),
                },
                ...PAIRS.map(({ id, label }) => ({
                  label,
                  on: usage.vs === id,
                  apply: (s: Explorer) => setUsage(s, { vs: id }),
                })),
              ],
            },
          ]
        : []),
      ...(usage.chart === "models"
        ? [
            {
              key: "v",
              priority: 2,
              check: true,
              choices: [
                {
                  label: "All models",
                  on: usage.allModels,
                  apply: (s: Explorer) => setUsage(s, { allModels: !s.usage.allModels }),
                },
              ],
            },
          ]
        : []),
    ];
  }
  const options = state.benchmarks;
  const scatter = isScatter(options);
  const check = (
    key: string,
    priority: number,
    label: string,
    field: "frontier" | "code" | "labels" | "grouped",
  ): Option => ({
    key,
    priority,
    check: true,
    choices: [
      {
        label,
        on: options[field],
        apply: (s) => setBenchmarks(s, { [field]: !s.benchmarks[field] }),
      },
    ],
  });
  const pair = (
    key: string,
    priority: number,
    labels: [string, string],
    second: boolean,
    apply: (state: Explorer, second: boolean) => Explorer,
  ): Option => ({
    key,
    priority,
    choices: labels.map((label, i) => ({
      label,
      on: second === (i === 1),
      apply: (s) => apply(s, i === 1),
    })),
  });
  return [
    ...(BENCHMARKS.find((chart) => chart.id === options.chart)?.toggle
      ? [pair("t", 1, ["Bars", "Scatter"], scatter, setScatter)]
      : []),
    ...(scatter
      ? [
          check("p", 0, "Pareto line", "frontier"),
          pair("s", 2, ["Linear", "Log"], isLog(options), setLog),
          check("n", 4, "Labels", "labels"),
        ]
      : [
          check("v", 2, "Group by model", "grouped"),
          pair("o", 3, ["Highest last", "Highest first"], options.sort === "desc", (s, second) =>
            setBenchmarks(s, { sort: second ? "desc" : "asc" }),
          ),
        ]),
    check("c", 0, "Code only", "code"),
  ];
}
function optionText({ key, choices, check }: Option, short: boolean): string[] {
  const shown = short && !check ? choices.filter((choice) => choice.on) : choices;
  return [
    key,
    ...shown.map((choice) => `${check ? (choice.on ? "[x] " : "[ ] ") : ""}${choice.label}`),
  ];
}
/** Narrow terminals show only the active choice of each option. The key still cycles. */
function optionLine(state: Explorer, width: number): Block {
  const options = optionsOf(state);
  const size = (short: boolean) => (option: Option) => widthOf(optionText(option, short).join(" "));
  const fits = (short: boolean) =>
    fitItems(
      options.toSorted((a, b) => a.priority - b.priority),
      width - 1,
      3,
      size(short),
    );
  const short = fits(false).length < options.length;
  const chosen = new Set(fits(short));
  const line: Line = [{ text: " " }];
  const hits: Hit[] = [];
  let x = 1;
  for (const option of options.filter((item) => chosen.has(item))) {
    if (x > 1) {
      line.push({ text: "   " });
      x += 3;
    }
    const [key = "", ...labels] = optionText(option, short);
    line.push({ text: key, color: "strong", bold: true });
    x += widthOf(key);
    const shown = short && !option.check ? option.choices.filter((c) => c.on) : option.choices;
    for (const [i, choice] of shown.entries()) {
      const text = labels[i] ?? "";
      line.push({ text: " " });
      hits.push(hit(x + 1, 0, text, choice.apply));
      line.push({
        text,
        color: choice.on ? "strong" : "muted",
        underline: choice.on && !option.check && !short,
      });
      x += 1 + widthOf(text);
    }
  }
  return { lines: [line], hits };
}

const heading = (text: string): Line => [{ text: text.toUpperCase(), color: "muted", bold: true }];
const muted = (text: string, width: number): Line[] =>
  wrap(text, width).map((line) => [{ text: line, color: "muted" }]);
const pairs = (items: [string, string][], width: number): Line[] => {
  const label = Math.min(
    Math.max(...items.map(([name]) => widthOf(name))) + 2,
    Math.floor(width * 0.6),
  );
  return items.map(([name, value]) => [
    cell(name, label, { color: "muted" }),
    { text: value, color: value === "—" || value === "-" ? "muted" : "strong" },
  ]);
};
/** Metric names for the comparison on a narrow terminal. */
const SHORT_METRIC: Record<string, string> = {
  "Intelligence index": "Intel",
  "Coding score": "Score",
  "Cost per task": "Cost",
  "Tokens per task": "Tokens",
  "Time per task": "Time",
  "Total tokens": "Total",
  "Total cost": "Total",
};
function comparisonLines(comparison: NonNullable<Inspection["comparison"]>, width: number): Line[] {
  const { pinned, pinnedColor, rows } = comparison;
  // The columns fit the longest values, such as "16m 52s" and "0.000618×".
  const [first, second, third] = [9, 8, 10];
  const name = Math.min(22, width - first - second - third);
  const short = rows.some((row) => widthOf(row.label) > name);
  const style = { color: "muted" } as const;
  return [
    [
      { text: "vs ", color: "muted" },
      { text: pinned.name, color: pinnedColor },
      { text: ` · ${pinned.effortLabel}`, color: "muted" },
    ],
    [],
    [
      cell("", name),
      cell("Selected", first, style, true),
      cell("Hovered", second, style, true),
      cell("Multi.", third, style, true),
    ],
    ...rows.map(
      (row): Line => [
        cell(short ? (SHORT_METRIC[row.label] ?? row.label) : row.label, name, style),
        cell(row.selected, first, { color: "text" }, true),
        cell(row.hovered, second, { color: "strong", bold: true }, true),
        cell(row.multiplier, third, { color: "text" }, true),
      ],
    ),
  ];
}
/** The site's tooltip, then the facts that the source has about the variant. */
function inspectionLines(inspection: Inspection, width: number): Line[] {
  const { variant, color, pinned, comparison } = inspection;
  const price = (value: number | null) => formatValue(value, "money");
  return [
    [{ text: variant.name, color, bold: true }],
    [{ text: `${variant.effortLabel}${pinned ? " · Pinned" : ""}`, color: "muted" }],
    ...(comparison ? comparisonLines(comparison, width) : [[], ...pairs(inspection.values, width)]),
    [],
    heading("Model"),
    ...pairs(
      [
        ["Provider", variant.labName || "-"],
        ["Released", variant.released || "-"],
        ["Weights", variant.open ? "Open" : "Closed"],
        ["Context", formatValue(variant.context, "tokens")],
        ["Speed", variant.speed == null ? "-" : `${formatValue(variant.speed, "number")} t/s`],
        ["Input /M", price(variant.inputPrice)],
        ["Output /M", price(variant.outputPrice)],
      ],
      width,
    ),
    [],
    ...wrapUrl(inspection.url, width - 2).map(
      (text, i): Line => [
        { text: i ? "  " : "↗ ", color: "muted" },
        { text, color: "text", underline: true },
      ],
    ),
  ];
}
function usageLines(state: Explorer, model: UsageModel, width: number): Line[] {
  const { snapshot } = state.usageData ?? {};
  if (!snapshot) return [];
  const { paragraphs, prices, queries } = methodology(snapshot);
  const code = (text: string): Line[] =>
    wrap(text, width).map((line) => [{ text: line, color: "text" }]);
  return [
    [{ text: model.title, color: "strong", bold: true }],
    ...(model.kind === "share"
      ? [
          [],
          [{ text: model.stats.title, color: "strong" as const }],
          ...muted(model.stats.coverage, width),
          ...pairs(model.stats.items, width),
        ]
      : []),
    // The site names its own gestures here.
    ...model.notes.flatMap((note) => [
      [],
      ...muted(note.replace("Hover or tap to inspect.", "← → or a click inspects a day."), width),
    ]),
    [],
    heading("Data & methodology"),
    ...paragraphs.flatMap((text, i) => [...(i ? [[]] : []), ...muted(text, width)]),
    ...(prices
      ? [
          [],
          heading("Price assumptions (USD / 1M tokens)"),
          ...muted(`${prices.source}. ${prices.note}`, width),
          ...pairs(
            Object.entries(prices.rates).map(([name, rates]) => [name, rates.join(" / ")]),
            width,
          ),
        ]
      : []),
    ...queries.flatMap(([name, text]) => [[], heading(`${name} query`), ...code(text)]),
  ];
}

export interface ExplorerFrame extends Block {
  /** The chart without the pane beside it, for an export. */
  chart: Line[];
  /** Left part of the status line. */
  status: string;
}
export interface ExplorerFrameOptions {
  width: number;
  height: number;
  /** Set while the full details are open. It scrolls them. */
  details?: (lines: Line[], width: number, height: number) => Block;
  spinner: string;
}

function emptyChart(title: string, lines: string[], width: number, key?: string): Block {
  const rows: Line[] = [
    [],
    [{ text: `  ${title}`, color: "strong", bold: true }],
    ...lines.flatMap((line) =>
      wrap(line, width - 4).map((text) => [{ text: `  ${text}`, color: "muted" as const }]),
    ),
  ];
  if (key)
    rows.push(...wrap(key, width - 4).map((text): Line => [{ text: `  ${text}`, color: "text" }]));
  return { lines: rows, hits: [] };
}
function benchmarkBlock(model: BenchmarkModel, width: number, height: number): Block {
  if (model.kind === "scatter") return scatterView({ ...model, names: "both" }, width, height);
  if (model.kind === "bars") return barView(model, width, height);
  return emptyChart(
    model.message,
    [],
    width,
    "Press / to choose models, then Reset to restore them",
  );
}
function usageBlock(
  state: Explorer,
  model: UsageModel | undefined,
  width: number,
  height: number,
  spinner: string,
): Block {
  if (model) {
    // A margin like in the other charts, where the width allows one.
    const margin = width >= 60 ? 1 : 0;
    const { lines, hits } = usageView(model, width - margin, height);
    return {
      lines: lines.map((line) => [{ text: " ".repeat(margin) }, ...line]),
      hits: shift(hits, margin, 0),
    };
  }
  if (state.usageError)
    return emptyChart("✕ Cannot load usage data", [state.usageError], width, "Press r to retry");
  return emptyChart(`${spinner} Loading T3 Code usage`, [], width);
}

function benchmarkStatus(state: Explorer, model: BenchmarkModel, inspection?: Inspection): string {
  if (inspection) {
    const { variant, values, pinned } = inspection;
    return [
      `${variant.name.replace("Claude ", "")} ${variant.effortLabel}${pinned ? " (pinned)" : ""}`,
      ...values.slice(0, 2).map(([label, value]) => `${label} ${value}`),
    ].join(" · ");
  }
  if (model.kind === "empty") return model.title;
  const count =
    model.kind === "scatter"
      ? model.lines.reduce((sum, line) => sum + line.points.length, 0)
      : model.groups.reduce((sum, group) => sum + group.bars.length, 0);
  const shown = model.kind === "scatter" ? model.lines.length : model.groups.length;
  const chosen = state.benchmarks.selected.length;
  return model.kind === "scatter" || model.grouped
    ? `${shown} of ${chosen} models have data · ${count} variants`
    : `${count} variants`;
}

export function explorerFrame(state: Explorer, options: ExplorerFrameOptions): ExplorerFrame {
  const { width, height, details, spinner } = options;
  const usage = state.section === "usage";
  const benchmark = usage ? undefined : benchmarkOf(state);
  const usageModel = usage ? usageOf(state) : undefined;
  const inspection = usage ? undefined : inspect(state.catalog, state.benchmarks, state.emphasis);
  const detailLines = (cells: number): Line[] =>
    usage
      ? usageModel
        ? usageLines(state, usageModel, cells)
        : []
      : inspection
        ? inspectionLines(inspection, cells)
        : [];
  const nav = navigation(state, width);
  const lines = [...nav.lines];
  const hits = [...nav.hits];
  if (height >= OPTIONS_HEIGHT) {
    const row = optionLine(state, width);
    hits.push(...shift(row.hits, 0, lines.length));
    lines.push(...row.lines);
  }
  const top = lines.length;
  const room = height - top;
  const wide = width >= PANE_MIN_WIDTH && height >= PANE_MIN_HEIGHT;
  const paneWidth = wide ? Math.max(48, Math.min(50, Math.floor(width * 0.3))) : 0;
  const overlay = (cells: number): Block | undefined => {
    if (details) return details(detailLines(cells - 3), cells, room);
    if (state.menu) return menuView(state.menu, cells, room);
    if (state.picker) return pickerView(state, cells, room);
  };
  const chartWidth = width - paneWidth - (wide ? 1 : 0);
  const open = wide ? undefined : overlay(width);
  const main =
    open ??
    (benchmark
      ? benchmarkBlock(benchmark, chartWidth, room)
      : usageBlock(state, usageModel, chartWidth, room, spinner));
  hits.push(...shift(main.hits, 0, top));
  if (wide) {
    // Without a selection the pane keeps the model list in view, like the site's sidebar.
    const pane =
      overlay(paneWidth) ??
      (inspection
        ? { lines: detailLines(paneWidth - 3).map((line) => [{ text: " " }, ...line]), hits: [] }
        : pickerView(state, paneWidth, room));
    const focused = Boolean(details || state.menu || state.picker);
    hits.push(...shift(pane.hits, chartWidth + 1, top));
    for (let y = 0; y < room; y++)
      lines.push([
        ...pad(main.lines[y] ?? [], chartWidth),
        focused ? { text: "┃", color: "strong" } : { text: "│", color: "rule" },
        ...pad(pane.lines[y] ?? [], paneWidth),
      ]);
  } else for (let y = 0; y < room; y++) lines.push(main.lines[y] ?? []);
  const fetched = state.usageData
    ? `updated ${formatValue(state.usageData.snapshot.fetchedAt, "date")} UTC`
    : "";
  return {
    lines,
    hits,
    chart: open ? [] : main.lines,
    status: benchmark
      ? benchmarkStatus(state, benchmark, inspection)
      : usageModel
        ? `${usageModel.title} · T3 Code data ${fetched}`
        : "Usage",
  };
}
