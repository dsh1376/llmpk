import { describe, expect, test } from "bun:test";
import { parseCatalog, parseHistory, parseUsage } from "../../src/data/slopalytics.ts";

const fixture = (name: string) => Bun.file(new URL(`../fixtures/${name}`, import.meta.url)).text();
const bundle = await fixture("slopalytics_bundle.js");
const usage = await fixture("slopalytics_usage.json");
const history = await fixture("slopalytics_history.json");

/** `body` with the first `from` replaced. A stale `from` must not pass as a no-op. */
function swap(body: string, from: string, to: string) {
  expect(body).toContain(from);
  return body.replace(from, () => to);
}
/** `body` without the text from `start` up to `end`. */
function without(body: string, start: string, end: string) {
  return swap(body, body.slice(body.indexOf(start), body.indexOf(end)), "");
}
// biome-ignore lint/suspicious/noExplicitAny: the tests break the source data on purpose.
function edit(body: string, change: (data: any) => void) {
  const data = JSON.parse(body);
  change(data);
  return JSON.stringify(data);
}

describe("Slopalytics catalog", () => {
  const { variants, frontier, notable, labs } = parseCatalog(bundle);
  const variant = (id: string, source = bundle) =>
    parseCatalog(source).variants.find((item) => item.id === id);
  const shade = (light: string, dark: string) => ({ light, dark });

  test("keeps every variant, also old ones and ones without metrics", () => {
    expect(variants).toHaveLength(40);
    expect(new Set(variants.map((item) => item.family)).size).toBe(12);
    expect(variant("gpt-6-3-astra-persistent")).toMatchObject({
      effort: "persistent",
      effortOrder: 70,
      intelligence: null,
      code: { intelligence: 54.286696969696976, time: 1984.0760693737561 },
    });
  });

  test("maps a variant and keeps its missing numbers null", () => {
    expect(variant("muse-wonder-full")).toEqual({
      id: "muse-wonder-full",
      family: "muse-wonder-full",
      name: "Muse Wonder Full",
      lab: "meta",
      labName: "Meta",
      released: "2026-10-12",
      open: false,
      deprecated: false,
      effort: "max",
      effortLabel: "max",
      effortOrder: 60,
      intelligence: 46.4893123212574,
      cost: null,
      costTotal: null,
      tokens: 100998.07342986087,
      tokensTotal: 108727047,
      time: null,
      speed: null,
      inputPrice: null,
      outputPrice: null,
      context: 1_000_000,
      code: {
        intelligence: 44.87679797979802,
        cost: null,
        costTotal: null,
        tokens: 104848.54848484849,
        tokensTotal: 19697893,
        time: null,
      },
    });
    expect(variant("apertus-70b-instruct")).toMatchObject({
      effort: "none",
      effortLabel: "Non-reasoning",
      open: true,
      context: 65536,
      code: null,
    });
  });

  test("marks the source flag and the site's override set as deprecated", () => {
    // The source flag of this row is false. Only the override set makes it old.
    expect(variant("gemini-3-5-flash-lite")?.deprecated).toBe(true);
    expect(variant("claude-4-5-haiku")?.deprecated).toBe(true);
    expect(variant("gpt-6-3-astra")?.deprecated).toBe(false);
    // Later sets in the bundle have other uses. They never stand in for a removed override.
    const removed = `${swap(bundle, "Rt=new Set([`gemini-3-5-flash-lite`]),", "")},Q=new Set([\`gpt-6-3-astra\`])`;
    expect(variant("gemini-3-5-flash-lite", removed)?.deprecated).toBe(false);
    expect(variant("gpt-6-3-astra", removed)?.deprecated).toBe(false);
  });

  test("lists default, notable and lab colors in source order, light color first", () => {
    expect(frontier).toEqual([
      { family: "gpt-6-3-astra", tier: "Large", color: shade("#303840", "#f1f3f5") },
      { family: "gpt-6-luna", tier: "Small", color: shade("#748292", "#939daa") },
      { family: "claude-opus-5-6", tier: "Large", color: shade("#ae5235", "#df9477") },
      { family: "claude-haiku-5-5", tier: "Small", color: shade("#c4805f", "#b98a74") },
      { family: "gemini-4-neon", tier: "Large", color: shade("#4d7c0f", "#a3e635") },
      { family: "gemini-4-hydrogen", tier: "Medium", color: shade("#2f9a5c", "#8fdcab") },
      { family: "muse-wonder-full", tier: "Large", color: shade("#1d5aa8", "#4b96ff") },
    ]);
    expect(notable).toEqual([{ family: "reflection-beam", color: shade("#486d30", "#a8cd79") }]);
    expect(labs).toEqual([
      { id: "openai", name: "OpenAI", color: shade("#303840", "#f1f3f5") },
      { id: "anthropic", name: "Anthropic", color: shade("#ae5235", "#df9477") },
      { id: "google", name: "Google", color: shade("#218347", "#56ca80") },
      { id: "meta", name: "Meta", color: shade("#236bbd", "#5ea4ff") },
      { id: "reflection", name: "Reflection", color: shade("#486d30", "#a8cd79") },
    ]);
  });

  test("finds every part by shape, not by variable name", () => {
    let renamed = bundle;
    for (const [from, to] of [
      ["var Ft={", "var a={"],
      ["}]},It={", "}]},b={"],
      ["}},Lt={", "}},c={"],
      ["},Rt=new Set(", "},d=new Set("],
      ["),zt=[", "),e=["],
    ] as const)
      renamed = swap(renamed, from, to);
    expect(parseCatalog(renamed)).toEqual({ variants, frontier, notable, labs });
  });

  test("empties only the palette part that is missing", () => {
    const noTiers = parseCatalog(without(bundle, "It={", "Lt={"));
    expect(noTiers).toEqual({ variants, frontier: [], notable, labs });
    const noExtras = parseCatalog(without(bundle, "Lt={", "Rt=new"));
    expect(noExtras).toEqual({ variants, frontier, notable: [], labs });
    const noLabs = parseCatalog(swap(bundle, "zt=[{id:", "zt=[{key:"));
    expect(noLabs).toEqual({ variants, frontier, notable, labs: [] });
  });

  test("empties a palette part that changed shape", () => {
    const openai = "light-dark(#303840, #f1f3f5)";
    for (const changed of [
      swap(bundle, openai, "oklch(1 0 0)"),
      swap(bundle, "tier:`Small`", "tier:`Tiny`"),
      swap(bundle, openai, "`+shade+`"),
    ]) {
      expect(parseCatalog(changed)).toEqual({ variants, frontier: [], notable, labs });
    }
    // A tier map with another key order is not the map of notable families.
    const reordered = bundle.replace(/tier:`(\w+)`,color:`([^`]*)`/g, "color:`$2`,tier:`$1`");
    expect(parseCatalog(reordered)).toEqual({ variants, frontier: [], notable, labs });
    const colored = swap(bundle, "color:`light-dark(#486d30, #a8cd79)`}},Rt", "hue:1}},Rt");
    expect(parseCatalog(colored)).toEqual({ variants, frontier, notable: [], labs });
  });

  test("reads an absent optional number as null and rejects a wrong type", () => {
    const speed = "speed:96.5806541349818,";
    expect(variant("claude-4-5-haiku", swap(bundle, speed, ""))?.speed).toBeNull();
    expect(variant("apertus-70b-instruct", swap(bundle, ",code:null", ""))?.code).toBeNull();
    expect(() => parseCatalog(swap(bundle, speed, "speed:`96`,"))).toThrow("numeric");
    expect(() => parseCatalog(swap(bundle, "code:null", "code:5"))).toThrow("object");
  });

  test("drops a row without an id and rejects a table without rows", () => {
    const blank = swap(bundle, "id:`muse-wonder-full`", "id:``");
    expect(parseCatalog(blank).variants).toHaveLength(39);
    expect(() => parseCatalog("models:[{id:``}]")).toThrow("slopalytics");
    expect(() => parseCatalog("{}")).toThrow("Slopalytics");
  });

  test("never evaluates an unsupported expression", () => {
    expect(() => parseCatalog(swap(bundle, "effortOrder:60", "effortOrder:x()"))).toThrow(
      "unsupported bundle expression",
    );
  });
});

describe("Slopalytics usage", () => {
  test("reads a snapshot and leaves unknown keys out", () => {
    const snapshot = parseUsage(usage);
    expect(snapshot.fetchedAt).toBe(Date.UTC(2026, 11, 22, 2, 24, 7, 139));
    expect([snapshot.start, snapshot.endExclusive]).toEqual(["2026-12-15", "2026-12-22"]);
    expect([snapshot.sent.length, snapshot.models.length, snapshot.metrics.length]).toEqual([
      56, 126, 133,
    ]);
    expect(snapshot.sent[0]).toEqual({ day: "2026-12-15", harness: "codex", turns: 29228 });
    expect(snapshot.models[0]).toEqual({
      day: "2026-12-15",
      harness: "antigravity",
      model: "Other models",
      turns: 1897,
    });
    // The source row also has `cacheTurns` and `pricedOutput`.
    expect(snapshot.metrics[0]).toStrictEqual({
      day: "2026-12-15",
      harness: "opencode",
      model: "Other models",
      terminal: 2798,
      tokenTurns: 2685,
      pricedTurns: 122,
      input: 10733160905,
      output: 55102885,
      fresh: 447378222,
      cached: 10259892992,
      written: 25545943,
      completed: 2584,
      failed: 118,
      interrupted: 93,
      subagentTurns: 2798,
      subagents: 132,
      timedTurns: 2575,
      durationMs: 1132999515,
      estimatedCost: 262.9342,
    });
    expect(snapshot.prices?.rates["Opus 5.5"]).toEqual([4, 0.2, 5, 20]);
    expect(snapshot.prices?.note).toStartWith("USD per million tokens");
    expect(Object.keys(snapshot.queries)).toEqual(["sent", "models", "completed", "metrics"]);
  });

  test("accepts schema version 4 only and names the one it found", () => {
    expect(() => parseUsage(edit(usage, (data) => (data.schemaVersion = 5)))).toThrow("version 5");
    expect(() => parseUsage("{}")).toThrow("version missing");
  });

  test("takes an absent count as 0 only where the site does", () => {
    const sent = edit(usage, (data) => delete data.sent[0].turns);
    expect(parseUsage(sent).sent[0]?.turns).toBe(0);
    for (const broken of [
      edit(usage, (data) => delete data.models[0].turns),
      edit(usage, (data) => delete data.metrics[0].durationMs),
      edit(usage, (data) => (data.metrics[0].estimatedCost = null)),
      edit(usage, (data) => (data.sent[0].turns = "29228")),
      edit(usage, (data) => (data.prices.rates["Opus 5.5"][0] = "4")),
    ])
      expect(() => parseUsage(broken)).toThrow("numeric");
  });

  test("treats metrics and prices as optional, and the other parts as required", () => {
    const bare = parseUsage(
      edit(usage, (data) => {
        delete data.metrics;
        delete data.prices;
      }),
    );
    expect(bare.metrics).toEqual([]);
    expect(bare.prices).toBeUndefined();
    for (const key of ["sent", "models"])
      expect(() => parseUsage(edit(usage, (data) => delete data[key]))).toThrow("usage format");
    expect(() => parseUsage(edit(usage, (data) => delete data.queries))).toThrow("queries");
    const empty = edit(usage, (data) => Object.assign(data, { sent: [], models: [] }));
    expect(() => parseUsage(empty)).toThrow("no recognizable rows");
  });

  test("requires a time zone, real days and string names", () => {
    const local = edit(usage, (data) => (data.fetchedAt = "2026-12-22T02:24:07"));
    expect(() => parseUsage(local)).toThrow("zone");
    for (const broken of [
      edit(usage, (data) => (data.start = "2026-02-30")),
      edit(usage, (data) => (data.sent[0].day = "12/15/2026")),
      edit(usage, (data) => delete data.metrics[0].day),
    ])
      expect(() => parseUsage(broken)).toThrow("ISO day");
    expect(() => parseUsage(edit(usage, (data) => (data.models[0].model = 5)))).toThrow("string");
    expect(() => parseUsage(edit(usage, (data) => delete data.sent[0].harness))).toThrow("harness");
  });
});

describe("Slopalytics balance history", () => {
  test("maps the columns and marks estimated days", () => {
    const { rows } = parseHistory(history);
    expect(rows).toHaveLength(60);
    expect(rows[0]).toEqual({
      day: "2026-04-08",
      claudeAgent: 0.4015,
      codex: 0.5985,
      antigravity: 0,
      estimated: false,
    });
    expect(rows.at(-1)).toEqual({
      day: "2026-12-21",
      claudeAgent: 0.48,
      codex: 0.3228,
      antigravity: 0.1972,
      estimated: false,
    });
    expect(rows.find((row) => row.antigravity > 0)?.day).toBe("2026-04-15");
    const estimated = rows.filter((row) => row.estimated).map((row) => row.day);
    expect([estimated.length, estimated[0], estimated.at(-1)]).toEqual([
      10,
      "2026-10-17",
      "2026-10-26",
    ]);
  });

  test("keeps gaps and days without shares as they are", () => {
    const gaps = edit(history, (data) => {
      data.rows = [
        ["2026-05-01", 0.5, 0.5, 0, 0],
        ["2026-05-04", 0, 0, 0, 0],
      ];
    });
    expect(parseHistory(gaps).rows.map((row) => [row.day, row.claudeAgent])).toEqual([
      ["2026-05-01", 0.5],
      ["2026-05-04", 0],
    ]);
  });

  test("accepts schema version 3 with the known columns only", () => {
    expect(() => parseHistory(edit(history, (data) => (data.schemaVersion = 2)))).toThrow(
      "version 2",
    );
    const reordered = edit(history, (data) => data.columns.reverse());
    expect(() => parseHistory(reordered)).toThrow("columns");
  });

  test("rejects wrong types and a history without rows", () => {
    for (const [change, message] of [
      [["2026-05-01", "0.5", 0.5, 0, 0], "numeric"],
      [["2026-05-01", 0.5, 0.5, 0], "numeric"],
      [["May 1", 0.5, 0.5, 0, 0], "ISO day"],
      [{ day: "2026-05-01" }, "array"],
    ] as const) {
      const broken = edit(history, (data) => (data.rows[0] = change));
      expect(() => parseHistory(broken)).toThrow(message);
    }
    expect(() => parseHistory(edit(history, (data) => (data.rows = [])))).toThrow(
      "no recognizable rows",
    );
  });
});
