import type { Board, Feed, History, MetricPath, Row, Sample } from "../model.ts";
import type { LoadResult } from "./client.ts";
import { afterKey, extractStream, objectsWith, referenceResolver, streamRows } from "./rsc.ts";
import {
  arr,
  bool,
  choice,
  color,
  money,
  num,
  obj,
  splitMode,
  str,
  text,
  traits,
} from "./sources.ts";

type Data = Record<string, unknown>;
type Decode = (value: unknown) => unknown;
/** The value at a dotted path of one record, as `at` gives it. */
type Get = (path: string) => unknown;

/** What a record says about its row, beside the metric values. */
interface Facts {
  id: unknown;
  /** Source name, with the host and the reasoning mode when there are any. */
  name: string;
  /** Brackets in the name hold no reasoning mode. */
  literalName?: boolean;
  provider: unknown;
  color: unknown;
  effort?: unknown;
  effortLevel?: unknown;
  reasoning?: unknown;
  deprecated?: unknown;
  /** Path of the row's own page on the site. */
  path?: unknown;
  fields: Record<string, string>;
  traits?: Row["traits"];
  /** Values that metric paths read in place of the record's own. */
  derived?: Data;
}
interface Kind {
  /** Key of the record array in the page's data stream. */
  array?: string;
  /** Records that no single array of the page holds. */
  collect?: (stream: string, decode: Decode) => Data[];
  /** Adds to each record, as `as`, the record of another array whose `key` holds its ID. */
  join?: { array: string; key: string; as: string };
  /** Adds to each record what a list of its own on the page says about it. */
  enrich?: (stream: string) => (record: Data) => Data;
  /** null drops the record. */
  read: (get: Get) => Facts | null;
}

const required = (value: unknown, what: string): string => {
  const found = str(value).trim();
  if (!found) throw new Error(`a record has no ${what}`);
  return found;
};
/** A detail field, for a fact whose key the record has. */
const field = (label: string, value: unknown, format: (value: unknown) => string = text) =>
  value === undefined ? undefined : { [label]: format(value) };
const weights = (value: unknown) => {
  const open = bool(value);
  return open === null ? "-" : open ? "Open" : "Closed";
};
const price = (value: unknown) => money(num(value));
const REGIONS = new Intl.DisplayNames(["en"], { type: "region" });
/** The English name of a two-letter country code. */
const country = (value: unknown) => {
  const code = str(value);
  return /^[a-z]{2}$/i.test(code) ? (REGIONS.of(code.toUpperCase()) ?? code) : code || "-";
};
const day = (value: unknown) => str(value).slice(0, 10) || "-";
/** A number in another unit. An absent or null value stays as it is. */
const scaled = (value: unknown, factor: number) => {
  const number = num(value);
  return number === null ? value : number * factor;
};
/** A release day as the time at its start. */
const epoch = (value: unknown) => (value == null ? value : Date.parse(str(value)));
/** Values under new keys. An absent source leaves its key out, so that a rename stays an error. */
const derive = (values: Data): Data =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
/** A value from two numbers, absent when one of them is absent. */
const combine = (a: unknown, b: unknown, join: (a: number, b: number) => number) => {
  if (a === undefined || b === undefined) return undefined;
  const [x, y] = [num(a), num(b)];
  const value = x === null || y === null ? null : join(x, y);
  return value !== null && Number.isFinite(value) ? value : null;
};
const divide = (a: unknown, b: unknown) => combine(a, b, (x, y) => x / y);
const times = (a: unknown, b: unknown) => combine(a, b, (x, y) => x * y);
/**
 * A new value for each member of a group. A missing or null group stays as it is, and a group
 * without any value is absent.
 */
const members = (group: unknown, value: (member: unknown) => unknown) => {
  if (group === undefined || group === null) return group;
  const found = Object.entries(obj(group))
    .map(([key, item]) => [key, value(item)])
    .filter(([, result]) => result !== undefined);
  return found.length ? Object.fromEntries(found) : undefined;
};
/** The share of attempts with this outcome over the benchmarks of an agent, by their weights. */
const refusedShare = (get: (path: string) => unknown, outcome: string) => {
  let sum = 0;
  let weights = 0;
  for (const i of arr(get("evals")).keys()) {
    const count = get(`evals.${i}.safety.${outcome}`);
    const share = divide(count, get(`evals.${i}.safety.attemptCount`));
    const part = times(share, get(`evals.${i}.weight`));
    if (typeof part !== "number") return part;
    sum += part;
    weights += num(get(`evals.${i}.weight`)) ?? 0;
  }
  return weights ? sum / weights : null;
};
/** Who refused a request: the API, a fallback model or the model itself. */
const refusedBy = (rate: unknown, sources: unknown) => {
  if (rate === undefined || sources === undefined) return undefined;
  const { safetyBlockShare: api, fallbackShare: fallback } = obj(sources);
  return {
    api: times(rate, api ?? null),
    fallback: times(rate, fallback ?? null),
    model: times(
      rate,
      combine(api ?? null, fallback ?? null, (x, y) => Math.max(0, 1 - x - y)),
    ),
  };
};
/** Values that the evaluation pages compute from the fields of a record. */
function computed(get: Get): Data {
  const domains = get("byDomain");
  const changes = get("safetyAdversarialRefusalChanges") ?? get("refusalChanges");
  const { forgedTurn, prefill } = obj(changes);
  const evaluations = get("costPerTask.evaluations");
  // AA-Briefcase gives its turns in total and for each task, so their quotient counts the tasks.
  const tasks = divide(get("totalTurns"), get("averageTurnsPerTask"));
  const attempts = get("telemetry.observedAttempts");
  const each = (group: unknown, count: unknown) =>
    count === undefined ? undefined : members(group, (item) => divide(item, count));
  return derive({
    toolsPerTask:
      each(get("toolCallsByBucket"), tasks) ??
      each(get("telemetry.tools.byType"), attempts) ??
      each(get("telemetry.tools.byApp"), attempts),
    toolsPerTurn:
      divide(get("totalToolCalls"), get("totalTurns")) ??
      divide(get("toolCallCount"), get("llmTurnCount")),
    turnsPerTask: divide(get("llmTurnCount"), get("observedTaskCount")),
    violationsByDomain: members(domains, (item) =>
      divide(obj(item).violations, obj(item).observedTaskCount),
    ),
    objectivesPerViolation: divide(
      times(get("completion"), get("objectives")),
      get("violationsTotal"),
    ),
    totalTokens: combine(
      get("tokenCounts.inputTokens"),
      get("tokenCounts.outputTokens"),
      (x, y) => x + y,
    ),
    costByEvaluation:
      evaluations === undefined || evaluations === null
        ? evaluations
        : Object.fromEntries(
            arr(evaluations).map((item) => [
              required(obj(item).slug, "evaluation"),
              obj(item).weightedCostPerTask,
            ]),
          ),
    refusedBy:
      refusedBy(get("safetyIndexRefusalRate"), get("safetyIndexRefusalSources")) ??
      refusedBy(get("refusalRate"), get("refusalSources")),
    forgedTurnChange: forgedTurn ?? prefill,
  });
}
const maker = (get: Get) => ({ provider: get("creator.name"), color: get("creator.color") });
const openness = (value: unknown) => choice(value, "Open", "Closed");
/** Open weights, and whether their license permits commercial use when the source says it. */
const licensed = (open: unknown, commercial: unknown): string[] => {
  const name = openness(open);
  const use = choice(commercial, "Open, commercial use", "Open, no commercial use");
  return name === "Open" && use ? [name, use] : name ? [name] : [];
};
const reasons = (value: unknown) => choice(value, "Reasoning", "Non-reasoning");
const lifecycle = (deprecated: unknown) => choice(deprecated, "Deprecated", "Current");
/** The Speech to Speech index is the mean of four component scores. */
function indexPoints(get: Get, root: string) {
  const index = num(get(`${root}stsQualityIndexV2Score`));
  const points: Record<string, number> = {};
  let sum = 0;
  let known = 0;
  for (const name of ["bigBenchAudio", "tau3Voice", "arenaScore", "taskSuccessRate"]) {
    const score = num(get(`${root}stsQualityIndexV2Components.${name}.score`));
    if (score === null) continue;
    points[name] = score / 4;
    sum += score / 4;
    known++;
  }
  if (index !== null && known === 4 && Math.abs(sum - index) > 0.05)
    throw new Error("the index components do not give the index");
  return points;
}
/** A size class of the source, such as "large". */
const sized = (value: unknown) => {
  const size = str(value);
  return size && size.charAt(0).toUpperCase() + size.slice(1);
};
/** Inputs of a language model. It takes text, and the source flags the others. */
const inputs = (get: Get) => {
  const flags = {
    Image: get("inputModalityImage"),
    Speech: get("inputModalitySpeech"),
    Video: get("inputModalityVideo"),
  };
  if (Object.values(flags).every((flag) => flag === undefined)) return undefined;
  return ["Text", ...Object.entries(flags).flatMap(([name, flag]) => (bool(flag) ? [name] : []))];
};
/** A model at a host: its maker, its host and whether its weights are open. */
const hosted = (get: Get, weights: string, commercial?: string) =>
  traits({
    creator: str(get("model.creator.name")),
    host: str(get("host.name")),
    weights: licensed(get(weights), commercial && get(commercial)),
  });
const hostedBy = (get: Get) => ({ provider: get("host.name"), color: get("host.color") });
const squash = (value: string) => value.toLowerCase().replaceAll(" ", "");
/** Name of a model at a host: the source name, with the host added when it does not have it. */
const atHost = (get: Get) => {
  const name = required(get("name"), "name");
  const host = required(get("host.name"), "host");
  // A name can end with a shorter form of the host: "Simba 3.0, Speechify" at SpeechifyAI.
  const end = name.includes(", ") ? name.slice(name.lastIndexOf(", ") + 2) : "";
  const named = squash(name).includes(squash(host)) || (end && squash(host).includes(squash(end)));
  return named ? name : `${name}, ${host}`;
};

/** Evaluations, personality, capability and progress: one model and effort in each record. */
const modelRecord: Kind["read"] = (get) => {
  const slug = str(get("slug"));
  return {
    id: get("id"),
    name: required(get("name"), "name"),
    ...maker(get),
    effort: get("effort.slug"),
    effortLevel: get("effort.level"),
    reasoning: get("isReasoning"),
    deprecated: get("deprecated"),
    path: slug && `/models/${encodeURIComponent(slug)}`,
    fields: {
      ...field("Released", get("releaseDate")),
      ...field("Weights", get("isOpenWeights"), weights),
      ...field("Country", get("creator.country"), country),
    },
    traits: traits({
      creator: str(get("creator.name")),
      weights: openness(get("isOpenWeights")),
      reasoning: reasons(get("isReasoning")),
      size: sized(get("sizeClass")),
      input: inputs(get),
      status: lifecycle(get("deprecated")),
    }),
    derived: { ...computed(get), ...derive({ released: epoch(get("releaseDate")) }) },
  };
};

const transcriptionHost: Kind["read"] = (get) => ({
  id: get("id"),
  name: atHost(get),
  ...hostedBy(get),
  path: get("hostsUrl"),
  traits: hosted(get, "model.openWeights"),
  fields: {
    ...field("Maker", get("model.creator.name")),
    ...field("Released", get("model.releaseDate")),
    ...field("Weights", get("model.openWeights"), weights),
  },
});

/** Names of the kinds of decision contestants. */
/** The datacenter page keeps its benchmarks and its prices in one object. */
function datacenter(stream: string, decode: Decode) {
  const holder = objectsWith(stream, "agentperf")
    .map(obj)
    .find((item) => "gpuRentalPrices" in item);
  const part = (key: string) => {
    const value = decode(holder?.[key]);
    if (value === undefined) throw new Error(`no ${key} data found`);
    return value;
  };
  const list = (key: string) => arr(part(key)).map((item) => obj(decode(item)));
  return {
    agentperf: obj(part("agentperf")),
    models: list("models"),
    retirement: obj(part("retirementBySlug")),
    rentals: list("chipRentalPrices"),
    market: list("gpuRentalPrices"),
  };
}

/** The frontiers that the page draws, one for each system of a model. */
const FRONTIERS = ["throughput-per-mw:p25", "throughput-per-accelerator:p25"];

/** The points on the frontiers, model by model: current models first, as the tabs of the page. */
function benchmarkPoints(stream: string, decode: Decode): Data[] {
  const { agentperf, models, retirement } = datacenter(stream, decode);
  const points = arr(decode(agentperf.points));
  const configs = obj(decode(agentperf.configs));
  const systems = obj(decode(agentperf.systems));
  const byModel = obj(decode(agentperf.models));
  const listed = Object.keys(byModel).map((slug) => {
    const found = models.findIndex((model) => model.slug === slug);
    const model = models[found];
    return {
      slug,
      order: found,
      name: required(model?.shortName, "model name"),
      creator: str(obj(decode(model?.creator)).name),
      archived: bool(obj(decode(retirement[slug])).archived) ?? false,
    };
  });
  listed.sort((a, b) => Number(a.archived) - Number(b.archived) || a.order - b.order);
  return listed.flatMap((model) => {
    const indexes = arr(decode(byModel[model.slug])).flatMap((entry) => {
      const views = obj(decode(obj(decode(entry)).views));
      return FRONTIERS.flatMap((view) => {
        if (views[view] === undefined) throw new Error(`a system has no frontier for ${view}`);
        return arr(decode(obj(decode(views[view])).frontier));
      });
    });
    return [...new Set(indexes)].map((index) => {
      const point = obj(decode(points[num(index) ?? -1]));
      const config = obj(decode(configs[required(point.configId, "configuration")]));
      return {
        ...point,
        spec: decode(config.spec),
        acceleratorsUsed: config.acceleratorsUsed,
        system: decode(systems[required(point.systemId, "system")]),
        model,
        archived: model.archived,
        hidden: model.archived,
      };
    });
  });
}

/** Every rental price, with its chip and the market rates of the chip. */
function rentalPrices(stream: string, decode: Decode): Data[] {
  const { agentperf, rentals, market } = datacenter(stream, decode);
  // The benchmarked systems are the only place that names a chip.
  const chips = new Map(
    Object.values(obj(decode(agentperf.systems)))
      .map((system) => obj(decode(system)))
      .map((system) => [system.chipId, system]),
  );
  return rentals.map((price) => {
    const chip = required(obj(decode(price.chip)).id, "chip ID");
    const rates = market.filter((rate) => rate.chipId === chip);
    return {
      ...price,
      system: chips.get(chip) ?? null,
      market: derive(
        Object.fromEntries(rates.map((rate) => [required(rate.tier, "tier"), rate.usdPerGpuHour])),
      ),
      marketDate: rates[0]?.asOf,
    };
  });
}

const TYPES: Record<string, string> = { llm: "LLM", decisionModel: "Decision model" };

const KINDS: Record<Feed["kind"], Kind> = {
  releases: {
    array: "releases",
    enrich: (stream) => {
      const hosts = arr(JSON.parse(afterKey(stream, "hostOptions", "["))).map(obj);
      const names = new Map(hosts.map((host) => [host.slug, host.name]));
      return (record) => ({
        ...record,
        hosts: arr(record.hostSlugs).map((slug) => required(names.get(slug), "host name")),
      });
    },
    read: (get) => {
      const strengths = arr(get("strengths")).map(obj);
      const inputs = {
        acceptsImages: "Image",
        acceptsAudio: "Speech",
        acceptsVideo: "Video",
      };
      return {
        id: get("slug"),
        name: required(get("name"), "name"),
        literalName: true,
        provider: get("creator.name"),
        color: undefined,
        deprecated: get("isDeprecated"),
        path: `/models/${required(get("slug"), "slug")}`,
        derived: derive({ released: epoch(get("releaseDate")) }),
        traits: traits({
          creator: str(get("creator.name")),
          host: arr(get("hosts")).map(str),
          weights: openness(get("isOpenWeights")),
          input: ["Text", ...listed(get, inputs)],
          status: lifecycle(get("isDeprecated")),
        }),
        fields: {
          ...field("Effort levels", get("modelCount"), (count) => String(num(count))),
          ...field(
            "Strengths",
            strengths.map((s) => `${str(s.label)} #${num(s.rank)}`).join(", ") || "-",
          ),
        },
      };
    },
  },
  chatbots: {
    array: "chatbots",
    read: (get) => {
      const note = get("priceMonthlyNotes");
      const training = bool(get("trainingDataSharingDefaultOn"));
      const offers = Object.entries(OFFERS).map(([label, flags]) => [
        label,
        listed(get, flags).join(", ") || "-",
      ]);
      const mcp = bool(get("supportsMcp"));
      return {
        id: get("id"),
        name: required(get("name"), "name"),
        literalName: true,
        provider: get("creatorName"),
        color: get("color"),
        path: `/agents/chatbots/${required(get("slug"), "slug")}`,
        traits: traits({
          creator: str(get("creatorName")),
          input: [
            "Text",
            ...listed(get, {
              supportsImageInput: "Image",
              supportsVoiceInput: "Speech",
              supportsVideoInput: "Video",
            }),
          ],
        }),
        fields: {
          ...field("Tier", get("tier"), (tier) => sized(tier)),
          ...field("Model", get("modelName")),
          ...Object.fromEntries(offers),
          MCP: mcp === null ? "-" : mcp ? "Yes" : "No",
          "Training on your data":
            training === null ? "-" : training ? "On by default" : "Off by default",
          ...field("Note", note || undefined),
        },
      };
    },
  },
  evaluation: { read: modelRecord },
  personality: { read: modelRecord },
  capability: { array: "initialModels", read: modelRecord },
  progress: { array: "initialModels", read: modelRecord },
  arena: {
    read: (get) => {
      if (get("isCurrent") === false) return null;
      const link = get("openWeightsUrl");
      // Text to speech states it. Image and video link the weights of an open model.
      const open = get("openWeights") ?? (link === undefined ? undefined : link !== null);
      const allowed = licensed(open, get("openWeightsCommercial"));
      const recent = bool(get("isRecent"));
      return {
        id: get("id"),
        name: required(get("name"), "name"),
        ...maker(get),
        traits: traits({
          creator: str(get("creator.name")),
          weights: allowed,
          status: [
            choice(get("isDerived"), "Derived", "Not derived") ?? "",
            recent ? "Recently added" : "",
          ],
        }),
        derived: derive({ released: epoch(get("releaseDate")) }),
        fields: {
          ...field("Released", get("releaseDate")),
          ...field("Added", get("introducedAt"), day),
          ...field("Rating", recent ? "Provisional" : undefined),
          ...field("Based on", get("isDerived") === true ? get("baseModel.name") : undefined),
          ...field("Weights", open, (value) => allowed[1] ?? weights(value)),
        },
      };
    },
  },
  providers: {
    array: "initialRows",
    read: (get) => {
      const slug = str(get("model.release.slug"));
      return {
        id: get("id"),
        name: `${required(get("label"), "name")}, ${required(get("host.name"), "host")}`,
        ...hostedBy(get),
        deprecated: get("model.deprecated"),
        traits: traits({
          creator: str(get("model.creator.name")),
          host: str(get("host.name")),
          weights: openness(get("model.isOpenWeights")),
          reasoning: reasons(get("model.reasoningModel")),
          size: sized(get("model.sizeClass")),
          status: lifecycle(get("model.deprecated")),
        }),
        path: slug && `/models/${encodeURIComponent(slug)}`,
        fields: {
          ...field("Weights", get("model.isOpenWeights"), weights),
          ...field("Cache hit /M", get("pricing.cacheHitPrice"), price),
          ...field("Cache write /M", get("pricing.cacheWritePrice"), price),
        },
      };
    },
  },
  agents: {
    array: "benchmarkRows",
    read: (get) => {
      // The site counts its models without the routers, which combine several of them.
      if (bool(get("isRouter"))) return null;
      const benchmarks: Data = {};
      const benchmarkTokens: Data = {};
      const rewardHacking: Data = {};
      for (const i of arr(get("evals")).keys()) {
        // A dataset name can carry its version, as "terminal-bench-v4" does.
        const name = required(get(`evals.${i}.datasetIndexName`), "benchmark name");
        const benchmark = name.replace(/-v\d+(\.\d+)*$/, "");
        benchmarks[benchmark] = get(`evals.${i}.mean.reward`);
        rewardHacking[benchmark] = get(`evals.${i}.rewardHacking.rate`);
        const input = get(`evals.${i}.mean.inputTokens`);
        const output = get(`evals.${i}.mean.outputTokens`);
        benchmarkTokens[benchmark] = combine(input, output, (a, b) => a + b);
      }
      const calls = obj(get("toolCalls"));
      return {
        id: get("id"),
        name: required(get("displayLabel"), "name"),
        provider: get("modelCreators.0.name"),
        color: get("modelCreators.0.color"),
        effort: get("model.effort.slug"),
        effortLevel: get("model.effort.level"),
        reasoning: get("model.isReasoning"),
        traits: traits({
          creator: str(get("modelCreators.0.name")),
          reasoning: reasons(get("model.isReasoning")),
        }),
        fields: {
          ...field("Agent maker", get("agentCreator.name")),
          ...(bool(get("isUnavailable")) ? { API: "No public API" } : undefined),
          ...(bool(calls.isMinimum)
            ? { "Tool calls": "At least: some subagent calls were not recorded" }
            : undefined),
        },
        derived: {
          indexScore: scaled(get("indexScore"), 100),
          benchmarks,
          benchmarkTokens,
          rewardHacking,
          // Every count of the source has the calls of the subagents in it.
          ...derive({
            toolCalls: calls.calls,
            callsBy: calls.calls && {
              main: combine(calls.calls, calls.subagentCalls, (all, sub) => all - sub),
              subagents: calls.subagentCalls,
            },
            toolsPerTask: members(calls.byType, (item) => obj(item).calls),
          }),
          uncachedTokens: combine(
            get("mean.inputTokens"),
            get("mean.cacheTokens"),
            (input, cached) => input - cached,
          ),
          refusedShare: {
            blocked: refusedShare(get, "hardStopAttemptCount"),
            fallback: refusedShare(get, "fallbackAttemptCount"),
          },
        },
      };
    },
  },
  search: {
    collect: (stream, decode) => {
      const found = arr(JSON.parse(afterKey(stream, "searchProviders", "["))).map(decode);
      if (!found.length) throw new Error("no search provider rows in the source");
      // The site draws the answer model without a search API as the reference of the others.
      return [...found, JSON.parse(afterKey(stream, "modelBaseline", "{"))].map(obj);
    },
    read: (get) => {
      const provider = required(get("providerName"), "name");
      const variant = str(get("providerVariant"));
      return {
        id: get("id"),
        name: variant ? `${provider} (${variant})` : provider,
        literalName: true,
        provider,
        color: get("color"),
        traits: traits({ creator: provider }),
        fields: {
          ...field("Answer model", get("answerModelName")),
          ...field("Measured", get("latestMeasuredAt"), day),
        },
        derived: {
          aaSearchQualityIndex: scaled(get("aaSearchQualityIndex"), 100),
          ...derive({
            qualityIndexLiftVsModelOnly: scaled(get("qualityIndexLiftVsModelOnly"), 100),
            totalCostPer1000TasksUsd: combine(
              get("searchApiCostPer1000TasksUsd"),
              get("candidateModelCostPer1000TasksUsd"),
              (search, model) => search + model,
            ),
          }),
        },
      };
    },
  },
  decision: {
    array: "contestants",
    read: (get) => ({
      id: get("contestantSlug"),
      name: required(get("name"), "name"),
      provider: get("creatorName"),
      color: get("creatorColor"),
      // Every license but "proprietary" has open weights, some with limits on their use.
      traits: traits({
        creator: str(get("creatorName")),
        host: str(get("hostName")),
        weights:
          str(get("openSourceCategorization")) &&
          openness(get("openSourceCategorization") !== "proprietary"),
      }),
      fields: {
        ...field("Host", get("hostName")),
        ...field("Type", get("kind"), (kind) => TYPES[str(kind)] ?? text(kind)),
        ...field("License", get("openSourceCategorization")),
      },
      derived: {
        timePerTaskSeconds: scaled(get("timePerTaskMs"), 1 / 1000),
        costPer1kTasksUsd: scaled(get("costPerTaskUsd"), 1000),
      },
    }),
  },
  hosts: {
    array: "hostModels",
    read: (get) => {
      const latency = get("latencyPerformance");
      return {
        id: get("id"),
        name: atHost(get),
        ...hostedBy(get),
        path: get("model.url"),
        traits: hosted(get, "model.isOpenWeights", "model.commercialAllowed"),
        fields: {
          ...field("Maker", get("model.creator.name")),
          ...field("Released", get("model.releaseDate")),
          ...field("Weights", get("model.isOpenWeights"), weights),
        },
        derived: latency
          ? {
              latencyPerformance: {
                ...obj(latency),
                medianTimeToFirstAudioSeconds: scaled(
                  get("latencyPerformance.medianTimeToFirstAudioMs"),
                  1 / 1000,
                ),
                ...Object.fromEntries(
                  [10, 25, 75, 90].map((at) => [
                    `p${at}Seconds`,
                    scaled(get(`latencyPerformance.p${at}TimeToFirstAudioMs`), 1 / 1000),
                  ]),
                ),
              },
            }
          : undefined,
      };
    },
  },
  transcription: { array: "hostModels", read: transcriptionHost },
  streaming: { array: "hostModels", read: transcriptionHost },
  conversation: {
    array: "arenaResults",
    read: (get) => {
      const passed = num(get("taskCompletionSuccessCount"));
      const failed = num(get("taskCompletionFailureCount"));
      return {
        id: get("id"),
        name: required(get("name"), "name"),
        provider: get("creatorName"),
        color: get("color"),
        traits: traits({ creator: str(get("creatorName")) }),
        derived: { points: indexPoints(get, "") },
        fields: {
          "Tasks passed":
            passed === null || failed === null ? "-" : `${passed} of ${passed + failed}`,
        },
      };
    },
  },
  voice: {
    array: "hostModels",
    join: { array: "arenaResults", key: "stsHostModelId", as: "arena" },
    read: (get) => ({
      id: get("id"),
      name: required(get("shortName"), "name"),
      ...hostedBy(get),
      traits: traits({
        creator: str(get("arena.creatorName")),
        host: str(get("host.name")),
        weights: openness(get("model.openSource")),
      }),
      derived: { points: indexPoints(get, "arena.") },
      fields: { ...field("Weights", get("model.openSource"), weights) },
    }),
  },
  agentperf: {
    collect: benchmarkPoints,
    read: (get) => {
      const chip = required(get("system.chipShortName"), "chip");
      const model = required(get("model.name"), "model name");
      const concurrency = num(get("concurrency"));
      const run = required(get("runDate"), "run date");
      const engine = [get("spec.inferenceEngine"), get("spec.inferenceFrameworkVersion")];
      return {
        id: `${required(get("configId"), "configuration")}:${concurrency}:${run}`,
        name: `${chip} ×${concurrency} · ${model}`,
        literalName: true,
        provider: get("system.chipCreatorName"),
        color: get("system.chipCreatorColor"),
        deprecated: get("hidden"),
        derived: derive({
          perMw: times(divide(get("serverThroughput"), get("powerAvgTotalW")), 1e6),
          perAccelerator: divide(get("serverThroughput"), get("acceleratorsUsed")),
        }),
        traits: traits({
          creator: str(get("model.creator")),
          status: lifecycle(get("archived")),
        }),
        fields: {
          Model: model,
          ...field("System", get("system.numberOfChips"), (n) => `${chip}, ${num(n)} chips`),
          Engine: engine.map(str).filter(Boolean).join(" ") || "-",
          ...field("Precision", get("spec.precision")),
          "Run date": day(run),
        },
      };
    },
  },
  rentals: {
    collect: rentalPrices,
    read: (get) => {
      if (get("system") === null) return null;
      const provider = required(get("provider.name"), "provider");
      const chip = required(get("system.chipShortName"), "chip");
      return {
        id: get("id"),
        name: `${chip} · ${provider}`,
        literalName: true,
        provider: get("system.chipCreatorName"),
        color: get("system.chipCreatorColor"),
        traits: traits({ creator: str(get("system.chipCreatorName")), host: provider }),
        fields: { ...field("Market rates of", get("marketDate"), day) },
      };
    },
  },
};

/** Names of the flags that are on, such as the tools of a chatbot plan. */
const listed = (get: Get, flags: Record<string, string>) => {
  const values = Object.entries(flags).map(([key, name]) => [bool(get(key)), name] as const);
  return values.flatMap(([on, name]) => (on ? [name] : []));
};
/** What a chatbot plan offers, by the column of the site. */
const OFFERS: Record<string, Record<string, string>> = {
  Inputs: {
    supportsImageInput: "Image",
    supportsPdfInput: "PDF",
    supportsExcelInput: "Excel",
    supportsVideoInput: "Video",
    supportsVoiceInput: "Voice",
  },
  Media: {
    supportsImageGeneration: "Image",
    supportsVideoGeneration: "Video",
    supportsVoiceConversation: "Voice",
  },
  Tools: {
    supportsWebSearch: "Web search",
    supportsCodeInterpreter: "Code",
    supportsDeepResearch: "Deep research",
  },
  Memory: { supportsMemory: "Memory", supportsChatHistory: "Chat history" },
  Apps: {
    hasIosApp: "iOS",
    hasAndroidApp: "Android",
    hasMacApp: "macOS",
    hasWindowsApp: "Windows",
  },
};

/**
 * The value at a dotted path. undefined: a key is missing. null: the source gives no value.
 * `reached` tells that the record has the last key, which a null object on the way hides.
 */
function at(record: unknown, path: string, decode: Decode): { value: unknown; reached: boolean } {
  let value = record;
  for (const key of path.split(".")) {
    if (value === null) return { value, reached: false };
    if (typeof value !== "object") throw new Error(`expected data object at ${path}`);
    const child = (value as Data)[key];
    if (child === undefined) return { value: child, reached: false };
    value = decode(child) ?? null;
  }
  return { value, reached: true };
}

/** The first array of arena rows in a value, at any depth. */
function arenaTable(value: unknown): unknown[] | undefined {
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) {
    const head: unknown = value[0];
    if (typeof head === "object" && head !== null && "formattedEloInterval" in head) return value;
  }
  for (const child of Object.values(value)) {
    const table = arenaTable(child);
    if (table) return table;
  }
}

/**
 * Records of the overall arena table, which comes first in the stream. Pages name it
 * differently and can hold it in a map, so the shape of its rows finds it.
 */
function arenaRecords(stream: string): unknown[] {
  for (const { literal, body } of streamRows(stream).values()) {
    if (literal || !body.includes('"formattedEloInterval"')) continue;
    const table = arenaTable(JSON.parse(body));
    if (table) return table.map((row) => obj(row).values);
  }
  throw new Error("no arena data found");
}

/** A category of a board, with the records of its own table. */
interface Category {
  key: string;
  label: string;
  records: unknown[];
}

type StreamRows = ReturnType<typeof streamRows>;
const isMapReference = (value: unknown) => typeof value === "string" && value.startsWith("$Q");

/** The `[key, value]` pairs of a React Map, which a "$Q" reference names. */
function mapPairs(rows: StreamRows, value: unknown): [string | null, unknown][] {
  const row = isMapReference(value) ? rows.get(String(value).slice(2)) : undefined;
  if (!row) throw new Error(`no row for the category map ${value}`);
  return arr(JSON.parse(row.body)).map((pair) => {
    const [key, table] = arr(pair);
    return [key === null ? null : str(key), table];
  });
}

/** The table of all categories, which a map holds at the key `null`. */
function unsorted(pairs: [string | null, unknown][]): unknown {
  const found = pairs.find(([key]) => key === null);
  if (!found) throw new Error("a category map has no table of all categories");
  return found[1];
}

/** Slugs and labels of categories, in the order of the site. */
function named(list: unknown, decode: Decode): [string, string][] {
  if (!Array.isArray(list)) throw new Error("no labels for the arena categories");
  return list.map((item) => {
    const tag = obj(decode(item));
    return [required(tag.slug, "slug"), required(decode(tag.displayName ?? tag.label), "label")];
  });
}

/** The tables of a category map, in the order of the labels. */
function ordered(pairs: [string | null, unknown][], names: [string, string][]) {
  const unnamed = pairs.find(([key]) => key !== null && !names.some(([slug]) => slug === key));
  if (unnamed) throw new Error(`no label for the category "${unnamed[0]}"`);
  const tables = new Map(pairs);
  return names.flatMap(([key, label]) =>
    tables.has(key) ? [{ key, label, table: tables.get(key) }] : [],
  );
}

/** Categories of image, video and speech arenas. A page with one plain table has none. */
function arenaCategories(stream: string, decode: Decode): Category[] {
  const rows = streamRows(stream);
  const read = ({ key, label, table }: { key: string; label: string; table: unknown }) => ({
    key,
    label,
    records: arr(decode(table)).map((row) => decode(obj(decode(row)).values)),
  });
  const props = ["initialData", "withAudioData", "accents"]
    .flatMap((key) => objectsWith(stream, key))
    .map(obj)
    .find((found) => [found.initialData, found.withAudioData, found.data].some(isMapReference));
  if (!props) {
    // A map that starts with the table of all categories has categories, which the page lists.
    const mapped = [...rows.values()].some(
      ({ literal, body }) =>
        !literal && body.startsWith("[[null,") && body.includes('"formattedEloInterval"'),
    );
    if (mapped) throw new Error("no list of the arena categories");
    return [];
  }
  if (props.initialData)
    return ordered(mapPairs(rows, props.initialData), named(props.tags, decode)).map(read);
  if (props.withAudioData) {
    const tags = named(props.tags, decode);
    const silent = mapPairs(rows, props.withoutAudioData);
    return [
      ...ordered(mapPairs(rows, props.withAudioData), tags),
      { key: "no-audio", label: "Without audio", table: unsorted(silent) },
      ...ordered(silent, tags).map(({ key, label, table }) => ({
        key: `no-audio:${key}`,
        label: `Without audio: ${label}`,
        table,
      })),
    ].map(read);
  }
  // Speech: all accents of one category, then all categories of one accent.
  const data = mapPairs(rows, props.data);
  return [
    ...ordered(data, named(props.categories, decode)).map(({ key, label, table }) => ({
      key,
      label,
      table: unsorted(mapPairs(rows, table)),
    })),
    ...ordered(mapPairs(rows, unsorted(data)), named(props.accents, decode)).map(
      ({ key, label, table }) => ({ key, label: `Accent: ${label}`, table }),
    ),
  ].map(read);
}

/**
 * Elo of agentic and other tasks in voice arenas. Their entries have their own IDs, so each
 * takes the ID that its model has in the overall list.
 */
function conversationCategories(stream: string, decode: Decode, records: unknown[]): Category[] {
  const isEntry = (value: unknown) => {
    const entry = decode(value);
    return typeof entry === "object" && entry !== null && "sliceKey" in entry;
  };
  const entries = objectsWith(stream, "results")
    .map((found) => obj(found).results)
    .find((list) => Array.isArray(list) && list.some(isEntry));
  const tabs = objectsWith(stream, "nonAgentic")
    .map(obj)
    .find((found) => typeof found.nonAgentic === "string");
  if (!entries || !tabs) throw new Error("no arena categories found");
  const modelKey = (record: unknown) => required(decode(obj(record).modelKey), "model key");
  const ids = new Map(records.map((record) => [modelKey(record), obj(record).id]));
  const groups = new Map<string, unknown[]>();
  let matched = 0;
  for (const item of arr(entries)) {
    const entry = obj(decode(item));
    const key = required(decode(entry.sliceKey), "category");
    if (key === "overall") continue;
    const id = ids.get(modelKey(entry));
    if (id !== undefined) matched++;
    groups.set(key, [...(groups.get(key) ?? []), { ...entry, id: id ?? entry.id }]);
  }
  if (groups.size && !matched) throw new Error("no category entry has a model of the overall list");
  return [...groups].map(([key, list]) => {
    const label = decode(tabs[key]);
    if (label === undefined) throw new Error(`no label for the category "${key}"`);
    return { key, label: str(label), records: list };
  });
}

/** The benchmarks of each model, which the page shows one at a time. */
function benchmarkModels(_stream: string, _decode: Decode, records: unknown[]): Category[] {
  const groups = new Map<string, Category>();
  for (const record of records.map(obj)) {
    const { slug, name, archived } = obj(record.model);
    const key = str(slug);
    const label = archived ? `${str(name)} (archived)` : str(name);
    const group = groups.get(key) ?? { key, label, records: [] };
    // A slice of an archived model is a choice to see it.
    group.records.push({ ...record, hidden: false });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The harnesses with one model each, which the page compares by their tool calls. */
const harnesses = (stream: string, decode: Decode): Category[] =>
  arr(JSON.parse(afterKey(stream, "comparisons", "["))).map((item) => {
    const { modelSlug, modelName, rows } = obj(decode(item));
    return {
      key: required(modelSlug, "model"),
      label: required(modelName, "model name"),
      records: arr(decode(rows)).map(decode),
    };
  });

const CATEGORIES: Partial<
  Record<Feed["kind"], (stream: string, decode: Decode, records: unknown[]) => Category[]>
> = {
  arena: arenaCategories,
  conversation: conversationCategories,
  agentperf: benchmarkModels,
  agents: harnesses,
};

const start = (value: unknown): number => {
  const time = Date.parse(required(value, "day").slice(0, 10));
  if (!Number.isFinite(time)) throw new Error("a sample has no valid day");
  return time;
};
/** The samples of each row, without days that have no value. */
function historyOf(
  entries: [id: unknown, samples: unknown[]][],
  day: string,
  value: string,
  factor = 1,
): History {
  const series: Record<string, Sample[]> = {};
  for (const [id, samples] of entries) {
    const found = samples.map(obj).flatMap((sample) => {
      const number = num(sample[value]);
      return number === null ? [] : [{ time: start(sample[day]), value: number * factor }];
    });
    if (found.length) series[required(id, "ID")] = found.sort((a, b) => a.time - b.time);
  }
  if (!Object.keys(series).length) throw new Error("no history in the source");
  return { series };
}
/** Histories that the page of a board holds. */
const PAGE_HISTORY: Partial<
  Record<Feed["kind"], (stream: string, decode: Decode, records: unknown[]) => History>
> = {
  transcription: (_, decode, records) => {
    const key = "performanceOverTime";
    const hosts = records.map(obj);
    if (!hosts.some((host) => key in host)) throw new Error(`no ${key} data found`);
    return historyOf(
      hosts.map((host) => [host.id, arr(decode(host[key]) ?? [])]),
      "intervalStartDate",
      "medianSpeedFactor",
    );
  },
  hosts: (stream, decode) =>
    historyOf(
      arr(JSON.parse(afterKey(stream, "hostModelLatencyPerformancesOverTime", "["))).map((item) => {
        const { id, latencyPerformanceOverTime } = obj(decode(item));
        return [id, arr(decode(latencyPerformanceOverTime) ?? [])];
      }),
      "intervalStartDate",
      "averageTimeToFirstAudioMs",
      1 / 1000,
    ),
};

/** Output speed of language models and of their hosts, from the interface of the site. */
export function parseSpeedHistory(body: string): History {
  if (body.trimStart().startsWith("<")) throw new Error("expected JSON, got an HTML page");
  const { modelSeries, hostModelSeries, restrictedByPlan, planLimitDays } = obj(JSON.parse(body));
  const entries = [arr(modelSeries), arr(hostModelSeries)].flat().map(obj);
  const history = historyOf(
    entries.map(({ modelId, hostModelId, points }) => [modelId ?? hostModelId, arr(points)]),
    "bucketDate",
    "outputSpeed",
  );
  const days = num(planLimitDays);
  return bool(restrictedByPlan) && days !== null
    ? { ...history, note: `last ${days} days, the site's limit without an account` }
    : history;
}

/** Generation times of every image or video host, which the page of each provider holds. */
export function parseSnapshots(body: string): History {
  const stream = extractStream(body);
  const decode = referenceResolver(stream);
  const found = Object.entries(obj(JSON.parse(afterKey(stream, "snapshots", "{"))));
  return historyOf(
    found.map(([id, samples]) => [id, arr(decode(samples))]),
    "intervalStartDate",
    "medianGenerationTimeSeconds",
  );
}

/** The records of a source, and the decoder of their values. */
function records(kind: Feed["kind"], body: string): [unknown[], Decode] {
  if (kind === "evaluation" || kind === "personality") {
    if (body.trimStart().startsWith("<")) throw new Error("expected JSON, got an HTML page");
    return [arr(JSON.parse(body)), (value) => value];
  }
  const stream = extractStream(body);
  const decode = referenceResolver(stream);
  const { array, collect } = KINDS[kind];
  if (collect) return [collect(stream, decode), decode];
  const found = array ? arr(JSON.parse(afterKey(stream, array, "["))) : arenaRecords(stream);
  const enrich = KINDS[kind].enrich?.(stream);
  const list = enrich ? found.map((item) => enrich(obj(decode(item)))) : found.map(decode);
  const { join } = KINDS[kind];
  if (!join) return [list, decode];
  const others = arr(JSON.parse(afterKey(stream, join.array, "["))).map((item) =>
    obj(decode(item)),
  );
  const byId = new Map(others.map((other) => [other[join.key], other]));
  const joined = list.map((item) => {
    const record = obj(item);
    return { ...record, [join.as]: byId.get(required(record.id, "ID")) ?? null };
  });
  if (list.length && !list.some((item) => byId.has(obj(item).id)))
    throw new Error(`no ${array} record has a match in ${join.array}`);
  return [joined, decode];
}

/** Split a name into model and reasoning mode. */
function modes(facts: Facts): Pick<Row, "model" | "mode" | "modeOrder"> {
  const { name } = facts;
  if (facts.literalName) return { model: name, mode: "" };
  // splitMode reads the last bracket, and a later bracket or the host can follow the mode.
  const group = name.match(/\([^()]*\)/g)?.find((part) => splitMode(`- ${part}`).mode);
  let split = splitMode(name);
  if (group) {
    const { model = "", mode, modeOrder } = splitMode(`- ${group}`);
    split = { model: name.replace(` ${group}`, model.slice(1)), mode, modeOrder };
  }
  const effort = str(facts.effort).toLowerCase();
  // A model without reasoning can have an effort setting too, and its name says so.
  return effort && bool(facts.reasoning) !== false
    ? { model: split.model, mode: effort, modeOrder: num(facts.effortLevel) ?? undefined }
    : split;
}

/** A page of the board's site, else the board's own page. */
const pageUrl = (board: Board, path: unknown) => {
  const local = str(path);
  return local.startsWith("/") && !local.startsWith("//")
    ? new URL(local, board.url).href
    : board.url;
};

/** A metric of one record. A pair of paths is a 95% interval, shown as half of its width. */
function metric(path: MetricPath, read: (path: string) => number | null): number | null {
  if (typeof path === "string") return read(path);
  const [lower, upper] = [read(path[0]), read(path[1])];
  return lower === null || upper === null ? null : (upper - lower) / 2;
}

/** Where the rows of a directory board come from. */
export function sourceUrl(board: Board): string {
  const kind = board.feed?.kind;
  if (kind !== "evaluation" && kind !== "personality") return board.url;
  return new URL(`/api/evaluations/${board.id.replace("aa/", "")}/models`, board.url).href;
}

/** The HTML of a page as it shows, without its scripts. */
const shownText = (body: string) =>
  body
    .split("</script>")
    .map((part) => part.split("<script")[0])
    .join("")
    .replaceAll("<!-- -->", "");

/** Names in the weight table of a capability page, and the sub-scores that they weigh. */
const CAPABILITIES: [name: RegExp, subScore: string][] = [
  [/Knowledge Work$/, "agenticKnowledgeWork"],
  [/Knowledge$/, "knowledge"],
  [/^Long-Context/, "longContext"],
  [/^Reasoning$/, "reasoning"],
  [/^Non-Hallucination$/, "nonHallucination"],
  [/^Agentic Tool Use$/, "agenticToolUse"],
  [/^Agentic Coding$/, "agenticTerminalUse"],
  [/^Science$/, "science"],
];

/** The parts of a capability index: each sub-score times its weight on the page. */
function weighting(body: string) {
  const rows = shownText(body).matchAll(/<tr[^>]*><td[^>]*>([^<]+)<\/td><td[^>]*>([\d.]+)%</g);
  const table = [...rows].flatMap(([, name = "", percent]) => {
    const found = CAPABILITIES.find(([pattern]) => pattern.test(name));
    return found ? [[found[1], Number(percent) / 100] as const] : [];
  });
  return (record: unknown) => {
    const scores = obj(obj(record).subScores);
    let sum = 0;
    let known = 0;
    const parts: Record<string, number> = {};
    for (const [subScore, weight] of table) {
      const score = num(scores[subScore]);
      if (score === null) continue;
      parts[subScore] = weight * score;
      sum += weight * score;
      known++;
    }
    const index = num(obj(record).headlineValue);
    if (index !== null && known && known === table.length && Math.abs(sum - index) > 0.05)
      throw new Error("the weighted sub-scores do not give the index");
    return { weighted: parts };
  };
}

/** Percentile of each trait rating among all models, from 1 to 100. Ties share a rank. */
function traitRanks(records: unknown[]) {
  const scores = records.map((record) => obj(obj(obj(record).judged).scores));
  const sorted = new Map<string, number[]>();
  for (const score of scores)
    for (const [trait, value] of Object.entries(score)) {
      const rating = num(value);
      if (rating !== null) sorted.set(trait, [...(sorted.get(trait) ?? []), rating]);
    }
  for (const ratings of sorted.values()) ratings.sort((a, b) => a - b);
  const all = new Map(
    records.map((record, at) => {
      const ranks = Object.entries(scores[at] ?? {}).flatMap(([trait, value]) => {
        const ratings = sorted.get(trait) ?? [];
        if (typeof value !== "number" || ratings.length < 2) return [];
        const below = ratings.indexOf(value);
        const same = ratings.lastIndexOf(value) - below;
        return [[trait, 1 + (99 * (below + same / 2)) / (ratings.length - 1)]];
      });
      return [record, Object.fromEntries(ranks)];
    }),
  );
  return (record: unknown) => ({ ranks: all.get(record) });
}

/** Pronunciation robustness of a TTS model, from a list of its own on the page. */
function pronunciation(body: string) {
  const results = objectsWith(extractStream(body), "ttsModelId");
  const found = new Map(results.map((item) => [str(obj(item).ttsModelId), item]));
  return (_: unknown, get: Get) => {
    const result = found.get(str(get("model.id")));
    return result ? { pronunciation: result } : {};
  };
}

/** Values that need the whole page or list, added to each record. */
const PAGE_VALUES: Partial<
  Record<Feed["kind"], (body: string, records: unknown[]) => (record: unknown, get: Get) => Data>
> = {
  capability: weighting,
  personality: (_, records) => traitRanks(records),
  hosts: pronunciation,
};

export function parseDirectory(board: Board, body: string): Omit<LoadResult, "cached"> {
  const { feed } = board;
  if (!feed) throw new Error(`no feed for ${board.id}`);
  const [found, decode] = records(feed.kind, body);
  /** Metric paths that at least one record has, and paths with a missing key in some record. */
  const present = new Set<string>();
  const missing = new Set<string>();
  const fromPage = PAGE_VALUES[feed.kind]?.(body, found);
  const rowsOf = (list: unknown[]) => {
    const rows: Row[] = [];
    for (const record of list) {
      const get: Get = (path) => at(record, path, decode).value;
      const facts = KINDS[feed.kind].read(get);
      if (!facts) continue;
      const derived = { ...facts.derived, ...fromPage?.(record, get) };
      const data = Object.keys(derived).length ? { ...obj(record), ...derived } : record;
      const read = (path: string) => {
        const { value, reached } = at(data, path, decode);
        if (reached) present.add(path);
        else if (value === undefined) missing.add(path);
        return num(value);
      };
      rows.push({
        id: required(facts.id, "ID"),
        name: facts.name,
        ...modes(facts),
        provider: str(facts.provider).trim() || "-",
        color: color(facts.color),
        deprecated: bool(facts.deprecated) ?? undefined,
        metrics: Object.fromEntries(
          Object.entries(feed.metrics).map(([key, path]) => [key, metric(path, read)]),
        ),
        fields: facts.fields,
        traits: facts.traits,
        url: pageUrl(board, facts.path),
      });
    }
    if (new Set(rows.map((row) => row.id)).size < rows.length)
      throw new Error("two records share an ID");
    return rows;
  };
  const rows = rowsOf(found);
  if (!rows.length) throw new Error(`no ${board.label} rows in the source`);
  const slices = CATEGORIES[feed.kind]?.(extractStream(body), decode, found)
    .map(({ key, label, records }) => ({ key, label, rows: rowsOf(records) }))
    .filter((slice) => slice.rows.length);
  // A key that no record has means that the source renamed it. Null values are data.
  for (const { key, label } of [...board.columns, ...(board.extra ?? [])])
    for (const path of [feed.metrics[key]].flat())
      if (path && missing.has(path) && !present.has(path))
        throw new Error(`no record has ${path}: the ${label} column would be empty`);
  if (feed.kind === "rentals" && rows.length < found.length) {
    const warning = `${rows.length} of ${found.length} prices: the source does not name the other chips`;
    return { rows, partial: true, warning };
  }
  if (feed.kind !== "capability" && feed.kind !== "progress") {
    const history =
      board.history?.source === "page" &&
      PAGE_HISTORY[feed.kind]?.(extractStream(body), decode, found);
    return { rows, ...(slices?.length ? { slices } : {}), ...(history ? { history } : {}) };
  }
  // The page holds the models that the site selects by default. Its text has the total.
  const total = /\bof ([\d,]+) models\b/.exec(shownText(body))?.[1];
  return {
    rows,
    partial: true,
    warning: `${rows.length}${total ? ` of ${total}` : ""} models: the site's default selection`,
  };
}
