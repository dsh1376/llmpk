import { describe, expect, test } from "bun:test";
import { parseSource } from "../../src/data/sources.ts";

const fixture = (name: string) => Bun.file(new URL(`../fixtures/${name}`, import.meta.url)).text();

describe("source parity", () => {
  test("Tracker rejects offsets in both the table and details", () => {
    const [row] = parseSource(
      "tracker",
      JSON.stringify({ pages: [{ model: "X", lastSeenAt: "2026-10-22T10:00:00+08:00" }] }),
    );
    expect(row?.metrics.published).toBeNull();
    expect(row?.fields["Last seen"]).toBe("-");
  });

  test("Resets rejects empty events before caching the history", () => {
    for (const event of [null, {}, { unrelated: true }]) {
      const body = JSON.stringify({ checkedAt: "x", historyFrom: "y", events: [event] });
      expect(() => parseSource("resets", body)).toThrow("reset event");
    }
  });

  test("Daily keeps article IDs when stories move within a section", async () => {
    const body = await fixture("aihot_daily.json");
    const original = parseSource("daily", body)[0];
    const data = JSON.parse(body);
    data.report.sections[0].items.reverse();
    const refreshed = parseSource("daily", JSON.stringify(data));
    expect(refreshed.find((row) => row.id === original?.id)?.url).toBe(original?.url);
  });

  test("timestamps require explicit time and zone", () => {
    const tracker = parseSource(
      "tracker",
      JSON.stringify({ pages: [{ slug: "x", model: "X", lastSeenAt: "2026-10-22" }] }),
    );
    expect(tracker[0]?.metrics.published).toBeNull();
    const resets = parseSource(
      "resets",
      JSON.stringify({
        checkedAt: "x",
        historyFrom: "x",
        events: [{ createdAt: "2026-10-23T12:47:34" }],
      }),
    );
    expect(resets[0]?.event?.day).toBe("");
  });

  test("Resets sorts by the date it shows and Frontier keeps an unknown first effort", async () => {
    const [event] = parseSource(
      "resets",
      JSON.stringify({
        checkedAt: "x",
        historyFrom: "x",
        events: [{ createdAt: "2026-12-01T00:00:00Z", confirmedAt: "2026-12-10T00:00:00Z" }],
      }),
    );
    expect(event?.event?.day).toBe("2026-12-10");
    expect(event?.metrics.published).toBe(Date.parse("2026-12-10T00:00:00Z"));
    const main = { new_score: 0.5, cost: 1 };
    const [row] = parseSource(
      "frontier",
      JSON.stringify({
        models: ["X"],
        efforts: { X: ["ultralow", "low"] },
        data: { X: { ultralow: { main }, low: { main } } },
      }),
    );
    expect(row?.modes?.map((mode) => mode.order > 0)).toEqual([true, true]);
  });

  test("daily preserves metadata without a section label", () => {
    const rows = parseSource(
      "daily",
      JSON.stringify({
        report: {
          date: "2026-10-24",
          sections: [{ items: [{ title: "X", publishedAt: "2026-10-24T12:00:00Z" }] }],
        },
      }),
    );
    expect(rows[0]?.fields["Report date"]).toBe("2026-10-24");
    expect(rows[0]?.metrics.published).toBe(Date.parse("2026-10-24T12:00:00Z"));
    expect(rows[0]?.fields.Published).toBe("2026-10-24 12:00 UTC");
  });

  test("resets finds English text and URL in separate posts", () => {
    const rows = parseSource(
      "resets",
      JSON.stringify({
        checkedAt: "x",
        historyFrom: "x",
        events: [
          {
            posts: [
              { originalText: null, url: null },
              { originalText: "Confirmed", url: "https://x.com/example" },
            ],
          },
        ],
      }),
    );
    expect(rows[0]?.summary).toBe("Confirmed");
    expect(rows[0]?.url).toBe("https://x.com/example");
  });
  test("AA joins releases and derives prices without inventing missing values", async () => {
    const rows = parseSource("aa", await fixture("aa_leaderboard.html"));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.some((row) => row.metrics.intelligence !== null)).toBe(true);
    expect(rows.some((row) => row.fields.Released !== "-")).toBe(true);
    const opus = rows.find((row) => row.id === "claude-opus-5-5");
    expect(opus?.metrics.price).toBeCloseTo(2.94);
    expect(opus?.metrics.cache).toBeCloseTo(0.95);
    expect(opus?.fields["No cache 3:1 /M"]).toBe("$8.00");
    expect(opus?.fields.Released).toBe("2026-09-22");
    expect(rows.find((row) => row.name.includes("Qwen"))?.metrics.price).toBeNull();
  });

  test("AA preserves null names but rejects supplied invalid numeric types", () => {
    const html = (row: unknown) =>
      `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify(row))}])</script>`;
    expect(
      parseSource("aa", html({ slug: "x", name: null, contextWindowTokens: 10 }))[0]?.name,
    ).toBe("-");
    expect(() => parseSource("aa", html({ slug: "x", contextWindowTokens: "bad" }))).toThrow(
      "numeric",
    );
  });

  test("AA splits the reasoning mode from the model name", () => {
    const split = (name: string) => {
      const data = JSON.stringify({ slug: "x", name, contextWindowTokens: 10 });
      const [row] = parseSource(
        "aa",
        `<script>self.__next_f.push([1,${JSON.stringify(data)}])</script>`,
      );
      expect(row?.name).toBe(name);
      return [row?.model, row?.mode, row?.modeOrder];
    };
    expect(split("Opus (Max, Default Fallback)")).toEqual(["Opus", "max", 60]);
    expect(split("Opus (Default Fallback)")).toEqual(["Opus", "", undefined]);
    expect(split("Qwen (Non-reasoning)")).toEqual(["Qwen", "non-reasoning", 0]);
    expect(split("Qwen (Reasoning)")).toEqual(["Qwen", "reasoning", 35]);
    expect(split("Quasar (Max, Based on GLM-5.3)")).toEqual([
      "Quasar (Based on GLM-5.3)",
      "max",
      60,
    ]);
    expect(split("Sol (Daybreak Blue, max)")).toEqual(["Sol (Daybreak Blue)", "max", 60]);
    for (const name of ["Bolt (Q4_K_M) (64K Context)", "SEED Think (32B)", "Jamba Reasoning 3B"])
      expect(split(name)).toEqual([name, "", undefined]);
  });

  test("Slopalytics parses literals safely and drops deprecated models", async () => {
    const rows = parseSource("slop", await fixture("slopalytics_bundle.js"));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.some((row) => row.name.includes("["))).toBe(true);
    expect(() => parseSource("slop", "models:[{id:`x`,name:evil()}]")).toThrow();
  });

  test("Slopalytics separates modes and takes colors from the site palette", async () => {
    const body = await fixture("slopalytics_bundle.js");
    const rows = parseSource("slop", body);
    expect(rows.map((row) => [row.model, row.mode, row.modeOrder])).toEqual([
      ["Claude Opus 5.5", "max", 60],
      ["Claude Opus 5.5", "low", 20],
      ["Apertus 70B Instruct", "non-reasoning", 0],
    ]);
    const palette = (source: string) =>
      parseSource("slop", source).map((row) => [row.color, row.lightColor, row.featured]);
    expect(palette(body)).toEqual([
      ["#df9477", "#ae5235", true],
      ["#df9477", "#ae5235", true],
      ["#a8cd79", "#486d30", undefined],
    ]);
    // The site prefers the tier map, then the extra map, then the lab.
    const layered = body
      .replace('L={"claude-opus-5-5"', 'L={"other"')
      .replace('R={"apertus-70b-instruct"', 'R={"claude-opus-5-5"');
    expect(palette(layered)).toEqual([
      ["#a8cd79", "#486d30", undefined],
      ["#a8cd79", "#486d30", undefined],
      [undefined, undefined, undefined],
    ]);
    expect(palette(layered.replace('R={"claude-opus-5-5"', 'R={"other"'))[0]).toEqual([
      "#df9477",
      "#ae5235",
      undefined,
    ]);
  });

  test("Slopalytics keeps rows without a usable palette", async () => {
    const body = await fixture("slopalytics_bundle.js");
    const table = body.slice(0, body.indexOf(",L={"));
    for (const source of [
      table,
      body.replaceAll("light-dark(", "oklch("),
      body.replaceAll("color:`light-dark", "color:shade`light-dark"),
      `${table},L={"claude-opus-5-5":{tier:\`Large\`,`,
    ]) {
      const rows = parseSource("slop", source);
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => !row.color && !row.lightColor && !row.featured)).toBe(true);
    }
    expect(() => parseSource("slop", body.replace("effortOrder:60", "effortOrder:x()"))).toThrow();
  });

  test("Frontier 2.0 uses main subset, best score effort and site-hidden models", async () => {
    const rows = parseSource("frontier", await fixture("frontiercode_data.json"));
    expect(rows.map((row) => row.id)).toEqual([
      "SWE-2",
      "GPT-6 Astra",
      "Muse Wonder 1.0",
      "Claude Opus 5.5",
      "SWE-1.7",
    ]);
    const swe = rows.find((row) => row.id === "SWE-1.7");
    expect(swe?.name).toBe("SWE-1.7");
    expect(swe?.mode).toBe("");
    const opus = rows.find((row) => row.id === "Claude Opus 5.5");
    expect(opus?.name).toBe("Claude Opus 5.5 [max]");
    expect(opus?.metrics.intelligence).toBeCloseTo(0.4545);
    expect(opus?.metrics.pass).toBeCloseTo(0.497);
    expect(opus?.metrics.flag).toBeCloseTo(0.0288);
    expect(opus?.provider).toBe("Anthropic");
    expect(rows.map((row) => row.fields.Harness)).toEqual([
      "Devin CLI",
      "Codex",
      "Muse Code",
      "Claude Code",
      "Devin CLI",
    ]);
    expect(opus?.color).toBe("#FF5833");
    expect(opus?.modes?.find((mode) => mode.mode === "low")?.metrics.intelligence).toBeCloseTo(
      0.147,
      3,
    );
    expect(rows.map((row) => row.provider)).toEqual([
      "Cognition",
      "OpenAI",
      "Meta",
      "Anthropic",
      "Cognition",
    ]);
  });

  test("Frontier keeps the metrics of every evaluated effort", async () => {
    const body = await fixture("frontiercode_data.json");
    const rows = parseSource("frontier", body);
    const opus = rows.find((row) => row.id === "Claude Opus 5.5");
    expect([opus?.model, opus?.mode, opus?.modeOrder]).toEqual(["Claude Opus 5.5", "max", 60]);
    expect(opus?.modes?.map((mode) => [mode.mode, mode.order])).toEqual([
      ["low", 20],
      ["medium", 30],
      ["high", 40],
      ["xhigh", 50],
      ["max", 60],
    ]);
    expect(opus?.modes?.at(-1)?.metrics).toEqual(opus?.metrics ?? {});
    expect(rows.find((row) => row.id === "SWE-2")?.modes?.[0]?.metrics).toEqual({
      intelligence: 0.1556,
      pass: 0.176,
      price: 0.442,
      flag: 0.0197,
      tokens: 28705,
    });
    const swe = rows.find((row) => row.id === "SWE-1.7");
    expect([swe?.model, swe?.mode, swe?.modeOrder]).toEqual(["SWE-1.7", "", 0]);
    expect(swe?.modes?.map((mode) => [mode.mode, mode.order])).toEqual([["", 0]]);

    const data = JSON.parse(body);
    data.data["SWE-2"].medium.main.new_score = null;
    const partial = parseSource("frontier", JSON.stringify(data));
    expect(partial.find((row) => row.id === "SWE-2")?.modes?.map((mode) => mode.mode)).toEqual([
      "high",
      "max",
    ]);
  });

  test("Tracker keeps release/leak evidence", async () => {
    const rows = parseSource("tracker", await fixture("aitracker_model_pages.json"));
    expect(rows).toHaveLength(4);
    expect(rows[0]?.fields.Posts).toBe("1");
    expect(rows[0]?.fields).toMatchObject({ Posts: "1", Events: "0" });
    expect(rows[0]?.url).toBe("https://live.aitracker.bot/minicpm-ocr-1.0");
  });

  test("Hot ranks and Daily flattens sections then flashes without repeating lead", async () => {
    expect(parseSource("hot", await fixture("aihot_hot_topics.json"))).toHaveLength(3);
    const rows = parseSource("daily", await fixture("aihot_daily.json"));
    expect(rows).toHaveLength(8);
    expect(rows[0]?.fields.Section).toBe("模型发布/更新");
    expect(rows[6]?.fields.Section).toBe("Flash");
    expect(rows[0]?.metrics.published).toBeNull();
    expect(rows[0]?.fields.Published).toBe("-");
  });

  test("Resets uses presentation status and UTC event dates", async () => {
    const rows = parseSource("resets", await fixture("aihot_codex_resets.json"));
    expect(rows).toHaveLength(4);
    expect(rows[0]?.fields.Status).toBe("likely_completed");
    expect(rows[2]?.event?.day).toBe("2026-10-08");
    expect(rows[2]?.event?.kind).toBe("reset_credit");
    expect(rows[0]?.summary).toContain("Landing tomorrow");
  });

  test.each(["aa", "frontier", "slop", "tracker", "hot", "daily", "resets"] as const)(
    "%s reports unrecognized data",
    (id) => {
      expect(() => parseSource(id, "{}")).toThrow();
    },
  );
});
