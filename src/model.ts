import manifest from "../package.json" with { type: "json" };

export const VERSION = manifest.version;

/** The six tabs. */
export type TabId = "aa" | "slop" | "tracker" | "hot" | "daily" | "resets";
/** A tab, or a board of the Artificial Analysis directory in src/directory.ts. */
export type BoardId = TabId | `aa/${string}`;
export type MetricFormat =
  | "number"
  | "money"
  | "percent"
  | "tokens"
  | "duration"
  | "date"
  | "day"
  /** Elo ratings: whole numbers, as the source shows them. */
  | "elo"
  /** Half width of a 95% confidence interval. */
  | "interval"
  /** A fraction with three decimals, such as a Brier score. */
  | "ratio";
export type View =
  | "table"
  /** Bars of the active metric. */
  | "chart"
  /** The active metric against `BoardState.xKey`. */
  | "scatter"
  /** Parts of a total, from `Board.stacks`. */
  | "stack"
  /** Spread of repeated measurements, from `Board.ranges`. */
  | "range"
  /** Daily values of `Board.history`. */
  | "history"
  | "calendar";
/** What the filter panel can select rows by. */
export type Trait = "creator" | "weights" | "reasoning" | "size" | "input" | "host" | "status";
/** A total and its parts. Every key is in `Board.columns` or `Board.extra`. */
export interface Stack {
  key: string;
  label: string;
  /** Omitted when the parts are contributions that need no separate total. */
  total?: string;
  parts: { key: string; label: string }[];
}
/** Percentiles of one measurement. Every key is in `Board.columns` or `Board.extra`. */
export interface Range {
  key: string;
  label: string;
  /** From the lowest to the highest: ends, quartiles and median. */
  keys: [low: string, q1: string, median: string, q3: string, high: string];
}
/** One metric over the last days. */
export interface HistoryFeed {
  /** Key of the metric, in `Board.columns` or `Board.extra`. */
  metric: string;
  /**
   * `page`: it comes with the rows. The others load when the view opens: `models` and `hosts`
   * from the speed interface, `providers` from the page of any provider.
   */
  source: "page" | "models" | "hosts" | "providers";
}
export interface Sample {
  /** Start of the day in UTC. */
  time: number;
  value: number;
}
export interface History {
  /** Samples by row ID, oldest first. A row without any is absent. */
  series: Record<string, Sample[]>;
  /** What the source leaves out. */
  note?: string;
}
/** A category of one board, such as an accent or an image style, with its own ratings. */
export interface Slice {
  key: string;
  label: string;
  rows: Row[];
}
/**
 * Screen family. It selects the renderer and what Left and Right change. An explorer has
 * charts with their own options and no list.
 */
export type Layout = "ranking" | "explorer" | "feed" | "calendar";
export interface Column {
  key: string;
  label: string;
  /** Table header when it differs from `label`. */
  short?: string;
  /** Detail label when it differs from `label`. */
  detail?: string;
  format: MetricFormat;
  /**
   * The better end: true is the low one, false the high one. Absent: neither is better. A list
   * starts at the low end only for true.
   */
  ascending?: boolean;
  /** Table cells, without the gap. */
  width: number;
}
/** Dotted path of a number in a source record, or the lower and upper ends of an interval. */
export type MetricPath = string | [lower: string, upper: string];
/** How a directory board reads its source. `metrics` maps column keys to record paths. */
export interface Feed {
  kind:
    | "evaluation"
    | "personality"
    | "arena"
    | "capability"
    | "progress"
    | "decision"
    | "providers"
    | "agents"
    | "search"
    | "hosts"
    | "transcription"
    | "streaming"
    | "conversation"
    | "voice"
    | "releases"
    | "chatbots"
    | "agentperf"
    | "rentals";
  metrics: Record<string, MetricPath>;
}
export interface Board {
  id: BoardId;
  /** Heading of the board in the directory. Tabs outside the directory have none. */
  group?: string;
  feed?: Feed;
  label: string;
  short: string;
  source: string;
  url: string;
  description: string;
  layout: Layout;
  /** Views in `m` cycle order. The first is the initial view. */
  views: View[];
  /** What one row is called in the key hints. */
  item: string;
  /** Header of the name column. */
  nameLabel: string;
  /** Several rows can share a model, so `v` can keep only its best mode. */
  variants?: boolean;
  /** Row field shown as a column in a feed. */
  textField?: { key: string; width: number };
  /** Rows carry a text to read: preview it below the list, or in a wide side pane. */
  reading?: boolean;
  /** Row field that starts a new heading in a feed. Left and Right move between headings. */
  groupField?: string;
  /** Show the date before the name in place of a rank. */
  dateFirst?: boolean;
  hideProvider?: boolean;
  /** `y` copies the row URL in place of its name. */
  copyUrl?: boolean;
  columns: Column[];
  /** Metrics that charts, axes, comparison and details use, but the table does not show. */
  extra?: Column[];
  /** X axes of the scatter view, best first. Each is a key of `columns` or `extra`. */
  axes?: string[];
  stacks?: Stack[];
  ranges?: Range[];
  history?: HistoryFeed;
}
export interface Row {
  id: string;
  /** Full source name, with its mode. Search and copy use it. */
  name: string;
  /** Name without the mode. Rows with the same `model` are modes of one model. */
  model?: string;
  /** Lowercase reasoning mode, or empty when the source gives none. */
  mode?: string;
  /** Low to high effort. 0 is non-reasoning. */
  modeOrder?: number;
  provider: string;
  /** Source color. It is adapted to the terminal background. */
  color?: string;
  /** The source marks this model as superseded. Lists hide it until `x` shows it. */
  deprecated?: boolean;
  /** Values for the filter panel. A trait that the source does not give is absent. */
  traits?: Partial<Record<Trait, string[]>>;
  metrics: Record<string, number | null>;
  fields: Record<string, string>;
  summary?: string;
  url?: string;
  event?: { day: string; kind: string; status: string; timestamp: number | null };
}
export const col = (
  key: string,
  label: string,
  format: MetricFormat = "number",
  /** null: neither end is better. */
  ascending: boolean | null = false,
  width = 7,
  labels: Pick<Column, "short" | "detail"> = {},
): Column => ({ key, label, format, ascending: ascending ?? undefined, width, ...labels });
export const BOARDS: (Board & { id: TabId })[] = [
  {
    id: "aa",
    group: "Models",
    label: "AA",
    short: "AA",
    source: "artificialanalysis.ai",
    url: "https://artificialanalysis.ai/leaderboards/models",
    description: "Model intelligence, speed and token economics",
    layout: "ranking",
    views: ["table", "chart"],
    item: "row",
    nameLabel: "Model",
    variants: true,
    columns: [
      col("intelligence", "Intelligence", "number", false, 7, { short: "Intel" }),
      col("price", "$/M", "money", true, 7, { detail: "Price 7:2:1 /M" }),
      col("speed", "t/s", "number", false, 7, { detail: "Speed t/s" }),
      col("cache", "Cache", "percent", false, 7, { detail: "Cache discount" }),
      col("context", "Context", "tokens", false, 9),
    ],
    extra: [
      col("released", "Release date", "day", null, 10, { short: "Released" }),
      col("parameters", "Parameters (billions)", "number", null, 8, { short: "Params" }),
      col("costPerTask", "Cost / task", "money", true, 9, { short: "$/task" }),
      col("time", "Time / task", "duration", true, 7, { short: "Time" }),
      col("inputPrice", "Input /M", "money", true, 9, { short: "In $/M" }),
      col("outputPrice", "Output /M", "money", true, 9, { short: "Out $/M" }),
      col("firstToken", "First answer token", "duration", true, 7, { short: "1st ans" }),
    ],
    axes: ["costPerTask", "time", "price", "released", "parameters", "context", "speed"],
    history: { metric: "speed", source: "models" },
  },
  {
    id: "slop",
    label: "Slopalytics",
    short: "Slop",
    source: "slopalytics.com",
    url: "https://slopalytics.com/",
    description: "Intelligence, cost, time and tokens of models, and coding agent usage",
    layout: "explorer",
    views: ["chart"],
    item: "model",
    nameLabel: "Model",
    columns: [],
  },
  {
    id: "tracker",
    label: "AI Tracker",
    short: "Tracker",
    source: "live.aitracker.bot",
    url: "https://live.aitracker.bot/api/model-pages",
    description: "New releases and leaks, with their evidence",
    layout: "feed",
    views: ["table"],
    item: "model",
    nameLabel: "Model",
    textField: { key: "Stage", width: 8 },
    dateFirst: true,
    columns: [col("published", "Last seen UTC", "date", false, 16, { short: "Seen" })],
  },
  {
    id: "hot",
    label: "Hot",
    short: "Hot",
    source: "aihot.news",
    url: "https://aihot.news/api/v1/hot-topics",
    description: "AIHOT top 10 events, with Chinese titles",
    layout: "feed",
    views: ["table"],
    item: "story",
    reading: true,
    nameLabel: "Topic",
    hideProvider: true,
    columns: [
      col("rank", "Rank", "number", true, 4, { short: "#" }),
      col("sources", "Sources", "number", false, 9),
      col("signals", "Signals", "number", false, 9),
      col("participants", "People", "number", false, 8),
      col("published", "Latest UTC", "date", false, 16),
    ],
  },
  {
    id: "daily",
    label: "Daily",
    short: "Daily",
    source: "aihot.news",
    url: "https://aihot.news/api/v1/dailies/latest",
    description: "Latest AIHOT daily report, sections then flashes",
    layout: "feed",
    views: ["table"],
    item: "story",
    reading: true,
    nameLabel: "Story",
    groupField: "Section",
    hideProvider: true,
    columns: [col("order", "Order", "number", true, 4, { short: "#" })],
  },
  {
    id: "resets",
    label: "Codex Resets",
    short: "Resets",
    source: "aihot.news",
    url: "https://aihot.news/api/v1/codex-resets",
    description: "Usage resets and credits, with calendar dates in UTC",
    layout: "calendar",
    views: ["calendar"],
    item: "event",
    nameLabel: "Event",
    hideProvider: true,
    copyUrl: true,
    columns: [col("published", "Date UTC", "date", false, 16)],
  },
];

/** A metric of a board, also one that its table does not show. */
export const metricOf = (board: Board, key: string): Column | undefined =>
  board.columns.find((column) => column.key === key) ??
  board.extra?.find((column) => column.key === key);

export function formatValue(value: number | null | undefined, format: MetricFormat): string {
  if (value == null || !Number.isFinite(value)) return "-";
  switch (format) {
    case "money":
      return value > 0 && value < 0.0001
        ? "<$0.0001"
        : `$${value > 0 && value < 0.0095 ? +value.toPrecision(2) : value.toFixed(2)}`;
    case "percent":
      return `${(value * 100).toFixed(1)}%`;
    // The limits are the values that round up to the next unit.
    case "tokens":
      return value >= 999_950_000
        ? `${+(value / 1e9).toFixed(1)}B`
        : value >= 999_950
          ? `${+(value / 1e6).toFixed(1)}M`
          : value >= 999.5
            ? `${+(value / 1e3).toFixed(1)}k`
            : `${Math.round(value)}`;
    case "duration":
      return value >= 3597
        ? `${(value / 3600).toFixed(1)}h`
        : value >= 59.95
          ? `${(value / 60).toFixed(1)}m`
          : `${value.toFixed(value < 0.995 ? 2 : 1)}s`;
    case "elo":
      return `${Math.round(value)}`;
    case "ratio":
      return value.toFixed(3);
    case "interval":
      return `±${Math.round(value)}`;
    case "date":
      return new Date(value).toISOString().slice(0, 16).replace("T", " ");
    case "day":
      return new Date(value).toISOString().slice(0, 10);
    default:
      return Number.isInteger(value) ? `${value}` : value.toFixed(1);
  }
}

export function visibleRows(rows: Row[], filter: string, sort: string, ascending: boolean): Row[] {
  const terms = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rows
    .filter((row) => {
      const text =
        `${row.name} ${row.provider} ${Object.values(row.fields).join(" ")} ${row.summary ?? ""}`.toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .sort((a, b) => {
      const av = a.metrics[sort];
      const bv = b.metrics[sort];
      if (av == null) return bv == null ? 0 : 1;
      if (bv == null) return -1;
      return ascending ? av - bv : bv - av;
    });
}
