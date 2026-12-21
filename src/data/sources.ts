import { type BoardId, formatValue, type Row } from "../model.ts";
import { parseLiteralAfterModels, parseModelsLiteral } from "./literal.ts";
import { afterKey, extractStream, objectsWith } from "./rsc.ts";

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
const bool = (value: unknown): boolean | null => {
  if (value == null) return null;
  if (typeof value !== "boolean") throw new Error("expected boolean field");
  return value;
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
const money = (value: number | null) => formatValue(value, "money");
const count = (value: number | null) => formatValue(value, "tokens");
const text = (value: unknown) => str(value) || "-";
const color = (value: unknown) => (/^#[\da-f]{6}$/i.test(str(value)) ? str(value) : undefined);
const metrics = (data: ObjectData, keys: Record<string, string>) =>
  Object.fromEntries(Object.entries(keys).map(([key, source]) => [key, num(data[source])]));

// Slopalytics supplies the same numbers as `effortOrder`.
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

function splitMode(name: string): Pick<Row, "model" | "mode" | "modeOrder"> {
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
      },
      fields: {
        "Input /M": money(input),
        "Output /M": money(output),
        "Cache hit /M": money(hit),
        "Cache write /M": money(write),
        "No cache 3:1 /M": money(uncached),
        Released: dates.get(slug) || "-",
        Weights: weights === null ? "-" : weights ? "Open" : "Closed",
      },
      url: slug ? `https://artificialanalysis.ai/models/${encodeURIComponent(slug)}` : undefined,
    };
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [row];
  });
}

type Shades = Pick<Row, "color" | "lightColor">;

// Bundle variable names change on each deploy, so the shape of the data finds each part.
const SLOP_KEY = "(?:[\"'`][^\"'`]+[\"'`]|[\\w$]+)";
const SLOP_TIERS = new RegExp(`\\{${SLOP_KEY}:\\{tier:`);
const SLOP_EXTRAS = new RegExp(`\\{${SLOP_KEY}:\\{color:`);
const SLOP_LABS = /\[\{id:["'`][^"'`]+["'`],name:["'`][^"'`]+["'`],color:/;

function slopShades(body: string, opening: RegExp): Map<string, Shades> {
  const shades = new Map<string, Shades>();
  // A changed palette must not hide the rows. The client warns when no default model is found.
  try {
    const data = parseLiteralAfterModels(body, opening);
    const entries = Array.isArray(data)
      ? data.map((lab) => [str(obj(lab).id), lab] as const)
      : Object.entries(obj(data));
    for (const [key, value] of entries) {
      const pair = /^light-dark\((#[\da-f]{6}),\s*(#[\da-f]{6})\)$/i.exec(str(obj(value).color));
      if (pair) shades.set(key, { lightColor: pair[1], color: pair[2] });
    }
  } catch {
    return new Map();
  }
  return shades;
}

function slop(body: string): Row[] {
  const models = arr(parseModelsLiteral(body));
  const tiers = slopShades(body, SLOP_TIERS);
  const extras = slopShades(body, SLOP_EXTRAS);
  const labs = slopShades(body, SLOP_LABS);
  return models.flatMap((value) => {
    const r = obj(value);
    const id = str(r.id);
    if (bool(r.deprecated) || !id) return [];
    const effort = str(r.effortLabel).trim();
    const family = str(r.family);
    const suffix = effort && effort.toLowerCase() !== "non-reasoning" ? ` [${effort}]` : "";
    return [
      {
        id,
        name: `${text(r.name)}${suffix}`,
        model: text(r.name),
        mode: effort.toLowerCase(),
        modeOrder: num(r.effortOrder) ?? undefined,
        provider: str(r.labName).trim() || "-",
        ...(tiers.get(family) ?? extras.get(family) ?? labs.get(str(r.lab))),
        featured: tiers.has(family) || undefined,
        metrics: metrics(r, {
          intelligence: "intelligence",
          price: "cost",
          time: "time",
          tokens: "tokens",
          speed: "speed",
        }),
        fields: {
          Intelligence: bool(r.estimated) ? "AA estimate (~)" : "Measured",
          "Full run cost": money(num(r.costTotal)),
          "Full run tokens": count(num(r.tokensTotal)),
          Context: count(num(r.context)),
          "Input /M": money(num(r.inputPrice)),
          "Output /M": money(num(r.outputPrice)),
          Released: text(r.released),
        },
        url: "https://slopalytics.com/",
      },
    ];
  });
}

// The site's leaderboard config hides these models from its table.
const FRONTIER_HIDDEN = new Set(["Obsidian 3"]);
// lab_colors shares one color across several labs, so labs come from name prefixes.
const FRONTIER_LABS: Record<string, string> = {
  Claude: "Anthropic",
  DeepSeek: "DeepSeek",
  GLM: "Zhipu",
  GPT: "OpenAI",
  Gemini: "Google",
  Grok: "xAI",
  Inkling: "Thinking Machines",
  Kimi: "Moonshot",
  Mistral: "Mistral",
  Muse: "Meta",
  SWE: "Cognition",
};
// Harness display names from the site's leaderboard bundle.
const FRONTIER_HARNESSES: Record<string, string> = {
  devin: "Devin CLI",
  chisel: "Devin CLI",
  chisel_swe1: "Devin CLI",
  "claude-code": "Claude Code",
  codex: "Codex",
  "grok-build": "Grok Build",
  muse: "Muse Code",
  "gemini-cli": "Gemini CLI",
  vibe: "Mistral Vibe",
  "mini-swe-agent": "mini-swe-agent",
};

const FRONTIER_METRICS = {
  intelligence: "new_score",
  pass: "correct",
  price: "cost",
  flag: "flagged_rate",
  tokens: "tokens",
};

function frontier(body: string): Row[] {
  const r = obj(JSON.parse(body));
  const data = obj(r.data);
  const colors = obj(r.colors);
  const efforts = obj(r.efforts);
  return arr(r.models).flatMap((value) => {
    const name = str(value);
    if (FRONTIER_HIDDEN.has(name)) return [];
    const scores = obj(data[name]);
    let order = 0;
    const entries = arr(efforts[name]).map((v) => {
      const effort = str(v);
      const mode = effort === "none" || effort === "na" ? "" : effort;
      // The source lists efforts low to high, so an unknown one stays next to the one before it.
      // An unknown first one still counts as reasoning.
      order = mode ? (MODE_ORDER.get(mode) ?? Math.max(order, 1)) : 0;
      const data = obj(obj(scores[effort]).main);
      return { data, mode: { mode, order, metrics: metrics(data, FRONTIER_METRICS) } };
    });
    // Ties keep the earlier effort, as the site does.
    let best: (typeof entries)[number] | undefined;
    for (const entry of entries) {
      const score = entry.mode.metrics.intelligence ?? null;
      if (score !== null && (!best || score > (best.mode.metrics.intelligence ?? -Infinity)))
        best = entry;
    }
    if (!best) return [];
    const hex = /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(str(colors[name]))
      ? str(colors[name]).slice(0, 7)
      : undefined;
    const provider = FRONTIER_LABS[name.split(/[\s-]/)[0] ?? ""] ?? "-";
    const effort = best.mode.mode;
    const harness = str(obj(r.harness)[name]);
    const minutes = num(best.data.duration_min);
    return [
      {
        id: name,
        name: effort ? `${name} [${effort}]` : name,
        model: name,
        mode: effort,
        modeOrder: best.mode.order,
        modes: entries
          .map((entry) => entry.mode)
          .filter((mode) => mode.metrics.intelligence !== null),
        provider,
        color: hex,
        metrics: best.mode.metrics,
        fields: {
          Harness: FRONTIER_HARNESSES[harness] ?? text(harness),
          "Time/run": formatValue(minutes === null ? null : minutes * 60, "duration"),
        },
        url: "https://cognition.com/frontiercode",
      },
    ];
  });
}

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

export function parseSource(id: BoardId, body: string, aaNavigation?: string): Row[] {
  let rows: Row[];
  switch (id) {
    case "aa":
      rows = aa(body, aaNavigation);
      break;
    case "slop":
      rows = slop(body);
      break;
    case "frontier":
      rows = frontier(body);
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
