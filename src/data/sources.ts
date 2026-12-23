import { formatValue, type Row, type TabId, type Trait } from "../model.ts";
import type { Catalog } from "../slop/types.ts";
import { afterKey, extractStream, objectsWith } from "./rsc.ts";
import { parseCatalog } from "./slopalytics.ts";

type ObjectData = Record<string, unknown>;
export const obj = (value: unknown): ObjectData => {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("expected data object");
  return value as ObjectData;
};
export const arr = (value: unknown): unknown[] => {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("expected data array");
  return value;
};
export const str = (value: unknown): string => {
  if (value == null) return "";
  if (typeof value !== "string") throw new Error("expected string field");
  return value;
};
export const num = (value: unknown): number | null => {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("expected finite numeric field");
  return value;
};
export const bool = (value: unknown): boolean | null => {
  if (value == null) return null;
  if (typeof value !== "boolean") throw new Error("expected boolean field");
  return value;
};
/** One of two filter values, from a boolean of the source. */
export const choice = (value: unknown, yes: string, no: string) => {
  const found = bool(value);
  return found === null ? undefined : found ? yes : no;
};
/** Values of the filter panel. A trait that the source does not give is absent. */
export const traits = (values: Partial<Record<Trait, string | string[]>>): Row["traits"] => {
  // A name with a space around it would be a second filter value.
  const known = Object.entries(values)
    .map(([trait, value]) => {
      const names = [value].flat().flatMap((name) => name?.trim() || []);
      return [trait, names] as const;
    })
    .filter(([, value]) => value.length);
  return known.length ? Object.fromEntries(known) : undefined;
};
const first = (...values: unknown[]): string => values.map(str).find((value) => value.trim()) ?? "";
const date = (value: unknown, allowOffset = true): number | null => {
  const text = str(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text))
    return null;
  if (!allowOffset && !text.endsWith("Z")) return null;
  const epoch = Date.parse(text);
  return Number.isFinite(epoch) ? epoch : null;
};
const utc = (value: unknown, allowOffset = true) => {
  const epoch = date(value, allowOffset);
  return epoch === null ? "-" : `${formatValue(epoch, "date")} UTC`;
};
export const money = (value: number | null) => formatValue(value, "money");
export const text = (value: unknown) => str(value) || "-";
export const color = (value: unknown) =>
  /^#[\da-f]{6}$/i.test(str(value)) ? str(value) : undefined;
const metrics = (data: ObjectData, keys: Record<string, string>) =>
  Object.fromEntries(Object.entries(keys).map(([key, source]) => [key, num(data[source])]));

const MODE_ORDER = new Map([
  ["non-reasoning", 0],
  ["minimal", 10],
  ["low", 20],
  ["medium", 30],
  ["reasoning", 35],
  ["high", 40],
  ["xhigh", 50],
  ["max", 60],
  ["persistent", 70],
]);

export function splitMode(name: string): Pick<Row, "model" | "mode" | "modeOrder"> {
  const [, base = "", group = ""] = /^(.*\S)\s*\(([^()]*)\)$/.exec(name) ?? [];
  const parts = group.split(", ");
  const mode = parts.map((part) => part.toLowerCase()).find((part) => MODE_ORDER.has(part));
  const kept = parts.filter((part) => {
    const label = part.toLowerCase();
    return label !== mode && label !== "default fallback";
  });
  return {
    model:
      kept.length === parts.length ? name : kept.length ? `${base} (${kept.join(", ")})` : base,
    mode: mode ?? "",
    modeOrder: mode === undefined ? undefined : MODE_ORDER.get(mode),
  };
}

/** Metrics of the AA tab that its table does not show, and their record fields. */
const AA_EXTRA = {
  parameters: "parameters",
  costPerTask: "intelligenceIndexCostPerTask",
  time: "intelligenceIndexTimePerTask",
  inputPrice: "price1mInputTokens",
  outputPrice: "price1mOutputTokens",
  firstToken: "timeToFirstAnswerToken",
};

function aa(body: string, navigation?: string): Row[] {
  const stream = extractStream(body);
  const current = /"initialModels"\s*:/.test(stream);
  const models = current
    ? arr(JSON.parse(afterKey(stream, "initialModels", "[")))
    : objectsWith(stream, "contextWindowTokens");
  const table = /"modelsAndReleases"\s*:/.test(stream)
    ? obj(JSON.parse(afterKey(stream, "modelsAndReleases", "{")))
    : obj(navigation ? JSON.parse(navigation) : null);
  const dates = new Map(
    arr(table.releases).map((v) => {
      const release = obj(v);
      return [str(release.slug), str(release.releaseDate)];
    }),
  );
  for (const value of arr(table.models)) {
    const model = obj(value);
    const released = dates.get(str(model.releaseSlug));
    if (released) dates.set(str(model.slug), released);
  }
  // A renamed field would leave a chart empty. Older pages do not have these fields.
  if (current && models.length)
    for (const key of Object.values(AA_EXTRA))
      if (!models.some((value) => obj(value)[key] !== undefined))
        throw new Error(`no record has ${key}: the column would be empty`);
  const seen = new Set<string>();
  return models.flatMap((value) => {
    const r = obj(value);
    // Several effort variants can share a release and its public URL.
    const id = str(current ? r.id : r.slug);
    const slug = current ? str(obj(r.release).slug) : id;
    const input = num(r.price1mInputTokens);
    const output = num(r.price1mOutputTokens);
    const hit = num(r.cacheHitPrice);
    const write = num(r.cacheWritePrice);
    const blend =
      hit !== null && input !== null && output !== null
        ? (7 * hit + 2 * input + output) / 10
        : null;
    const uncached = input !== null && output !== null ? (3 * input + output) / 4 : null;
    const discount = hit !== null && input !== null && input > 0 ? 1 - hit / input : null;
    const weights = bool(r.isOpenWeights);
    const released = dates.get(slug);
    const row: Row = {
      id,
      name: text(r.name),
      ...splitMode(text(r.name)),
      provider: str(r.modelCreatorName) || "-",
      color: color(r.modelCreatorColor),
      metrics: {
        ...metrics(r, {
          intelligence: "intelligenceIndex",
          speed: current ? "outputSpeed" : "medianOutputTokensPerSecond",
          context: "contextWindowTokens",
        }),
        price: blend,
        cache: discount,
        released: num(released ? Date.parse(released) : null),
        ...metrics(r, AA_EXTRA),
      },
      fields: {
        "Input /M": money(input),
        "Output /M": money(output),
        "Cache hit /M": money(hit),
        "Cache write /M": money(write),
        "No cache 3:1 /M": money(uncached),
        Released: released || "-",
        Weights: weights === null ? "-" : weights ? "Open" : "Closed",
      },
      url: slug ? `https://artificialanalysis.ai/models/${encodeURIComponent(slug)}` : undefined,
      traits: traits({
        creator: str(r.modelCreatorName),
        weights: choice(r.isOpenWeights, "Open", "Closed"),
        reasoning: choice(r.isReasoning, "Reasoning", "Non-reasoning"),
        status: choice(r.deprecated, "Deprecated", "Current"),
      }),
    };
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [row];
  });
}

/** Search and copy names of the variants. The charts read the catalog itself. */
export const catalogRows = (catalog: Catalog): Row[] =>
  catalog.variants.map((variant) => ({
    id: variant.id,
    name: `${variant.name} [${variant.effortLabel}]`,
    provider: variant.labName || "-",
    metrics: {},
    fields: {},
  }));

function tracker(body: string): Row[] {
  return arr(obj(JSON.parse(body)).pages).flatMap((value, index) => {
    const r = obj(value);
    const name = str(r.model);
    if (!name.trim()) return [];
    const path = str(r.path);
    return [
      {
        id: str(r.slug) || `tracker-${index}`,
        name,
        provider: str(r.maker).trim() || "unknown",
        metrics: {
          published: date(r.lastSeenAt, false),
        },
        fields: {
          Stage: str(r.stage).trim() || "unknown",
          "Last seen": utc(r.lastSeenAt, false),
          Posts: `${arr(r.postIds).length}`,
          Events: `${arr(r.eventIds).length}`,
        },
        url:
          path.startsWith("/") && !path.startsWith("//")
            ? `https://live.aitracker.bot${path}`
            : undefined,
      },
    ];
  });
}

function newsRow(value: unknown, index: number, section?: string, reportDate?: string): Row[] {
  const r = obj(value);
  const title = str(r.title);
  if (!title.trim()) return [];
  const links = obj(r.links);
  const url = first(links.aihot, links.original);
  return [
    {
      id: str(r.id) || url || `news-${index}`,
      name: title,
      provider: str(obj(r.source).name) || "AIHOT",
      metrics: {
        rank: num(r.rank),
        order: index + 1,
        sources: num(r.sourceCount),
        signals: num(r.signalCount),
        participants: num(r.participantCount),
        published: date(section !== undefined ? r.publishedAt : r.latestAt),
      },
      fields: {
        ...(section !== undefined
          ? {
              Section: section || "-",
              "Report date": reportDate || "-",
              Published: utc(r.publishedAt),
            }
          : {}),
        "Source names": arr(r.sourceNames).map(str).join(", ") || "-",
        "Original URL": str(links.original) || "-",
        "AIHOT URL": str(links.aihot) || "-",
      },
      summary: str(r.summary) || undefined,
      url: url || undefined,
    },
  ];
}

function resets(body: string): Row[] {
  const root = obj(JSON.parse(body));
  if (!str(root.checkedAt) || !str(root.historyFrom))
    throw new Error("missing reset history metadata");
  return arr(root.events).map((value, index) => {
    const r = obj(value);
    const presentation = obj(r.presentation);
    const posts = arr(r.posts).map(obj);
    if (
      !first(r.id, r.type, r.createdAt, r.confirmedAt, presentation.status, r.status) &&
      !posts.length
    )
      throw new Error("unrecognized reset event");
    const post = posts[0] ?? {};
    const schedule = obj(r.schedule);
    const status = first(presentation.status, r.status) || "unknown";
    const timestamp = date(r.confirmedAt) ?? date(r.createdAt);
    const from = date(schedule.from);
    const through = date(schedule.through);
    const expected =
      schedule.precision === "deadline" && through !== null
        ? `by ${utc(schedule.through)}`
        : schedule.precision === "approximate" && from !== null
          ? `~${utc(schedule.from)}`
          : from !== null && through !== null
            ? from === through
              ? utc(schedule.from)
              : `${utc(schedule.from)} - ${utc(schedule.through)}`
            : from !== null
              ? `after ${utc(schedule.from)}`
              : through !== null
                ? `by ${utc(schedule.through)}`
                : "-";
    return {
      id: str(r.id) || `reset-${index}`,
      name:
        str(r.type) === "reset_credit"
          ? "Reset credit"
          : str(r.type) === "direct_reset"
            ? "Usage reset"
            : text(r.type),
      provider: status,
      metrics: { published: timestamp },
      fields: {
        Status: status,
        Scope: str(presentation.scopeLabel) || "Unknown",
        Announced: utc(r.createdAt),
        Confirmed: utc(r.confirmedAt),
        Expected: expected,
        Stage:
          (
            {
              预告: "announced",
              发卡预告: "credit announced",
              进展: "update",
              补充说明: "note",
              确认完成: "confirmed",
              确认发卡: "credit confirmed",
            } as Record<string, string>
          )[str(post.stage)] || text(post.stage),
        "Checked at": utc(root.checkedAt),
        "History from": utc(root.historyFrom),
      },
      summary: first(...posts.map((post) => post.originalText)) || undefined,
      url: first(...posts.map((post) => post.url)) || undefined,
      event: {
        day: timestamp === null ? "" : new Date(timestamp).toISOString().slice(0, 10),
        kind: str(r.type),
        status,
        timestamp,
      },
    };
  });
}

export function parseSource(id: TabId, body: string, aaNavigation?: string): Row[] {
  let rows: Row[];
  switch (id) {
    case "aa":
      rows = aa(body, aaNavigation);
      break;
    case "slop":
      rows = catalogRows(parseCatalog(body));
      break;
    case "tracker":
      rows = tracker(body);
      break;
    case "hot":
      rows = arr(obj(JSON.parse(body)).items)
        .flatMap((value, i) => newsRow(value, i))
        .sort((a, b) => (a.metrics.rank ?? Infinity) - (b.metrics.rank ?? Infinity))
        .slice(0, 10);
      break;
    case "daily": {
      const report = obj(obj(JSON.parse(body)).report);
      rows = [];
      for (const value of arr(report.sections)) {
        const section = obj(value);
        for (const item of arr(section.items))
          rows.push(...newsRow(item, rows.length, str(section.label), str(report.date)));
      }
      for (const value of arr(report.flashes))
        rows.push(...newsRow(value, rows.length, "Flash", str(report.date)));
      break;
    }
    case "resets":
      rows = resets(body);
      break;
  }
  if (!rows.length) throw new Error(`no recognizable rows in ${id} source`);
  return rows;
}
