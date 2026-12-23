/** Parsers for the Slopalytics catalog, usage snapshot and balance history. */
import type {
  BalanceDay,
  BalanceHistory,
  Catalog,
  EvalMetrics,
  ModelTurns,
  SentRow,
  Shade,
  UsageMetricsRow,
  UsageSnapshot,
  Variant,
} from "../slop/types.ts";
import { parseLiteralAfterModels, parseModelsLiteral } from "./literal.ts";

type ObjectData = Record<string, unknown>;
const obj = (value: unknown): ObjectData => {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("expected data object");
  return value as ObjectData;
};
const arr = (value: unknown): unknown[] => {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("expected data array");
  return value;
};
const str = (value: unknown): string => {
  if (value == null) return "";
  if (typeof value !== "string") throw new Error("expected string field");
  return value;
};
const num = (value: unknown): number | null => {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("expected finite numeric field");
  return value;
};
const bool = (value: unknown): boolean => {
  if (value == null) return false;
  if (typeof value !== "boolean") throw new Error("expected boolean field");
  return value;
};

/** A number that the source must supply. */
function required(value: unknown, field: string): number {
  const result = num(value);
  if (result === null) throw new Error(`expected finite numeric field: ${field}`);
  return result;
}
/** A string that identifies a row. */
function label(value: unknown, field: string): string {
  const result = str(value);
  if (!result) throw new Error(`expected string field: ${field}`);
  return result;
}
/** `Date.parse` rolls a day such as 02-30 over, so compare the result with the input. */
function isDay(text: string): boolean {
  const epoch = Date.parse(`${text}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    Number.isFinite(epoch) &&
    new Date(epoch).toISOString().startsWith(text)
  );
}
function day(value: unknown, field: string): string {
  const text = str(value);
  if (!isDay(text)) throw new Error(`expected ISO day field: ${field}`);
  return text;
}

// ------------------------------------------------------------------- catalog

// Bundle variable names change on each deploy, so the shape of the data finds each part.
const KEY = "(?:[\"'`][^\"'`]+[\"'`]|[\\w$]+)";
const TIERS = new RegExp(`\\{${KEY}:\\{tier:`);
// Nothing but a color: a tier map with another key order must not pass as this map.
const NOTABLE = new RegExp(`\\{${KEY}:\\{color:(["'\`])[^"'\`]*\\1\\}`);
const LABS = /\[\{id:["'`][^"'`]+["'`],name:["'`][^"'`]+["'`],color:/;
const OVERRIDE = /(?<=new Set\()\[["'`]/;

function shade(value: unknown): Shade {
  const [, light, dark] = /^light-dark\((#[\da-f]{6}),\s*(#[\da-f]{6})\)$/i.exec(str(value)) ?? [];
  if (!light || !dark) throw new Error("unrecognized palette color");
  return { light, dark };
}

/** A palette part is complete or empty. A changed shape must not hide the models. */
function part<T>(read: () => T[]): T[] {
  try {
    return read();
  } catch {
    return [];
  }
}

function frontier(bundle: string): Catalog["frontier"] {
  const map = obj(parseLiteralAfterModels(bundle, TIERS));
  return Object.entries(map).map(([family, value]) => {
    const { tier, color } = obj(value);
    if (tier !== "Small" && tier !== "Medium" && tier !== "Large") throw new Error("unknown tier");
    return { family, tier, color: shade(color) };
  });
}

function notable(bundle: string): Catalog["notable"] {
  const map = obj(parseLiteralAfterModels(bundle, NOTABLE));
  return Object.entries(map).map(([family, value]) => ({ family, color: shade(obj(value).color) }));
}

function labs(bundle: string): Catalog["labs"] {
  return arr(parseLiteralAfterModels(bundle, LABS)).map((value) => {
    const lab = obj(value);
    return { id: label(lab.id, "id"), name: label(lab.name, "name"), color: shade(lab.color) };
  });
}

/** Families that the site lists as old although their rows do not say so. */
function overrides(bundle: string): string[] {
  // The set stands before the lab list. Later sets in the bundle have other uses.
  const end = bundle.search(LABS);
  const head = end < 0 ? bundle : bundle.slice(0, end);
  return arr(parseLiteralAfterModels(head, OVERRIDE)).map(str);
}

const evalMetrics = (data: ObjectData): EvalMetrics => ({
  intelligence: num(data.intelligence),
  cost: num(data.cost),
  costTotal: num(data.costTotal),
  tokens: num(data.tokens),
  tokensTotal: num(data.tokensTotal),
  time: num(data.time),
});

export function parseCatalog(bundle: string): Catalog {
  const table = arr(parseModelsLiteral(bundle));
  const old = new Set(part(() => overrides(bundle)));
  const variants = table.flatMap((value): Variant[] => {
    const r = obj(value);
    const id = str(r.id);
    if (!id) return [];
    const family = str(r.family);
    const released = str(r.released);
    return [
      {
        id,
        family,
        name: str(r.name) || "-",
        lab: str(r.lab),
        labName: str(r.labName) || "-",
        released: isDay(released) ? released : "",
        open: bool(r.open),
        deprecated: bool(r.deprecated) || old.has(family),
        effort: str(r.effort),
        effortLabel: str(r.effortLabel),
        effortOrder: required(r.effortOrder, "effortOrder"),
        ...evalMetrics(r),
        speed: num(r.speed),
        inputPrice: num(r.inputPrice),
        outputPrice: num(r.outputPrice),
        context: num(r.context),
        code: r.code == null ? null : evalMetrics(obj(r.code)),
      },
    ];
  });
  if (!variants.length) throw new Error("no recognizable rows in slopalytics catalog");
  return {
    variants,
    frontier: part(() => frontier(bundle)),
    notable: part(() => notable(bundle)),
    labs: part(() => labs(bundle)),
  };
}

// ------------------------------------------------------------ usage, history

/** The site reads one schema version of each file and rejects the others. */
function versioned(body: string, version: number, file: string): ObjectData {
  const root = obj(JSON.parse(body));
  if (root.schemaVersion !== version) {
    const found = root.schemaVersion === undefined ? "missing" : JSON.stringify(root.schemaVersion);
    throw new Error(`unsupported slopalytics ${file} schema version ${found}`);
  }
  return root;
}

const COUNTS = [
  "terminal",
  "tokenTurns",
  "pricedTurns",
  "input",
  "output",
  "fresh",
  "cached",
  "written",
  "completed",
  "failed",
  "interrupted",
  "subagentTurns",
  "subagents",
  "timedTurns",
  "durationMs",
  "estimatedCost",
] as const;

const rowKey = (r: ObjectData) => ({
  day: day(r.day, "day"),
  harness: label(r.harness, "harness"),
});

function priceTable(value: unknown): NonNullable<UsageSnapshot["prices"]> {
  const table = obj(value);
  return {
    source: str(table.source),
    note: str(table.note),
    rates: Object.fromEntries(
      Object.entries(obj(table.rates)).map(([model, rates]) => [
        model,
        arr(rates).map((rate) => required(rate, "rates")),
      ]),
    ),
  };
}

export function parseUsage(body: string): UsageSnapshot {
  const root = versioned(body, 4, "usage");
  if (!Array.isArray(root.sent) || !Array.isArray(root.models))
    throw new Error("unsupported slopalytics usage format");
  const time = str(root.fetchedAt);
  const fetchedAt = Date.parse(time);
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!zoned.test(time) || !Number.isFinite(fetchedAt))
    throw new Error("expected a time with a zone in slopalytics fetchedAt");
  const sent = root.sent.map((value): SentRow => {
    const r = obj(value);
    // The site reads an absent count of this list as 0. In the other lists it breaks its sums.
    return { ...rowKey(r), turns: num(r.turns) ?? 0 };
  });
  const models = root.models.map((value): ModelTurns => {
    const r = obj(value);
    return { ...rowKey(r), model: label(r.model, "model"), turns: required(r.turns, "turns") };
  });
  const metrics = arr(root.metrics).map((value): UsageMetricsRow => {
    const r = obj(value);
    const counts = Object.fromEntries(
      COUNTS.map((field) => [field, required(r[field], field)]),
    ) as Record<(typeof COUNTS)[number], number>;
    return { ...rowKey(r), model: label(r.model, "model"), ...counts };
  });
  if (!sent.length && !models.length)
    throw new Error("no recognizable rows in slopalytics usage data");
  if (root.queries == null) throw new Error("missing slopalytics usage queries");
  return {
    fetchedAt,
    start: day(root.start, "start"),
    endExclusive: day(root.endExclusive, "endExclusive"),
    sent,
    models,
    metrics,
    ...(root.prices == null ? {} : { prices: priceTable(root.prices) }),
    queries: Object.fromEntries(
      Object.entries(obj(root.queries)).map(([name, sql]) => [name, str(sql)]),
    ),
  };
}

// The site reads each history row by position, in this order.
const COLUMNS = ["day", "claudeShare", "codexShare", "antigravityShare", "estimated"];

export function parseHistory(body: string): BalanceHistory {
  const root = versioned(body, 3, "history");
  if (JSON.stringify(root.columns) !== JSON.stringify(COLUMNS))
    throw new Error("unrecognized slopalytics history columns");
  const rows = arr(root.rows).map((value): BalanceDay => {
    const [date, claudeAgent, codex, antigravity, estimated] = arr(value);
    return {
      day: day(date, "day"),
      claudeAgent: required(claudeAgent, "claudeShare"),
      codex: required(codex, "codexShare"),
      antigravity: required(antigravity, "antigravityShare"),
      estimated: required(estimated, "estimated") === 1,
    };
  });
  if (!rows.length) throw new Error("no recognizable rows in slopalytics history");
  return { rows };
}
