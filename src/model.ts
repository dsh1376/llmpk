import manifest from "../package.json" with { type: "json" };

export const VERSION = manifest.version;

export type BoardId = "aa" | "frontier" | "slop" | "tracker" | "hot" | "daily" | "resets";
export type MetricFormat = "number" | "money" | "percent" | "tokens" | "duration" | "date";
export type View = "table" | "chart" | "pareto" | "calendar";
/** Screen family. It selects the list renderer and what Left and Right change. */
export type Layout = "ranking" | "feed" | "calendar";
export interface Column {
  key: string;
  label: string;
  /** Table header when it differs from `label`. */
  short?: string;
  /** Detail label when it differs from `label`. */
  detail?: string;
  format: MetricFormat;
  ascending?: boolean;
  /** Table cells, without the gap. */
  width: number;
}
export interface Board {
  id: BoardId;
  label: string;
  short: string;
  source: string;
  url: string;
  description: string;
  layout: Layout;
  /** Views in `m` cycle order. The first is the initial view. */
  views: View[];
  /**
   * `bars` draws the active metric of each row. `lines` draws the first column
   * against one of `axes` and joins the modes of each model.
   */
  chart?: { kind: "bars" } | { kind: "lines"; axes: string[] };
  /** What one row is called in the key hints. */
  item: string;
  /** Header of the name column. */
  nameLabel: string;
  /** Several rows can share a model, so `v` can keep only its best mode. */
  variants?: boolean;
  /** Row field shown as a column when the table has `minWidth` cells. */
  textField?: { key: string; width: number; minWidth?: number };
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
}
/** One reasoning mode of a model. */
export interface Mode {
  mode: string;
  /** Low to high effort. 0 is non-reasoning. */
  order: number;
  metrics: Record<string, number | null>;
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
  /** Modes of a row that stands for a whole model. */
  modes?: Mode[];
  provider: string;
  /** Source color. Without `lightColor` it is adapted to the terminal background. */
  color?: string;
  /** Source color for light backgrounds. */
  lightColor?: string;
  /** The source shows this model in its own default chart. */
  featured?: boolean;
  metrics: Record<string, number | null>;
  fields: Record<string, string>;
  summary?: string;
  url?: string;
  event?: { day: string; kind: string; status: string; timestamp: number | null };
}
const col = (
  key: string,
  label: string,
  format: MetricFormat = "number",
  ascending = false,
  width = 7,
  labels: Pick<Column, "short" | "detail"> = {},
): Column => ({ key, label, format, ascending, width, ...labels });
const TABLE_CHART: View[] = ["table", "chart"];
export const BOARDS: Board[] = [
  {
    id: "aa",
    label: "AA",
    short: "AA",
    source: "artificialanalysis.ai",
    url: "https://artificialanalysis.ai/leaderboards/models",
    description: "Model intelligence, speed and token economics",
    layout: "ranking",
    views: TABLE_CHART,
    // The price is per token, so all modes of a model share it and cannot form a line.
    chart: { kind: "bars" },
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
  },
  {
    id: "frontier",
    label: "FrontierCode",
    short: "Frontier",
    source: "cognition.com",
    url: "https://cognition.com/data/frontier-code-2.0/data.json",
    description: "FrontierCode 2.0 at the best reasoning mode",
    layout: "ranking",
    views: TABLE_CHART,
    chart: { kind: "lines", axes: ["price", "tokens"] },
    item: "model",
    nameLabel: "Model",
    textField: { key: "Harness", width: 12, minWidth: 60 },
    // The site's table has no provider column.
    hideProvider: true,
    columns: [
      col("intelligence", "Score", "percent"),
      col("pass", "Pass rate", "percent", false, 7, { short: "Pass" }),
      col("flag", "Flag rate", "percent", true, 7, { short: "Flag" }),
      col("price", "Cost / rollout", "money", true, 7, { short: "Cost" }),
      col("tokens", "Output tokens", "tokens", true, 8, { short: "Tokens" }),
    ],
  },
  {
    id: "slop",
    label: "Slopalytics",
    short: "Slop",
    source: "slopalytics.com",
    url: "https://slopalytics.com/",
    description: "Intelligence and compute per index task",
    layout: "ranking",
    views: [...TABLE_CHART, "pareto"],
    chart: { kind: "lines", axes: ["price", "time", "tokens"] },
    item: "row",
    nameLabel: "Model",
    variants: true,
    columns: [
      col("intelligence", "Intelligence", "number", false, 7, { short: "Intel" }),
      col("price", "Cost / task", "money", true, 8, { short: "$/task" }),
      col("time", "Time / task", "duration", true, 7, { short: "Time" }),
      col("tokens", "Tokens / task", "tokens", true, 8, { short: "Tokens" }),
      col("speed", "t/s", "number", false, 7, { detail: "Speed t/s" }),
    ],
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

/** The view that `m` selects after `view`. */
export function nextView(board: Board, view: View): View {
  return board.views[(board.views.indexOf(view) + 1) % board.views.length] ?? "table";
}

export function formatValue(
  value: number | null | undefined,
  format: MetricFormat,
  digits?: number,
): string {
  if (value == null || !Number.isFinite(value)) return "-";
  switch (format) {
    case "money": {
      const precision = digits ?? 2;
      const unit = 1 / 10 ** precision;
      return value > 0 && value < unit ? `<$${unit}` : `$${value.toFixed(precision)}`;
    }
    case "percent":
      return `${(value * 100).toFixed(digits ?? 1)}%`;
    // The limits are the values that round up to the next unit.
    case "tokens":
      return value >= 999_950
        ? `${+(value / 1e6).toFixed(1)}M`
        : value >= 999.5
          ? `${+(value / 1e3).toFixed(1)}k`
          : `${Math.round(value)}`;
    case "duration":
      return value >= 3597
        ? `${(value / 3600).toFixed(1)}h`
        : value >= 59.95
          ? `${(value / 60).toFixed(1)}m`
          : `${value.toFixed(1)}s`;
    case "date":
      return new Date(value).toISOString().slice(0, 16).replace("T", " ");
    default:
      return Number.isInteger(value) ? `${value}` : value.toFixed(1);
  }
}

export function matchingRows(rows: Row[], filter: string): Row[] {
  const terms = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return rows.slice();
  return rows.filter((row) => {
    const text =
      `${row.name} ${row.provider} ${Object.values(row.fields).join(" ")} ${row.summary ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function visibleRows(rows: Row[], filter: string, sort: string, ascending: boolean): Row[] {
  return matchingRows(rows, filter).sort((a, b) => {
    const av = a.metrics[sort];
    const bv = b.metrics[sort];
    if (av == null) return bv == null ? 0 : 1;
    if (bv == null) return -1;
    return ascending ? av - bv : bv - av;
  });
}

type PricedRow = Row & { metrics: { price: number; intelligence: number } };

/** At each cost keep only new high scores, including all ties at the same cost. */
export function paretoRows(rows: Row[], filter: string): PricedRow[] {
  const candidates = matchingRows(rows, filter).filter((row): row is PricedRow => {
    const { price, intelligence } = row.metrics;
    return price != null && price >= 0 && Number.isFinite(price) && Number.isFinite(intelligence);
  });
  candidates.sort(
    (a, b) => a.metrics.price - b.metrics.price || b.metrics.intelligence - a.metrics.intelligence,
  );
  let best = -Infinity;
  let cost = -Infinity;
  return candidates.filter(({ metrics: { price, intelligence } }) => {
    if (intelligence <= best) return intelligence === best && price === cost;
    best = intelligence;
    cost = price;
    return true;
  });
}
