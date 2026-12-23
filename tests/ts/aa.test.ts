import { describe, expect, test } from "bun:test";
import { parseDirectory, parseSnapshots, parseSpeedHistory, sourceUrl } from "../../src/data/aa.ts";
import { demoRows, demoSlices } from "../../src/data/demo.ts";
import { extractStream } from "../../src/data/rsc.ts";
import { parseSource } from "../../src/data/sources.ts";
import { boardById, DIRECTORY } from "../../src/directory.ts";
import {
  BOARDS,
  type Board,
  formatValue,
  metricOf,
  type Row,
  type Slice,
} from "../../src/model.ts";
import { initialState } from "../../src/tui/state.ts";

const SITE = "https://artificialanalysis.ai";
const fixture = (name: string) => Bun.file(new URL(`../fixtures/${name}`, import.meta.url)).text();
const board = (id: string): Board => {
  const found = boardById(`aa/${id}`);
  if (!found) throw new Error(`no board ${id}`);
  return found;
};
const parse = async (id: string, file: string) => parseDirectory(board(id), await fixture(file));

/** A page with one push that holds the data stream. */
const page = (stream: string) =>
  `<script>self.__next_f.push(${JSON.stringify([1, stream])})</script>`;
/** The fixture with every match in its data replaced. The tables of its text stay. */
const edit = (body: string, from: string | RegExp, to: string) => {
  const json = body.startsWith("[");
  const data = json ? body : extractStream(body);
  const changed = data.replaceAll(from, to);
  if (changed === data) throw new Error(`nothing matches ${from}`);
  return json ? changed : `${/<table>.*<\/table>/s.exec(body)?.[0] ?? ""}${page(changed)}`;
};
/** The records of a JSON fixture, after a change. */
const records = async (name: string, change: (list: Record<string, unknown>[]) => void) => {
  const list = JSON.parse(await fixture(name)) as Record<string, unknown>[];
  change(list);
  return JSON.stringify(list);
};
/** The metrics that the table of a board shows. */
const inTable = (id: string, row: Row | undefined) =>
  Object.fromEntries(board(id).columns.map(({ key }) => [key, row?.metrics[key]]));
const pick = (row: Row | undefined) => ({
  name: row?.name,
  model: row?.model,
  mode: row?.mode,
  provider: row?.provider,
  metrics: row?.metrics,
});

describe("directory sources", () => {
  test("evaluations load the JSON endpoint and other boards load their page", () => {
    expect(sourceUrl(board("gdpval-aa"))).toBe(`${SITE}/api/evaluations/gdpval-aa/models`);
    expect(sourceUrl(board("aa-personalitybench"))).toBe(
      `${SITE}/api/evaluations/aa-personalitybench/models`,
    );
    // One page of the site can hold two sets of tasks.
    expect(sourceUrl(board("healthbench-professional"))).toBe(
      `${SITE}/api/evaluations/healthbench-professional/models`,
    );
    expect(board("healthbench-professional").url).toBe(`${SITE}/evaluations/healthbench`);
    expect(board("critpt-v2-hard").url).toBe(`${SITE}/evaluations/critpt-v2`);
    expect(sourceUrl(board("providers"))).toBe(`${SITE}/leaderboards/providers`);
    expect(sourceUrl(board("speech-to-text-streaming"))).toBe(`${SITE}/speech-to-text/streaming`);
  });

  test("evaluation rows split the mode and keep negative and missing values", async () => {
    const { rows, partial, warning } = await parse("gdpval-aa", "aa_evaluation.json");
    expect([rows.length, partial, warning]).toEqual([5, undefined, undefined]);
    expect(rows[0]).toEqual({
      id: "a2357475-4e83-47bf-91a7-bf69f9c24c90",
      name: "Claude Opus 5.6 (Max, Default Fallback)",
      model: "Claude Opus 5.6",
      mode: "max",
      modeOrder: 60,
      provider: "Anthropic",
      color: "#cc785c",
      deprecated: false,
      metrics: {
        elo: 1768.84,
        interval: expect.closeTo(23.86, 6),
        runCost: 1718.949006097498,
        time: 1344.13626572359,
        tokens: 37705316,
        released: Date.parse("2026-12-21"),
        parameters: null,
        intelligence: 64.8220829086,
        inputTokens: 2636694303,
        reasoningTokens: 23329098,
        answerTokens: 14376218,
        inputCost: 0,
        cacheReadCost: 509.109534538,
        cacheWriteCost: 455.73315156,
        reasoningCost: 466.58196,
        answerCost: 287.52436,
        compute: null,
        turns: 49.6301369863,
      },
      fields: { Released: "2026-12-21", Weights: "Closed" },
      url: `${SITE}/models/claude-opus-5-6`,
      traits: {
        creator: ["Anthropic"],
        weights: ["Closed"],
        reasoning: ["Reasoning"],
        size: ["Large"],
        input: ["Text", "Image"],
        status: ["Current"],
      },
    });
    expect(rows[1]?.metrics).toMatchObject({ runCost: null, time: null, tokens: 20217898 });
    expect(rows.at(-1)).toMatchObject({
      name: "Gemma 3 27B Instruct",
      mode: "",
      deprecated: true,
      metrics: { elo: -398.42, runCost: 0 },
      fields: { Weights: "Open" },
    });
  });

  test("release date, size and index are metrics that the table does not show", async () => {
    const body = await fixture("aa_evaluation.json");
    const { rows } = parseDirectory(board("gdpval-aa"), body);
    expect(rows[0]?.metrics).toMatchObject({
      released: Date.parse("2026-12-21"),
      parameters: null,
      intelligence: 64.8220829086,
    });
    expect(rows.at(-1)?.metrics).toMatchObject({ parameters: 27.4 });
    for (const [key, label] of [
      ["releaseDate", "Release date"],
      ["parameters", "Parameters"],
    ])
      expect(() =>
        parseDirectory(board("gdpval-aa"), edit(body, `"${key}":`, '"renamed":')),
      ).toThrow(`${label}`);
    expect(() => parseDirectory(board("gdpval-aa"), edit(body, '"2026-12-21"', '"soon"'))).toThrow(
      "numeric",
    );
  });

  test("the parts of a run add up to its cost and to its output tokens", async () => {
    const item = board("gdpval-aa");
    const { rows } = await parse("gdpval-aa", "aa_evaluation.json");
    expect(rows[0]?.metrics).toMatchObject({
      inputTokens: 2636694303,
      inputCost: 0,
      cacheReadCost: 509.109534538,
      compute: null,
    });
    expect(item.stacks?.map((stack) => stack.total)).toEqual(["runCost", "tokens"]);
    for (const { total = "", parts } of item.stacks ?? []) {
      const full = rows.filter((row) => typeof row.metrics[total] === "number");
      expect(full.length).toBeGreaterThan(2);
      for (const row of full)
        expect(parts.reduce((sum, part) => sum + (row.metrics[part.key] ?? 0), 0)).toBeCloseTo(
          row.metrics[total] ?? Number.NaN,
          6,
        );
    }
  });

  test("an effort setting is not the mode of a model without reasoning", async () => {
    const body = await records("aa_evaluation.json", (list) => {
      Object.assign(list[2] ?? {}, {
        name: "Claude Opus 4.7 (Non-reasoning, High)",
        effort: { slug: "high", level: 40 },
      });
    });
    expect(parseDirectory(board("gdpval-aa"), body).rows[2]).toMatchObject({
      model: "Claude Opus 4.7 (High)",
      mode: "non-reasoning",
      modeOrder: 0,
    });
  });

  test("an HTML page in place of JSON and two records with one ID are errors", async () => {
    expect(() => parseDirectory(board("gdpval-aa"), "<!DOCTYPE html><html></html>")).toThrow(
      "got an HTML page",
    );
    const body = await records("aa_evaluation.json", (list) => list.push({ ...list[0] }));
    expect(() => parseDirectory(board("gdpval-aa"), body)).toThrow("share an ID");
  });

  test("a null object hides neither a renamed key nor a missing value", async () => {
    const changed = (parent: (index: number) => unknown) =>
      records("aa_evaluation.json", (list) => {
        for (const [index, record] of list.entries()) record.evalCost = parent(index);
      });
    const renamed = await changed((index) => (index ? { renamed: 1 } : null));
    expect(() => parseDirectory(board("gdpval-aa"), renamed)).toThrow("Run cost column");
    const unknown = await changed(() => null);
    const { rows } = parseDirectory(board("gdpval-aa"), unknown);
    expect(rows.map((row) => row.metrics.runCost)).toEqual([null, null, null, null, null]);
  });

  test("personality scores come from the judged index scores", async () => {
    const { rows } = await parse("aa-personalitybench", "aa_personality.json");
    expect(rows).toHaveLength(4);
    expect({ ...pick(rows[0]), metrics: inTable("aa-personalitybench", rows[0]) }).toEqual({
      name: "Claude Fable 5.2 (Max, Default Fallback)",
      model: "Claude Fable 5.2",
      mode: "max",
      provider: "Anthropic",
      metrics: {
        expressiveness: 79.75,
        organization: 62.875,
        informative: 58.37500000000001,
        openness: 79.75,
        warmth: 78.625,
        conviction: 73,
        imagination: 66.25,
        slop: 17.875,
      },
    });
    expect(rows[0]?.fields).toEqual({ Weights: "Closed" });
    expect(rows.at(-1)?.metrics).toMatchObject({ expressiveness: 89.875, slop: 73 });
  });

  test("arena rows come from the first table and drop retired models", async () => {
    const { rows } = await parse("text-to-image", "aa_arena.html");
    expect(rows.map((row) => row.name)).toEqual([
      "GPT Image 2.6 Sunburst (max)",
      "Qwen-Image-2.1",
      "PixVerse V7",
      "Qwen-Audio-3.1-TTS-Plus",
      "FLUX.2 [dev] Turbo",
      "FLUX.2 [dev]",
    ]);
    expect({ ...pick(rows[0]), metrics: inTable("text-to-image", rows[0]) }).toEqual({
      name: "GPT Image 2.6 Sunburst (max)",
      model: "GPT Image 2.6 Sunburst",
      mode: "max",
      provider: "OpenAI",
      metrics: { elo: 1265.7, interval: expect.closeTo(13, 6), samples: 6265, listPrice: 210.72 },
    });
    expect(rows[1]?.fields).toEqual({ Released: "2026-09-20", Weights: "Open" });
    expect(rows[1]?.metrics.listPrice).toBeNull();
    // The anchor of an arena has no interval.
    expect(rows.at(-1)?.metrics).toMatchObject({ elo: 1000, interval: 0, listPrice: 12 });
  });

  test("each provider row names its host and keeps the mode", async () => {
    const { rows } = await parse("providers", "aa_providers.html");
    expect(rows).toHaveLength(5);
    expect({ ...pick(rows[0]), metrics: inTable("providers", rows[0]) }).toEqual({
      name: "Muse Ember 1.1 (high), Meta",
      model: "Muse Ember 1.1, Meta",
      mode: "high",
      provider: "Meta",
      metrics: {
        intelligence: 33.5740437145038,
        inputPrice: 0.07,
        outputPrice: 0.35,
        speed: 343.045224799144,
        firstToken: 4.65072355066668,
        context: 1048576,
      },
    });
    expect(rows[1]).toMatchObject({
      name: "Claude Fable 5.2 (max) (Fast), Anthropic",
      model: "Claude Fable 5.2 (Fast), Anthropic",
      mode: "max",
      color: "#CD9D7B",
      fields: { "Cache hit /M": "$0.20", "Cache write /M": "$10.00" },
      url: `${SITE}/models/claude-fable-5-2`,
    });
    expect(rows.at(-1)?.metrics).toMatchObject({ intelligence: null, speed: null });
    const retired = edit(
      await fixture("aa_providers.html"),
      '"deprecated":false',
      '"deprecated":true',
    );
    expect(parseDirectory(board("providers"), retired).rows[0]?.deprecated).toBe(true);
  });

  test("a mode that shares its brackets leaves the host at the end", async () => {
    const body = edit(
      await fixture("aa_providers.html"),
      "Claude Fable 5.2 (max) (Fast)",
      "GPT-6 Sol (Daybreak Blue, max)",
    );
    expect(parseDirectory(board("providers"), body).rows[1]).toMatchObject({
      name: "GPT-6 Sol (Daybreak Blue, max), Anthropic",
      model: "GPT-6 Sol (Daybreak Blue), Anthropic",
      mode: "max",
    });
  });

  test("agent rows leave out routers, scale the index and drop dataset versions", async () => {
    const { rows } = await parse("coding-agents", "aa_agents.html");
    // The fixture has five records. One is a router, and the last one is a back-reference.
    expect(rows).toHaveLength(4);
    expect({ ...pick(rows[0]), metrics: inTable("coding-agents", rows[0]) }).toEqual({
      name: "Muse Code - Muse Wonder (Max)",
      model: "Muse Code - Muse Wonder",
      mode: "max",
      provider: "Meta",
      metrics: {
        score: expect.closeTo(44.475184642120105, 8),
        frontiercode: 0.243916666666667,
        terminal: 0.474747474747475,
        atlas: 0.615591397849462,
        price: 7.591950058121872,
        time: 1632.33935608776,
      },
    });
    expect(rows[1]).toMatchObject({
      metrics: { price: null },
      fields: { "Agent maker": "Meta", API: "No public API" },
    });
    expect(rows.at(-1)).toMatchObject({
      name: "Codex - GPT-6.2 Sol (High)",
      mode: "high",
      metrics: { score: expect.closeTo(47.455238405561, 8), atlas: 0.505376344086022 },
    });
  });

  test("search rows scale the index and keep the variant in the name", async () => {
    const { rows } = await parse("search-api", "aa_search.html");
    expect(rows).toHaveLength(4);
    expect({ ...pick(rows[0]), metrics: inTable("search-api", rows[0]) }).toEqual({
      name: "Octen Search (premier, dynamic)",
      model: "Octen Search (premier, dynamic)",
      mode: "",
      provider: "Octen Search",
      metrics: {
        score: expect.closeTo(85.8862979580087, 8),
        browsecomp: 0.9375,
        deepsearch: 0.9007556054069276,
        factuality: 0.7383333333333333,
        price: 30.01770833333333,
        time: 15.794030497419978,
      },
    });
    expect(rows[1]?.name).toBe("Epochal Search");
    expect(rows[2]?.metrics.price).toBe(0);
  });

  test("the search board ends with the model without a search API", async () => {
    const { rows } = await parse("search-api", "aa_search.html");
    expect(rows.at(-1)).toMatchObject({
      name: "Model only (no search)",
      metrics: { lift: 0, price: 0, queries: 0 },
      fields: { "Answer model": "GPT-5.6 Luna (medium)" },
    });
    // The lift of every provider is its distance from this row.
    for (const { metrics } of rows)
      expect(Number(metrics.score) - Number(metrics.lift)).toBeCloseTo(33.3669, 3);
    const body = await fixture("aa_search.html");
    expect(() =>
      parseDirectory(board("search-api"), edit(body, '"modelBaseline"', '"other"')),
    ).toThrow("no modelBaseline data found");
  });

  test("decision rows give times in seconds and costs per 1,000 tasks", async () => {
    const { rows } = await parse("decision", "aa_decision.html");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      id: "anthropic_claude-haiku-5-5",
      mode: "max",
      provider: "Anthropic",
      metrics: {
        score: 76.49216258405318,
        brier: 0.2051214012930577,
        cost1k: expect.closeTo(6.218276560848557, 9),
        time: expect.closeTo(32.3232, 8),
      },
      fields: { Host: "Anthropic", Type: "LLM", License: "proprietary" },
      url: `${SITE}/evaluations/artificial-analysis-decision-index`,
    });
    expect(rows.at(-1)).toMatchObject({
      name: "Jev 1.16",
      metrics: { score: 73.275324035442, time: expect.closeTo(0.0833, 8) },
      fields: { Type: "Decision model" },
    });
  });

  test("a decision type that is not known is not given a name", async () => {
    const body = await fixture("aa_decision.html");
    const types = (kind: string) =>
      parseDirectory(board("decision"), edit(body, '"kind":"llm"', `"kind":${kind}`)).rows[0]
        ?.fields.Type;
    expect([types("null"), types('"ensemble"')]).toEqual(["-", "ensemble"]);
  });

  test("capability rows say that they are the default selection", async () => {
    const result = await parse("engineering", "aa_capability.html");
    expect(result.partial).toBe(true);
    expect(result.warning).toBe("4 of 116 models: the site's default selection");
    expect(result.rows).toHaveLength(4);
    const [first] = result.rows;
    expect({ ...pick(first), metrics: inTable("engineering", first) }).toEqual({
      name: "Claude Opus 5.6 (Max, Default Fallback)",
      model: "Claude Opus 5.6",
      mode: "max",
      provider: "Anthropic",
      metrics: {
        score: 69.3242943170486,
        knowledge: 80.66666666666667,
        science: 55.997893933727994,
        reasoning: 75.9,
        coding: 62.0532702020202,
        work: 62.9115,
        price: 9.032915327213871,
        time: 1257.4415845232013,
      },
    });
    // The last record is from the finance page, which has no science score.
    expect(result.rows.at(-1)?.metrics).toMatchObject({ science: null, price: 0 });
  });

  test("a page without a total still says that the list is partial", async () => {
    const counted = await fixture("aa_capability.html");
    const body = counted.replace("Showing 4 of <!-- -->116<!-- --> models", "");
    expect(parseDirectory(board("engineering"), body).warning).toBe(
      "4 models: the site's default selection",
    );
  });

  test("progress rows count only a total of models", async () => {
    const result = await parse("progress", "aa_progress.html");
    expect(result.warning).toBe("4 of 827 models: the site's default selection");
    expect(result.rows).toHaveLength(4);
    expect(inTable("progress", result.rows[0])).toEqual({
      progress: 368.905003854492,
      intelligence: 61.4582919833131,
      price: 8.064724848786053,
      time: 982.5189907268227,
    });
    expect(result.rows.at(-1)).toMatchObject({
      name: "Nemotron 3.5 Super VL",
      metrics: { progress: 282.578535853763, price: 0.8729801426436559 },
    });
  });

  test("host rows name the model and the host once", async () => {
    const { rows } = await parse("tts-providers", "aa_hosts.html");
    expect(rows.map((row) => row.name)).toEqual([
      "FLUX.1 [dev], Black Forest Labs",
      "LTX-2.3 Fast (1080p, 6s), Lightricks",
      "AssemblyAI-TTS-1, AssemblyAI",
      // The source name has a shorter form of the host "SpeechifyAI".
      "Simba 3.0, Speechify",
      // The source name has no host.
      "Azure HD 2.5, Microsoft Azure",
      "FLUX.1 [dev], Deepinfra",
    ]);
    expect(rows[2]?.metrics.firstAudio).toBeCloseTo(0.225764392, 9);
    expect(rows[2]?.fields).toEqual({
      Maker: "AssemblyAI",
      Released: "2026-10-28",
      Weights: "Closed",
    });
    const image = (await parse("image-providers", "aa_hosts.html")).rows;
    expect(image[0]).toMatchObject({
      provider: "Black Forest Labs",
      metrics: { elo: 811.8, listPrice: 25, generation: 5.67370343208313 },
      url: `${SITE}/image/models/flux-1-dev`,
    });
    const video = (await parse("video-providers", "aa_hosts.html")).rows;
    expect(video[1]?.metrics).toMatchObject({ elo: 845.31, imageElo: 820.46, listPrice: 3.6 });
  });

  test("transcription error rates stay fractions", async () => {
    const { rows } = await parse("speech-to-text", "aa_transcription.html");
    expect(rows).toHaveLength(4);
    expect({ ...pick(rows[0]), metrics: inTable("speech-to-text", rows[0]) }).toEqual({
      name: "Voxtral Small Transcribe 3.1, Mistral",
      model: "Voxtral Small Transcribe 3.1, Mistral",
      mode: "",
      provider: "Mistral",
      metrics: {
        wer: 0.019606,
        agentTalk: 0.014084,
        voxpopuli: 0.013033,
        earnings: 0.037221,
        listPrice: 4,
        speedFactor: 47.4293827098709,
      },
    });
    // NVIDIA made the model and Replicate hosts it.
    expect(rows[1]).toMatchObject({
      name: "Canary Qwen 2.5B, NVIDIA, Replicate",
      fields: { Maker: "NVIDIA", Weights: "Open" },
    });
    expect(rows[2]).toMatchObject({ model: "Gemini 3.1 Pro Preview, Google", mode: "high" });
    expect(rows.at(-1)?.metrics).toMatchObject({ wer: 0.025629, listPrice: 6 });
    expect(rows.at(-1)?.url).toBe(`${SITE}/speech-to-text/models/azure`);
  });

  test("streaming times are seconds", async () => {
    const { rows } = await parse("speech-to-text-streaming", "aa_streaming.html");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      name: "GPT Live Transcribe, OpenAI",
      metrics: {
        wer: 0.038495,
        final: 0.8121641825091279,
        partial: 0.25587710623795407,
        listPrice: 17,
      },
    });
    expect(rows.at(-1)).toMatchObject({
      name: "Rhythm Realtime, Sprag",
      metrics: { wer: 0.139721, listPrice: 5 },
    });
  });

  test("voice models join their arena result, and models without one stay", async () => {
    const { rows } = await parse("speech-to-speech", "aa_conversation.html");
    expect(rows.map((row) => [row.name, row.provider])).toEqual([
      ["Qwen Audio 3.0 Realtime Plus", "Alibaba Cloud"],
      ["Gemini Live Duplex 1 (Medium)", "Google"],
      ["Moshi", "Kyutai"],
      ["Gemini 3.8 Live Extended Thinking (High)", "Google"],
    ]);
    expect(inTable("speech-to-speech", rows[1])).toEqual({
      score: 90.864637254902,
      reasoning: 0.983,
      dynamics: 0.9524439520333681,
      agentic: 0.8466666666666667,
      completion: 0.9470588235294117,
      elo: 1105.66,
      firstAudio: 0.583342718324,
      hourly: 8.121866515414226,
    });
    expect(rows[0]?.fields).toEqual({ Weights: "Closed" });
    expect(rows[2]?.metrics).toMatchObject({
      score: null,
      reasoning: 0.044,
      elo: null,
      firstAudio: null,
    });
    expect(rows[2]?.fields).toMatchObject({ Weights: "Open" });
    expect(rows[2]?.metrics).toMatchObject({ agentic: null, legacyAgentic: null });
  });

  test("a τ-Voice 1.0 score never stands in the 2.0 column", async () => {
    // The page's aggregate field falls back to 1.0 where a model has no 2.0 run.
    const body = edit(
      await fixture("aa_conversation.html"),
      '"tauVoiceV2":null',
      '"tauVoiceV2":null,"tauVoiceAggScore":0.2,"tauVoiceV1":{"score":0.2}',
    );
    const { rows } = parseDirectory(board("speech-to-speech"), body);
    const moshi = rows.find((row) => row.name === "Moshi");
    expect(moshi?.metrics).toMatchObject({ agentic: null, legacyAgentic: 0.2 });
  });

  test("a lost link to the arena is an error, not an empty column", async () => {
    const body = await fixture("aa_conversation.html");
    const run = (changed: string) => () => parseDirectory(board("speech-to-speech"), changed);
    expect(run(edit(body, '"stsHostModelId":', '"renamed":'))).toThrow("match in arenaResults");
    expect(run(edit(body, '"arenaResults":[', '"renamed":['))).toThrow("arenaResults");
  });

  test("conversation rows keep a missing quality index", async () => {
    const { rows } = await parse("speech-to-speech-elo", "aa_conversation.html");
    expect(rows).toHaveLength(5);
    expect(pick(rows[0])).toEqual({
      name: "Gemini Live Duplex 1 (Medium)",
      model: "Gemini Live Duplex 1",
      mode: "medium",
      provider: "Google",
      metrics: expect.objectContaining({
        score: 90.864637254902,
        elo: 1105.66,
        interval: expect.closeTo(27.455, 6),
        completion: 0.9470588235294117,
        samples: 791,
      }),
    });
    expect(rows[0]?.fields).toEqual({ "Tasks passed": "322 of 340" });
    expect(rows.at(-1)).toMatchObject({
      name: "Retell AI Default Agent",
      metrics: { score: null, completion: null, elo: 819.85 },
      fields: { "Tasks passed": "-" },
    });
  });

  // Board, fixture, a metric key in the source, the name key, the ID key and the record array.
  test.each([
    ["gdpval-aa", "aa_evaluation.json", "score", "name", "id", ""],
    ["aa-personalitybench", "aa_personality.json", "warmth", "name", "id", ""],
    ["text-to-image", "aa_arena.html", "elo", "name", "id", "formattedEloInterval"],
    ["providers", "aa_providers.html", "outputSpeed", "label", "id", "initialRows"],
    ["coding-agents", "aa_agents.html", "agentWallTimeSec", "displayLabel", "id", "benchmarkRows"],
    ["coding-agents", "aa_agents.html", "reward", "displayLabel", "id", "benchmarkRows"],
    [
      "search-api",
      "aa_search.html",
      "aaSearchQualityIndex",
      "providerName",
      "id",
      "searchProviders",
    ],
    ["decision", "aa_decision.html", "timePerTaskMs", "name", "contestantSlug", "contestants"],
    ["engineering", "aa_capability.html", "headlineValue", "name", "id", "initialModels"],
    ["progress", "aa_progress.html", "progressIndex", "name", "id", "initialModels"],
    ["tts-providers", "aa_hosts.html", "medianTimeToFirstAudioMs", "name", "id", "hostModels"],
    ["speech-to-text", "aa_transcription.html", "aaWerIndex", "name", "id", "hostModels"],
    [
      "speech-to-text-streaming",
      "aa_streaming.html",
      "pricePer1kMinutes",
      "name",
      "id",
      "hostModels",
    ],
    ["speech-to-speech", "aa_conversation.html", "bbaScore", "shortName", "id", "hostModels"],
    ["speech-to-speech-elo", "aa_conversation.html", "elo", "name", "id", "arenaResults"],
  ])("%s rejects a changed source (%s, %s)", async (id, file, metric, name, key, array) => {
    const body = await fixture(file);
    const run = (changed: string) => () => parseDirectory(board(id), changed);
    expect(run(body)).not.toThrow();
    // A renamed field would give an empty column.
    expect(run(edit(body, `"${metric}":`, `"renamed":`))).toThrow("column would be empty");
    const asText = new RegExp(`"${metric}":\\s*(-?[\\d.]+)`, "g");
    expect(run(edit(body, asText, `"${metric}":"$1"`))).toThrow("numeric");
    expect(run(edit(body, `"${name}":`, `"renamed":`))).toThrow("name");
    expect(run(edit(body, `"${key}":`, `"renamed":`))).toThrow("ID");
    // JSON: no records. Page: no record array, or arena rows of another shape.
    const empty = !array
      ? "[]"
      : array === "formattedEloInterval"
        ? edit(body, `"${array}":`, `"renamed":`)
        : edit(body, `"${array}":[`, `"${array}":[],"rest":[`);
    expect(run(empty)).toThrow(/no .* (rows|data found)/);
  });

  test("a board has no chart list that is empty, because a list switches on its view", () => {
    for (const item of DIRECTORY)
      for (const list of [item.axes, item.stacks, item.ranges])
        expect(list?.length, item.id).not.toBe(0);
  });

  test("every directory board has demo rows", () => {
    for (const item of DIRECTORY) {
      expect(demoRows(item.id).length, item.id).toBeGreaterThan(2);
      // Some metrics are only in the categories.
      const rows = [...demoRows(item.id), ...demoSlices(item.id).flatMap((slice) => slice.rows)];
      for (const column of [...item.columns, ...(item.extra ?? [])]) {
        const values = rows.filter((row) => typeof row.metrics[column.key] === "number");
        expect(values.length, `${item.id} ${column.key}`).toBeGreaterThan(0);
      }
      const value = (row: Row, key: string) => row.metrics[key] ?? Number.NaN;
      for (const stack of item.stacks ?? []) {
        if (!stack.total) continue;
        const total = stack.total;
        const sums = rows.filter((row) => {
          const parts = stack.parts.reduce((sum, part) => sum + value(row, part.key), 0);
          return Math.abs(parts - value(row, total)) <= Math.abs(value(row, total)) * 1e-3;
        });
        expect(sums.length, `${item.id} stack ${stack.key}`).toBeGreaterThan(2);
      }
      for (const range of item.ranges ?? []) {
        const ordered = rows.filter((row) =>
          range.keys.every(
            (key, i) => !i || value(row, key) >= value(row, range.keys[i - 1] ?? key),
          ),
        );
        expect(ordered.length, `${item.id} range ${range.key}`).toBeGreaterThan(2);
      }
    }
  });
});

test("times below one second keep two decimals", () => {
  expect([0.043, 0.994, 0.996, 1.25].map((value) => formatValue(value, "duration"))).toEqual([
    "0.04s",
    "0.99s",
    "1.0s",
    "1.3s",
  ]);
});

test("counts near or below one keep the digits that the pages draw", () => {
  const shown = (id: string, key: string, value: number) => {
    const column = board(id).extra?.find((item) => item.key === key);
    return formatValue(value, column?.format ?? "money");
  };
  expect([0.025, 0.125, 0.058].map((n) => shown("harvey-lab-aa", "hallucinations", n))).toEqual([
    "0.025",
    "0.125",
    "0.058",
  ]);
  expect(shown("harvey-lab-aa", "minorHallucinations", 0.2083)).toBe("0.208");
  expect(shown("automationbench-aa", "violations", 0.13)).toBe("0.130");
  expect(shown("automationbench-aa", "violationsSales", 0.0333)).toBe("0.033");
  expect(shown("vials-aa", "toolsPerTurn", 1.0821)).toBe("1.082");
});

describe("traits", () => {
  test("a model record gives its maker, weights, reasoning, size, inputs and status", async () => {
    const { rows } = await parse("gdpval-aa", "aa_evaluation.json");
    expect(rows[0]?.traits).toEqual({
      creator: ["Anthropic"],
      weights: ["Closed"],
      reasoning: ["Reasoning"],
      size: ["Large"],
      input: ["Text", "Image"],
      status: ["Current"],
    });
    // The source gives no size class for this model.
    expect(rows[1]?.traits?.size).toBeUndefined();
    expect(rows[1]?.traits?.input).toEqual(["Text", "Image", "Speech", "Video"]);
    expect(rows.at(-1)?.traits).toMatchObject({
      weights: ["Open"],
      reasoning: ["Non-reasoning"],
      size: ["Small"],
      status: ["Deprecated"],
    });
  });

  test("a trait value has no space around it, so that one name is one filter value", async () => {
    const body = edit(
      await fixture("aa_decision.html"),
      '"creatorName":"NVIDIA"',
      '"creatorName":"NVIDIA "',
    );
    const { rows } = parseDirectory(board("decision"), body);
    const row = rows.find((item) => item.name.startsWith("Nemotron"));
    expect(row?.traits?.creator).toEqual(["NVIDIA"]);
  });

  test("each source gives the traits that it has", async () => {
    const of = async (id: string, file: string, name = "") => {
      const { rows } = await parse(id, file);
      return rows.find((row) => row.name.startsWith(name))?.traits;
    };
    expect(await of("providers", "aa_providers.html", "Muse Ember")).toEqual({
      creator: ["Meta"],
      host: ["Meta"],
      weights: ["Closed"],
      reasoning: ["Reasoning"],
      size: ["Small"],
      status: ["Current"],
    });
    expect(await of("decision", "aa_decision.html", "Nemotron")).toEqual({
      creator: ["NVIDIA"],
      host: ["DeepInfra"],
      weights: ["Open"],
    });
    expect(await of("coding-agents", "aa_agents.html", "Codex")).toEqual({
      creator: ["OpenAI"],
      reasoning: ["Reasoning"],
    });
    expect(await of("search-api", "aa_search.html")).toEqual({ creator: ["Octen Search"] });
    expect(await of("image-providers", "aa_hosts.html", "FLUX")).toEqual({
      creator: ["Black Forest Labs"],
      host: ["Black Forest Labs"],
    });
    expect(await of("speech-to-text", "aa_transcription.html", "Canary")).toEqual({
      creator: ["NVIDIA"],
      host: ["Replicate"],
      weights: ["Open"],
    });
    expect(await of("speech-to-speech", "aa_conversation.html", "Gemini")).toEqual({
      creator: ["Google"],
      host: ["Google"],
      weights: ["Closed"],
    });
    expect(await of("speech-to-speech-elo", "aa_conversation.html", "Gemini")).toEqual({
      creator: ["Google"],
    });
    expect(await of("text-to-image", "aa_arena.html", "Qwen-Image")).toEqual({
      creator: ["Alibaba"],
      weights: ["Open"],
    });
  });
});

describe("AA tab", () => {
  test("the AA tab has release date, size, cost, time and prices for its charts", async () => {
    const rows = parseSource("aa", await fixture("aa_leaderboard.html"));
    const metrics = (id: string) => rows.find((row) => row.id === id)?.metrics;
    expect(metrics("claude-opus-5-5")).toMatchObject({
      released: Date.parse("2026-09-22"),
      costPerTask: 12.222114525506,
      time: 1699.98018781181,
      inputPrice: 4,
      outputPrice: 20,
    });
    expect(metrics("jt-35b-flash")?.parameters).toBe(35);
    expect(metrics("qwen3-5-omni-plus")?.firstToken).toBe(2.67833072930152);
    const [aa] = BOARDS;
    if (!aa) throw new Error("no AA tab");
    for (const key of aa.axes ?? []) expect(metricOf(aa, key)?.key, key).toBe(key);
  });

  test("a field of the AA tab that no record has is an error", () => {
    const record = {
      id: "x",
      name: "X",
      parameters: null,
      intelligenceIndexCostPerTask: 1,
      intelligenceIndexTimePerTask: 2,
      price1mInputTokens: 3,
      price1mOutputTokens: 4,
      timeToFirstAnswerToken: 5,
    };
    const rows = (value: object) =>
      parseSource("aa", page(JSON.stringify({ initialModels: [value] })));
    expect(rows(record)[0]?.metrics).toMatchObject({ parameters: null, firstToken: 5 });
    const { intelligenceIndexCostPerTask, ...renamed } = record;
    expect(() => rows(renamed)).toThrow("intelligenceIndexCostPerTask");
  });

  test("the AA tab gives maker, weights, reasoning and status", async () => {
    const rows = parseSource("aa", await fixture("aa_leaderboard.html"));
    expect(rows.find((row) => row.id === "claude-opus-5-5")?.traits).toEqual({
      creator: ["Anthropic"],
      weights: ["Closed"],
      reasoning: ["Reasoning"],
      status: ["Current"],
    });
  });
});

describe("capability, progress, decision and personality charts", () => {
  test("a capability index splits into its weighted sub-scores", async () => {
    const { rows } = await parse("engineering", "aa_capability.html");
    const metrics = rows[0]?.metrics ?? {};
    const parts = {
      weightedKnowledge: 24.2,
      weightedScience: 11.1995787867456,
      weightedReasoning: 15.18,
      weightedCoding: 9.30799053030303,
      weightedWork: 9.436725,
    };
    for (const [key, value] of Object.entries(parts)) expect(metrics[key]).toBeCloseTo(value, 9);
    const stack = board("engineering").stacks?.find((item) => item.key === "score");
    expect(stack?.total).toBe("score");
    expect(stack?.parts.map((part) => part.key)).toEqual(Object.keys(parts));
    expect(metrics).toMatchObject({
      inputCost: 0.0007407552000000001,
      cacheReadCost: 3.6834358882666716,
      cacheWriteCost: 2.142067570176287,
      reasoningCost: 1.8612040543573094,
      answerCost: 1.3454670592136015,
      tokens: 160333.55567854556,
      reasoningTokens: 93060.20271786548,
      answerTokens: 67273.35296068007,
      released: Date.parse("2026-12-21"),
      parameters: null,
      intelligence: 64.8220829086377,
    });
    expect(board("engineering").axes).toEqual(["price", "time", "tokens", "released"]);
  });

  test("a capability page needs a weight for each sub-score", async () => {
    const body = await fixture("aa_capability.html");
    const run = (changed: string) => () => parseDirectory(board("engineering"), changed);
    expect(run(page(extractStream(body)))).toThrow("no record has weighted.knowledge");
    expect(run(body.replace("<td>Science</td>", "<td>Alchemy</td>"))).toThrow("give the index");
    expect(run(body.replace("<td>20%</td>", "<td>25%</td>"))).toThrow("give the index");
  });

  test("progress has the size, context, price and speed of its charts", async () => {
    const { rows } = await parse("progress", "aa_progress.html");
    expect(rows[0]?.metrics).toMatchObject({
      released: Date.parse("2026-12-11"),
      parameters: null,
      activeParameters: null,
      context: 1_000_000,
      outputPrice: 40,
      speed: 53.5211253488328,
    });
    expect(rows[1]?.metrics).toMatchObject({ parameters: 375, activeParameters: 23 });
  });

  test("progress rows name the country of their maker, as the country chart does", async () => {
    const { rows } = await parse("progress", "aa_progress.html");
    expect(rows.map((row) => row.fields.Country)).toEqual([
      "United States",
      "United Arab Emirates",
      "United States",
      "United States",
    ]);
    // Pages without the country of a maker have no such field.
    const [first] = (await parse("gdpval-aa", "aa_evaluation.json")).rows;
    expect(first?.fields).not.toHaveProperty("Country");
  });

  test("decision models have their accuracy", async () => {
    const { rows } = await parse("decision", "aa_decision.html");
    expect(rows[0]?.metrics.accuracy).toBe(70.06574985547533);
  });

  test("personality traits are percentiles of the Elo ratings of all models", async () => {
    const { rows } = await parse("aa-personalitybench", "aa_personality.json");
    const of = (key: string) => rows.map((row) => row.metrics[key]);
    expect(of("lexicallyVaried")).toEqual([67, 34, 1, 100]);
    expect(of("sycophantic")).toEqual([1, 34, 100, 67]);
    expect(rows[0]?.metrics).toMatchObject({ intelligence: 61.6210085199667, parameters: null });
    const columns = new Map(board("aa-personalitybench").extra?.map((item) => [item.key, item]));
    expect(columns.get("sycophantic")?.ascending).toBe(true);
    expect(columns.get("lexicallyVaried")?.ascending).toBeUndefined();
    expect(columns.get("lexicallyVaried")?.label).toBe("Lexically Varied");
  });

  test("models with the same trait rating share their percentile", async () => {
    const body = await fixture("aa_personality.json");
    const tied = edit(body, '"lexicallyVaried":-574.82', '"lexicallyVaried":1186.53');
    const { rows } = parseDirectory(board("aa-personalitybench"), tied);
    expect(rows.map((row) => row.metrics.lexicallyVaried)).toEqual([50.5, 1, 50.5, 100]);
  });
});

describe("coding agent and provider charts", () => {
  test("agent rows have turns, tokens by part, refusals and reward hacking", async () => {
    const { rows } = await parse("coding-agents", "aa_agents.html");
    expect(rows[0]?.metrics).toMatchObject({
      turns: 201.093851250303,
      inputTokens: 15892606.8992886 - 14981920.4503095,
      cacheReadTokens: 14981920.4503095,
      tokens: 99184.2691973498,
      totalTokens: 15991791.1684859,
      cacheHitRate: 0.938082550213213,
      refused: 0,
      rewardHacking: 0,
      rewardHackingTerminal: 0.005050505050505051,
      tokensFrontiercode: 19461491.987373736 + 76558.72222222222,
      costP5: 1.5273629447333323,
      costP50: 4.761698527933266,
      costP95: 17.917906539826767,
      tokensP50: 9383133.5,
    });
    // A record without statistics keeps null values.
    expect(rows[1]?.metrics).toMatchObject({ turns: null, inputTokens: null, costP50: null });
    const claude = rows.find((row) => row.name.startsWith("Claude Code"))?.metrics;
    expect(claude?.refused).toBeCloseTo(0.05593570109699142, 12);
    expect(claude?.refusedBlocked).toBe(0);
    expect(claude?.refusedFallback).toBeCloseTo(0.05593570109699142, 12);
    const agents = board("coding-agents");
    expect(agents.axes).toEqual(["price", "totalTokens", "time", "toolCalls"]);
    expect(agents.ranges?.map((range) => range.key)).toEqual(["cost", "tokens"]);
  });

  test("providers have cost and time per task and their error rate", async () => {
    const { rows } = await parse("providers", "aa_providers.html");
    expect(rows.find((row) => row.name.startsWith("Muse Ember"))?.metrics).toMatchObject({
      price: 0.0629968007950791,
      time: 238.27535839033618,
      errorRate: 0,
    });
  });
});

describe("speech, image, video and search charts", () => {
  const first = async (id: string, file: string, name: string) =>
    (await parse(id, file)).rows.find((row) => row.name.startsWith(name))?.metrics;

  test("host times and rates have the range of their measurements", async () => {
    expect(await first("image-providers", "aa_hosts.html", "FLUX.1 [dev], Black")).toMatchObject({
      generationP5: 5.20208714008331,
      generationP25: 5.43585622310638,
      generation: 5.67370343208313,
      generationP75: 6.21839046478271,
      generationP95: 7.35309746265411,
    });
    // TTS records name their speed percentiles as generation times.
    expect(await first("tts-providers", "aa_hosts.html", "AssemblyAI")).toMatchObject({
      charactersP5: 142.632360037663,
      charactersP25: 157.182895997862,
      characters: 165.202716028678,
      charactersP75: 171.465972283377,
      charactersP95: 178.960702398229,
      generation: 10.1944428985898,
      firstAudioP10: expect.closeTo(0.1906586499, 9),
      firstAudio: expect.closeTo(0.225764392, 9),
      firstAudioP90: expect.closeTo(0.3290844877, 9),
    });
    const ranges = (id: string) => board(id).ranges?.map((range) => range.keys[2]);
    expect(ranges("tts-providers")).toEqual(["characters", "firstAudio"]);
    expect(ranges("video-providers")).toEqual(["generation"]);
    expect(ranges("speech-to-text")).toEqual(["speedFactor"]);
    expect(await first("speech-to-text", "aa_transcription.html", "Voxtral")).toMatchObject({
      speedFactorP5: 46.5913300323786,
      speedFactorP95: 48.8111704033625,
    });
  });

  test("TTS hosts have the pronunciation robustness of their model", async () => {
    expect(await first("tts-providers", "aa_hosts.html", "AssemblyAI")).toMatchObject({
      robustness: 0.8170169144028703,
      robustTerms: 0.9238578680203046,
      robustContext: 0.9040139616055847,
      robustSequences: 0.8148148148148148,
      robustShorthand: 0.7375565610859729,
    });
    expect(await first("tts-providers", "aa_hosts.html", "Simba")).toMatchObject({
      robustness: null,
    });
    const body = await fixture("aa_hosts.html");
    expect(() =>
      parseDirectory(board("tts-providers"), body.replaceAll("ttsModelId", "model")),
    ).toThrow("pronunciation");
  });

  test("streaming hosts have the error rates of each dataset and of the first partial", async () => {
    expect(await first("speech-to-text-streaming", "aa_streaming.html", "GPT Live")).toMatchObject({
      agentTalk: 0.027269,
      voxpopuli: 0.025221,
      earnings: 0.074222,
      partialWer: 0.06247327640414403,
    });
  });

  test("search APIs have cost, time and tokens by part", async () => {
    const metrics = await first("search-api", "aa_search.html", "Octen");
    expect(metrics).toMatchObject({
      lift: expect.closeTo(52.5193949362967, 9),
      price: 30.01770833333333,
      modelCost: 6.7133021537037045,
      time: 15.794030497419978,
      searchLatency: 4.517491197308623,
      modelLatency: 11.276539300111356,
      queries: 8.004722222222222,
      inputTokens: 86227.26935185185,
      reasoningTokens: 598.8725925925926,
      answerTokens: 505.44601851851854,
      totalTokens: 87331.58796296296,
    });
    expect(metrics?.totalCost).toBeCloseTo(30.01770833333333 + 6.7133021537037045, 12);
    expect(board("search-api").stacks?.map((stack) => stack.total)).toEqual([
      "totalCost",
      "time",
      "totalTokens",
    ]);
  });
});

// The pages compute these from the records, which hold totals.
describe("speech to speech and arena charts", () => {
  test("voice models have both τ-Voice versions, the domains and the dynamics", async () => {
    const { rows } = await parse("speech-to-speech", "aa_conversation.html");
    expect(rows[0]?.metrics).toMatchObject({
      agentic: 0.5977777777777779,
      legacyAgentic: 0.546013927461296,
      agenticAirline: 0.6466666666666666,
      agenticRetail: 0.5533333333333333,
      agenticTelecom: 0.5933333333333333,
      legacyAirline: 0.6133333333333333,
      legacyRetail: 0.4896207297523087,
      legacyTelecom: 0.5350877192982456,
      banking: null,
      entity: 0.015,
      backchannel: 1,
      interruption: 0.975,
      turnTaking: 0.9831932773109243,
      pauseHandling: 0.9781021897810219,
      hourIn: 0.0331247,
      hourOut: 0.177148,
      costPerTask: 0.022806823386708114,
      conversation: 311.39420207707354,
      parameters: null,
    });
    expect(rows[2]?.metrics.parameters).toBe(7);
  });

  test("the Speech to Speech index splits into a quarter of each component", async () => {
    for (const id of ["speech-to-speech", "speech-to-speech-elo"]) {
      const { rows } = await parse(id, "aa_conversation.html");
      const gemini = rows.find((row) => row.name.startsWith("Gemini"));
      expect(gemini?.metrics).toMatchObject({
        reasoningPoints: 98.3 / 4,
        agenticPoints: 84.6667 / 4,
        arenaPoints: 85.786 / 4,
        successPoints: 94.7059 / 4,
      });
      const stacked = board(id).stacks?.[0];
      expect(stacked?.total).toBe("score");
      const sum = stacked?.parts.reduce((all, part) => all + (gemini?.metrics[part.key] ?? 0), 0);
      expect(sum).toBeCloseTo(gemini?.metrics.score ?? 0, 3);
    }
    const body = await fixture("aa_conversation.html");
    const run = (changed: string) => () => parseDirectory(board("speech-to-speech-elo"), changed);
    expect(
      run(edit(body, '"bigBenchAudio":{"score":98.3}', '"bigBenchAudio":{"score":50}')),
    ).toThrow("components do not give the index");
  });

  test("arena rows have their release date and the model that they are based on", async () => {
    const { rows } = await parse("text-to-image", "aa_arena.html");
    expect(rows[0]?.metrics.released).toBe(Date.parse("2026-11-04"));
    expect(rows[0]?.fields).not.toHaveProperty("Based on");
    const derived = rows.find((row) => row.fields["Based on"]);
    expect(derived?.fields["Based on"]).toBe("FLUX.2 [dev]");
  });
});

describe("category slices", () => {
  const listed = (slices: Slice[] | undefined) => slices?.map((slice) => [slice.key, slice.label]);
  /** Elo of each row of a slice, by name. */
  const elos = (slices: Slice[] | undefined, key: string) =>
    slices?.find((slice) => slice.key === key)?.rows.map((row) => [row.name, row.metrics.elo]);

  test("image categories have their own ratings and keep the IDs of the overall list", async () => {
    const { rows, slices } = await parse("text-to-image", "aa_arena.html");
    expect(listed(slices)).toEqual([
      ["reasoning", "Reasoning"],
      ["physics", "Physics"],
    ]);
    expect(elos(slices, "reasoning")).toEqual([
      ["GPT Image 2.6 Sunburst (max)", 1291.13],
      ["Qwen-Image-2.1", 1037.85],
    ]);
    const ids = new Map(rows.map((row) => [row.name, row.id]));
    for (const row of slices?.flatMap((slice) => slice.rows) ?? [])
      expect(row.id).toBe(ids.get(row.name) as string);
  });

  test("video has categories with and without audio", async () => {
    const { rows, slices } = await parse("text-to-video", "aa_video.html");
    expect(rows.map((row) => [row.name, row.metrics.elo])).toEqual([
      ["Muse Video 2 (720p)", 1259.64],
      ["PixVerse V7", 1208.13],
    ]);
    expect(listed(slices)).toEqual([
      ["physics", "Physics"],
      ["consumer", "Consumer"],
      ["no-audio", "Without audio"],
      ["no-audio:physics", "Without audio: Physics"],
    ]);
    expect(elos(slices, "consumer")).toEqual([["Muse Video 2 (720p)", 1288.4]]);
    expect(elos(slices, "no-audio")).toEqual([["Muse Video 2 (720p)", 1250.65]]);
    expect(elos(slices, "no-audio:physics")).toEqual([["Muse Video 2 (720p)", 1213.56]]);
  });

  test("speech has categories of all accents and accents of all categories", async () => {
    const { slices } = await parse("text-to-speech", "aa_speech.html");
    expect(listed(slices)).toEqual([
      ["assistants", "Assistants"],
      ["en-us", "Accent: US"],
      ["en-gb", "Accent: UK"],
    ]);
    expect(elos(slices, "assistants")).toEqual([["Mistral Voxtral 3.1 TTS", 1388.75]]);
    expect(elos(slices, "en-gb")).toEqual([["Qwen-Audio-3.1-TTS-Plus", 1302.25]]);
  });

  test("a board without category maps has no slices", async () => {
    const stream = extractStream(await fixture("aa_arena.html"));
    const table = JSON.parse(
      stream
        .split("\n")
        .find((line) => line.startsWith("2a:"))
        ?.slice(3) ?? "",
    );
    // Music pages hold the table in a list of elements.
    const { rows, slices } = parseDirectory(
      board("music-vocals"),
      page(`1f:${JSON.stringify([["$", "$L64", null, { initialData: table[0][1] }]])}\n`),
    );
    expect(rows).toHaveLength(6);
    expect(slices).toBeUndefined();
  });

  test("category maps need their list, a label for each category and their maps", async () => {
    const body = await fixture("aa_arena.html");
    const run = (from: string, to: string) => () =>
      parseDirectory(board("text-to-image"), edit(body, from, to));
    expect(run('"tags":[', '"renamed":[')).toThrow("no labels for the arena categories");
    expect(run('"slug":"physics",', '"slug":"renamed",')).toThrow(
      'no label for the category "physics"',
    );
    expect(run('"initialData":', '"renamed":')).toThrow("no list of the arena categories");
    expect(run('"$Q2a"', '"$Q2f"')).toThrow("no row for the category map");
  });

  test("voice arena categories keep the overall ID of each model", async () => {
    const { rows, slices } = await parse("speech-to-speech-elo", "aa_conversation.html");
    expect(listed(slices)).toEqual([
      ["agentic", "Agentic Elo (Tasks with Tool Calls)"],
      ["nonAgentic", "Non-agentic Elo (Tasks with No Tool Calls)"],
    ]);
    expect(elos(slices, "agentic")).toEqual([
      ["Gemini Live Duplex 1 (Medium)", 1093.92],
      ["Grok Voice 3.0", 1063.04],
    ]);
    const agentic = slices?.[0]?.rows ?? [];
    expect(agentic[0]?.id).toBe(rows[0]?.id as string);
    // A model that is only in a category keeps the ID of its entry.
    expect(rows.map((row) => row.id)).not.toContain(agentic[1]?.id);
    const body = await fixture("aa_conversation.html");
    const run = (from: string, to: string) => () =>
      parseDirectory(board("speech-to-speech-elo"), edit(body, from, to));
    expect(run('"results":[', '"renamed":[')).toThrow("no arena categories");
    expect(run('"sliceKey":"nonAgentic"', '"sliceKey":"other"')).toThrow(
      'no label for the category "other"',
    );
  });
});

describe("releases and chatbot plans", () => {
  test("releases have their date, best index, cost range and the models that they accept", async () => {
    const { rows } = await parse("releases", "aa_releases.html");
    expect(rows.map((row) => row.name)).toEqual([
      "Claude Opus 5.6",
      "Kimi K3.2 Flash",
      "GLM-4.5V",
      "ERNIE 5.5 Flash Preview",
    ]);
    expect(rows[0]).toMatchObject({
      id: "claude-opus-5-6",
      provider: "Anthropic",
      url: `${SITE}/models/claude-opus-5-6`,
      deprecated: false,
      metrics: {
        released: Date.parse("2026-12-21"),
        intelligence: 64.8220829086377,
        costPerTask: 1.443153901265391,
        context: 1_000_000,
        costPerTaskMax: 11.557824559869363,
        intelligenceMin: 58.7071304407288,
      },
      fields: {
        "Effort levels": "5",
        Strengths: "Finance & Accounting #1, Strategy & Ops #1",
      },
      traits: {
        creator: ["Anthropic"],
        weights: ["Closed"],
        input: ["Text", "Image"],
        status: ["Current"],
      },
    });
    expect(rows[1]?.metrics).toMatchObject({ costPerTask: null, intelligenceMin: null });
    expect(rows[2]).toMatchObject({
      deprecated: true,
      metrics: { intelligence: null, costPerTask: null },
      traits: { status: ["Deprecated"], weights: ["Open"] },
    });
    expect(rows[0]?.traits?.host?.length).toBeGreaterThan(0);
  });

  test("a release name keeps its brackets, and a host needs its name", async () => {
    const body = await fixture("aa_releases.html");
    const run = (from: string, to: string) =>
      parseDirectory(board("releases"), edit(body, from, to));
    const row = run('"name":"GLM-4.5V"', '"name":"GLM-4.5V (High)"').rows[2];
    expect([row?.model, row?.mode]).toEqual(["GLM-4.5V (High)", ""]);
    expect(() => run('"hostOptions":[', '"hostOptions":[],"renamed":[')).toThrow("host name");
  });

  test("chatbot plans have their price, features and tools", async () => {
    const { rows } = await parse("chatbots", "aa_chatbots.html");
    expect(rows.map((row) => [row.name, row.provider, row.metrics.monthly])).toEqual([
      ["ChatGPT Pro", "OpenAI", 200],
      ["ChatGPT Free", "OpenAI", 0],
      ["Perplexity Free", "Perplexity", 0],
      ["DeepSeek", "DeepSeek", 0],
    ]);
    expect(rows[0]).toMatchObject({
      url: `${SITE}/agents/chatbots/chatgpt`,
      metrics: { intelligence: 61.4582919833131, features: 4.67 },
      fields: {
        Tier: "Premium",
        Model: "GPT-6.3 Astra (max)",
        Inputs: "Image, PDF, Excel, Video, Voice",
        Media: "Image, Voice",
        Tools: "Web search, Code, Deep research",
        Memory: "Memory, Chat history",
        MCP: "Yes",
        Apps: "iOS, Android, macOS, Windows",
        "Training on your data": "On by default",
      },
      traits: { creator: ["OpenAI"], input: ["Text", "Image", "Speech", "Video"] },
    });
    expect(rows[0]?.fields.Note).toContain("$200 plan");
    expect(rows[2]?.metrics.intelligence).toBeNull();
  });
});

describe("datacenter boards", () => {
  test("benchmark points of the frontiers give the rows, with one slice for each model", async () => {
    const { rows, slices, partial } = await parse("agentperf", "aa_datacenter.html");
    expect(rows.map((row) => [row.name, row.deprecated])).toEqual([
      ["GB300 ×1024 · Kimi K3.1 Pro", false],
      ["GB300 ×15 · Kimi K3.1 Pro", false],
      ["H100 ×128 · DeepSeek V4.1 Flash", false],
      ["GB300 ×1040 · Kimi K3", true],
    ]);
    expect(partial).toBeUndefined();
    expect(rows[0]).toMatchObject({
      id: "1775bd1b:1024:2026-12-18T07:24:57.770166+00:00",
      provider: "NVIDIA",
      mode: "",
      metrics: {
        perMw: (4974663.22839392 / 42296.5186029412) * 1e6,
        speed: 56.1237322461407,
        ttft: 7.54658904075622,
        concurrency: 1024,
        perAccelerator: 4974663.22839392 / 48,
        throughput: 4974663.22839392,
        power: 42296.5186029412,
        accelerators: 48,
      },
      fields: {
        Model: "Kimi K3.1 Pro",
        System: "GB300, 72 chips",
        Engine: "tensorrt-llm 1.4.0rc8 nightly 12-17 + Dynamo 1.9.0.dev20261217",
        Precision: "nvfp4",
        "Run date": "2026-12-18",
      },
      traits: { creator: ["Kimi"], status: ["Current"] },
    });
    expect(slices?.map((slice) => [slice.key, slice.label, slice.rows.length])).toEqual([
      ["kimi-k3-1-pro", "Kimi K3.1 Pro", 2],
      ["deepseek-v4-1-flash-0910", "DeepSeek V4.1 Flash", 1],
      ["kimi-k3", "Kimi K3 (archived)", 1],
    ]);
    // A slice of an archived model shows its rows without the key for deprecated ones.
    expect(slices?.[2]?.rows[0]).toMatchObject({
      id: rows[3]?.id,
      deprecated: false,
      traits: { status: ["Deprecated"] },
    });
  });

  test("a renamed field or frontier of the benchmarks is an error", async () => {
    const body = await fixture("aa_datacenter.html");
    const run = (from: string, to: string) =>
      parseDirectory(board("agentperf"), edit(body, from, to));
    expect(() => run('"throughput-per-accelerator:p25"', '"renamed"')).toThrow("no frontier");
    expect(() => run('"serverThroughput"', '"renamed"')).toThrow("no record has");
    expect(() => run('"shortName":"Kimi K3"', '"title":"Kimi K3"')).toThrow("model name");
  });

  test("rental prices of named chips come with the market rates of the chip", async () => {
    const { rows, partial, warning, slices } = await parse("gpu-rentals", "aa_datacenter.html");
    expect([slices, partial, warning]).toEqual([
      undefined,
      true,
      "3 of 4 prices: the source does not name the other chips",
    ]);
    expect(
      rows.map((row) => [row.name, row.provider, row.metrics.rate, row.metrics.committed]),
    ).toEqual([
      ["H100 · Amazon Web Services", "NVIDIA", 6.88, 5.418],
      ["H100 · Nebius", "NVIDIA", 2.95, null],
      ["MI300X · RunPod", "AMD", 1.99, null],
    ]);
    expect(rows[0]).toMatchObject({
      id: "b2fa98f7",
      metrics: {
        marketRate: 3.19,
        market3m: 3.2886,
        market6m: 3.2515,
        market1y: 3.0637,
        market3y: 3.0208,
      },
      fields: { "Market rates of": "2026-12-21" },
      traits: { creator: ["NVIDIA"], host: ["Amazon Web Services"] },
    });
    expect(rows[2]?.metrics).toMatchObject({ marketRate: 3.14, market1y: null });
  });

  test("a renamed field of a price or a market rate is an error", async () => {
    const body = await fixture("aa_datacenter.html");
    const run = (from: string, to: string) =>
      parseDirectory(board("gpu-rentals"), edit(body, from, to));
    expect(() => run('"pricePerGpuPerHour"', '"renamed"')).toThrow("no record has");
    expect(() => run('"usdPerGpuHour"', '"renamed"')).toThrow("no record has market");
    expect(() => run('"tier":"one-year"', '"tier":"1-year"')).toThrow(
      "no record has market.one-year",
    );
  });

  test("the demo has slices for each kind that has them", () => {
    for (const id of ["text-to-image", "speech-to-speech-elo", "agentperf"] as const) {
      const slices = demoSlices(`aa/${id}`);
      expect(slices.length, id).toBeGreaterThan(1);
      expect(
        slices.every((slice) => slice.rows.length > 0),
        id,
      ).toBe(true);
    }
    expect(demoSlices("aa/providers")).toEqual([]);
  });
});

describe("computed values", () => {
  const rows = async (id: string, key: string) => {
    const records = JSON.parse(await fixture("aa_computed.json"))[key];
    return parseDirectory(board(id), JSON.stringify(records)).rows;
  };

  test("AA-Briefcase averages tool invocations over the tasks and tool calls over turns", async () => {
    const [row] = await rows("aa-briefcase", "briefcase");
    expect(row?.metrics.toolExplore).toBeCloseTo(2024 / 91, 6);
    expect(row?.metrics.toolOther).toBeCloseTo(9048 / 91, 6);
    expect(row?.metrics.toolsPerTurn).toBeCloseTo(25094 / 11043, 9);
    expect(row?.metrics).toMatchObject({
      turnsP5: 52,
      turnsP95: 193.5,
      tokensXlsx: 1541770358,
      tokensOther: 40459654,
    });
  });

  test("AutomationBench-AA counts turns, violations and objectives for each task", async () => {
    const [row] = await rows("automationbench-aa", "automationbench");
    expect(row?.metrics).toMatchObject({
      turns: 4428 / 300,
      toolsPerTurn: 42443 / 4428,
      violationsFinance: 10 / 90,
      violationsMarketing: 0,
      totalTokens: 162093234 + 4574581,
    });
    // 9141 of the 9261 objectives, with 31 violations.
    expect(row?.metrics.objectivesPerViolation).toBeCloseTo(9141 / 31, 6);
  });

  test("the cost of each evaluation adds up to the cost of an Intelligence Index task", async () => {
    const [row] = await rows("artificial-analysis-intelligence-index", "index");
    const stack = board("artificial-analysis-intelligence-index").stacks?.find(
      (item) => item.key === "evaluations",
    );
    expect(row?.metrics.costOfAabriefcase).toBeCloseTo(3.34386353877, 9);
    expect(stack?.parts.reduce((sum, part) => sum + (row?.metrics[part.key] ?? 0), 0)).toBeCloseTo(
      row?.metrics.price ?? Number.NaN,
      9,
    );
  });

  test("refused requests split into the API, a fallback model and the model", async () => {
    const [row, other] = await rows("artificial-analysis-safety-index", "safety");
    const rate = 0.965871599284;
    expect(row?.metrics.apiRefusals).toBeCloseTo(rate * 0.516451472543, 9);
    expect(row?.metrics.fallbackRefusals).toBeCloseTo(rate * 0.290789740341, 9);
    expect(row?.metrics.modelRefusals).toBeCloseTo(rate * (1 - 0.516451472543 - 0.290789740341), 9);
    // Without blocks, the model refused everything. A forged turn and a prefill are one technique.
    expect(other?.metrics).toMatchObject({
      apiRefusals: 0,
      modelRefusals: 0.834205261233,
      changeForgedTurn: -0.0672098075729,
    });
    expect(row?.metrics.changeForgedTurn).toBeCloseTo(0.00833333333333, 9);
  });

  test("VIALS-AA averages tool calls over the recorded attempts", async () => {
    const [row] = await rows("vials-aa", "vials");
    expect(row?.metrics.toolCodeExec).toBeCloseTo(9554 / 483, 9);
    expect(row?.metrics.toolViewImage).toBeCloseTo(8499 / 483, 9);
  });
});

describe("board registry", () => {
  const boards = [...BOARDS, ...DIRECTORY.slice(1)];
  const metrics = (item: Board) => [...item.columns, ...(item.extra ?? [])];

  test("a board names each metric once", () => {
    for (const item of boards)
      for (const names of [
        metrics(item).map((column) => column.key),
        metrics(item).map((column) => column.detail ?? column.label),
        (item.stacks ?? []).map((stack) => stack.key),
        (item.ranges ?? []).map((range) => range.key),
      ])
        expect(
          names.filter((name, index) => names.indexOf(name) !== index),
          item.id,
        ).toEqual([]);
  });

  test("a key is better in the same direction on every board", () => {
    const first = new Map<string, { ascending: boolean | undefined; on: string }>();
    const clashes: string[] = [];
    for (const item of boards)
      for (const { key, ascending } of metrics(item)) {
        const seen = first.get(key) ?? { ascending, on: item.id };
        first.set(key, seen);
        if (seen.ascending !== ascending) clashes.push(`${key}: ${seen.on} and ${item.id}`);
      }
    expect(clashes).toEqual([]);
  });

  // The Pareto line of a chart takes the better end of an axis from the column.
  test("a metric without a better end has no direction", () => {
    const columns = boards.flatMap(metrics);
    const named = (key: string) => columns.filter((column) => column.key === key);
    for (const key of [
      "released",
      "parameters",
      "activeParameters",
      "samples",
      "turns",
      "turnsP5",
      "turnsP50",
      "turnsP95",
      "toolsPerTurn",
      "toolExplore",
      "toolCodeExec",
      "toolCalendar",
      "inputTokens",
      "tokensXlsx",
      "attemptRate",
      "responseChars",
    ]) {
      expect(named(key).length, key).toBeGreaterThan(0);
      expect(
        named(key).filter((column) => column.ascending !== undefined),
        key,
      ).toEqual([]);
    }
    expect([named("runCost")[0]?.ascending, named("elo")[0]?.ascending]).toEqual([true, false]);
    // A list still starts such a column at the highest value.
    const arena = board("text-to-image");
    expect(initialState({ ...arena, columns: named("samples") }).ascending).toBe(false);
  });

  test("axes, stacks and ranges name metrics of their board", () => {
    for (const item of boards)
      for (const key of [
        ...(item.axes ?? []),
        ...(item.stacks ?? []).flatMap((stack) => [
          ...(stack.total ? [stack.total] : []),
          ...stack.parts.map((part) => part.key),
        ]),
        ...(item.ranges ?? []).flatMap((range) => range.keys),
      ])
        expect(metricOf(item, key)?.key, `${item.id} ${key}`).toBe(key);
  });

  test("a feed has one source path for each metric of its board", () => {
    for (const item of boards)
      if (item.feed)
        expect(Object.keys(item.feed.metrics).sort(), item.id).toEqual(
          metrics(item)
            .map((column) => column.key)
            .sort(),
        );
  });
});

describe("languages and versions", () => {
  test("Global-MMLU-Lite has a score for each language", async () => {
    const body = await records("aa_evaluation.json", (list) => {
      for (const [index, record] of list.entries())
        record.scoreByLanguage = index
          ? null
          : Object.fromEntries(
              "en zh hi es fr ar bn pt id ja sw de ko it yo my"
                .split(" ")
                .map((code, i) => [code, 0.9 - i / 100]),
            );
    });
    const item = board("global-mmlu-lite");
    const { rows } = parseDirectory(item, body);
    expect(item.extra?.filter(({ key }) => key.startsWith("lang"))).toHaveLength(16);
    expect(rows[0]?.metrics).toMatchObject({ langEn: 0.9, langZh: 0.89, langMy: 0.75 });
    expect(rows[1]?.metrics.langEn).toBeNull();
    expect(metricOf(item, "langId")?.label).toBe("Score, Indonesian");
  });

  test("AA-Omniscience keeps the totals of its first version", async () => {
    const totals = { netScore: 21.5, accuracy: 0.61, hallucinationRate: 0.33 };
    const item = board("omniscience");
    const rows = demoRows("aa/omniscience");
    expect(rows[0]?.metrics).toHaveProperty("previousNet");
    expect(item.feed?.metrics).toMatchObject({
      previousNet: "previousVersionTotals.netScore",
      previousAccuracy: "previousVersionTotals.accuracy",
      previousHallucination: "previousVersionTotals.hallucinationRate",
    });
    expect(metricOf(item, "previousHallucination")?.ascending).toBe(true);
    expect(formatValue(totals.accuracy, metricOf(item, "previousAccuracy")?.format ?? "day")).toBe(
      "61.0%",
    );
  });
});

describe("marks of the site", () => {
  test("open weights say whether their license permits commercial use", async () => {
    const speech = await fixture("aa_speech.html");
    const flags = (open: boolean, commercial: boolean) =>
      `"openWeights":${open},"openWeightsCommercial":${commercial}`;
    const weights = (commercial: boolean) =>
      parseDirectory(
        board("text-to-speech"),
        edit(speech, flags(false, false), flags(true, commercial)),
      ).rows[0];
    expect(weights(true)?.traits?.weights).toEqual(["Open", "Open, commercial use"]);
    expect(weights(true)?.fields.Weights).toBe("Open, commercial use");
    expect(weights(false)?.traits?.weights).toEqual(["Open", "Open, no commercial use"]);
    expect((await parse("text-to-speech", "aa_speech.html")).rows[0]?.traits?.weights).toEqual([
      "Closed",
    ]);
    const hosts = edit(
      await fixture("aa_hosts.html"),
      '"isOpenWeights":false,"commercialAllowed":false',
      '"isOpenWeights":true,"commercialAllowed":true',
    );
    const open = parseDirectory(board("tts-providers"), hosts).rows.find((row) =>
      row.name.startsWith("AssemblyAI"),
    );
    expect(open?.traits?.weights).toEqual(["Open", "Open, commercial use"]);
  });

  test("arena models that are new or derived can be filtered", async () => {
    const { rows, slices = [] } = await parse("text-to-image", "aa_arena.html");
    const recent = rows.filter((row) => row.traits?.status?.includes("Recently added"));
    expect(recent).toHaveLength(1);
    expect(recent[0]?.fields).toMatchObject({ Added: "2026-12-09", Rating: "Provisional" });
    const derived = rows.filter((row) => row.traits?.status?.includes("Derived"));
    expect(derived.map((row) => row.fields["Based on"])).toEqual(["FLUX.2 [dev]"]);
    const listed = slices.flatMap((slice) => slice.rows);
    expect(listed.some((row) => row.traits?.status?.includes("Not derived"))).toBe(true);
  });
});

describe("harness comparison", () => {
  test("each compared model is a category with the tool calls of its harnesses", async () => {
    const { rows, slices } = await parse("coding-agents", "aa_agents.html");
    expect(slices?.map(({ label, rows }) => [label, rows.length])).toEqual([
      ["GPT-6 Luna (Max)", 3],
      ["GLM-5.3-Flash (Max)", 3],
    ]);
    expect(rows.every((row) => row.metrics.toolCalls === null)).toBe(true);
    for (const row of slices?.flatMap((slice) => slice.rows) ?? []) {
      const value = (key: string) => Number(row.metrics[key]);
      const total = value("toolCalls");
      const kinds = ["Shell", "Search", "Read", "Write", "ViewImage", "Other"];
      expect(kinds.reduce((sum, kind) => sum + value(`tool${kind}`), 0)).toBeCloseTo(total, 6);
      expect(value("mainCalls") + value("subagentCalls")).toBeCloseTo(total, 6);
    }
    const grok = slices?.[0]?.rows.find((row) => row.name.startsWith("Grok Build"));
    expect(grok?.metrics.subagentCalls).toBeCloseTo(31.504, 3);
    expect(grok?.fields["Tool calls"]).toBe("At least: some subagent calls were not recorded");
    const codex = slices?.[0]?.rows.find((row) => row.name.startsWith("Codex"));
    expect(codex?.fields).not.toHaveProperty("Tool calls");
  });
});

describe("history", () => {
  test("the pages of speech boards hold the days of their hosts", async () => {
    const { history } = await parse("speech-to-text", "aa_transcription.html");
    const days = Object.values(history?.series ?? {});
    expect(days.length).toBeGreaterThan(0);
    for (const samples of days)
      expect(samples.map(({ time }) => time)).toEqual(
        samples.map(({ time }) => time).toSorted((a, b) => a - b),
      );
    const audio = (await parse("tts-providers", "aa_hosts.html")).history?.series["576082d7"];
    // The source gives milliseconds.
    expect(audio?.at(-1)?.value).toBeLessThan(5);
    expect(audio).toHaveLength(14);
    // Other boards of the same kind load theirs later.
    expect(await parse("image-providers", "aa_hosts.html")).not.toHaveProperty("history");
  });

  test("a page without its series is an error", async () => {
    const body = await fixture("aa_transcription.html");
    expect(() =>
      parseDirectory(board("speech-to-text"), edit(body, "performanceOverTime", "other")),
    ).toThrow("no performanceOverTime data found");
  });

  test("the speed interface gives models, hosts and its limit of days", async () => {
    const { series, note } = parseSpeedHistory(await fixture("aa_speed.json"));
    expect(series["qwen3-5-omni-plus"]).toHaveLength(8);
    expect(series["qwen3-5-omni-plus"]?.[0]).toEqual({
      time: Date.UTC(2026, 11, 16),
      value: 94.4723379838158,
    });
    expect(series.cc16ca04).toHaveLength(2);
    expect(note).toBe("last 7 days, the site's limit without an account");
    expect(() => parseSpeedHistory("{}")).toThrow();
    expect(() => parseSpeedHistory("<html>")).toThrow("expected JSON, got an HTML page");
  });

  test("a provider page gives the generation times of every host", async () => {
    const { series } = parseSnapshots(await fixture("aa_snapshots.html"));
    expect(Object.keys(series)).toEqual(["7a511c05", "8aa5dc27", "7c355c5d"]);
    expect(series["7c355c5d"]).toHaveLength(30);
    expect(() => parseSnapshots(page('1:{"snapshots":{}}\n'))).toThrow("no history");
  });
});
