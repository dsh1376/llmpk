import agents from "../../tests/fixtures/aa_agents.html" with { type: "text" };
import arena from "../../tests/fixtures/aa_arena.html" with { type: "text" };
import capability from "../../tests/fixtures/aa_capability.html" with { type: "text" };
import chatbots from "../../tests/fixtures/aa_chatbots.html" with { type: "text" };
import conversation from "../../tests/fixtures/aa_conversation.html" with { type: "text" };
import datacenter from "../../tests/fixtures/aa_datacenter.html" with { type: "text" };
import decision from "../../tests/fixtures/aa_decision.html" with { type: "text" };
import evaluation from "../../tests/fixtures/aa_evaluation.json" with { type: "text" };
import hosts from "../../tests/fixtures/aa_hosts.html" with { type: "text" };
import aa from "../../tests/fixtures/aa_leaderboard.html" with { type: "text" };
import personality from "../../tests/fixtures/aa_personality.json" with { type: "text" };
import progress from "../../tests/fixtures/aa_progress.html" with { type: "text" };
import providers from "../../tests/fixtures/aa_providers.html" with { type: "text" };
import releases from "../../tests/fixtures/aa_releases.html" with { type: "text" };
import search from "../../tests/fixtures/aa_search.html" with { type: "text" };
import snapshots from "../../tests/fixtures/aa_snapshots.html" with { type: "text" };
import speed from "../../tests/fixtures/aa_speed.json" with { type: "text" };
import streaming from "../../tests/fixtures/aa_streaming.html" with { type: "text" };
import transcription from "../../tests/fixtures/aa_transcription.html" with { type: "text" };
import resets from "../../tests/fixtures/aihot_codex_resets.json" with { type: "text" };
import daily from "../../tests/fixtures/aihot_daily.json" with { type: "text" };
import hot from "../../tests/fixtures/aihot_hot_topics.json" with { type: "text" };
import tracker from "../../tests/fixtures/aitracker_model_pages.json" with { type: "text" };
import slop from "../../tests/fixtures/slopalytics_bundle.js" with { type: "text" };
import history from "../../tests/fixtures/slopalytics_history.json" with { type: "text" };
import usage from "../../tests/fixtures/slopalytics_usage.json" with { type: "text" };
import { boardById } from "../directory.ts";
import {
  BOARDS,
  type Board,
  type BoardId,
  type Feed,
  type History,
  type MetricFormat,
  type Row,
  type Slice,
} from "../model.ts";
import { createExplorer } from "../tui/explorer.ts";
import { initialStates } from "../tui/state.ts";
import { parseDirectory, parseSnapshots, parseSpeedHistory } from "./aa.ts";
import { parseCatalog, parseHistory, parseUsage } from "./slopalytics.ts";
import { parseSource } from "./sources.ts";

const fixture = (body: unknown, name: string): string => {
  if (typeof body !== "string") throw new Error(`fixture text unavailable: ${name}`);
  return body;
};
export function demoStates(link?: string) {
  const states = initialStates();
  const bodies = { aa, slop, tracker, hot, daily, resets };
  for (const board of BOARDS) {
    const body = fixture(bodies[board.id], board.id);
    states[board.id] = { ...states[board.id], loading: false, rows: parseSource(board.id, body) };
  }
  states.slop.explorer = {
    ...createExplorer(parseCatalog(fixture(slop, "slop")), link),
    usageData: {
      snapshot: parseUsage(fixture(usage, "usage")),
      history: parseHistory(fixture(history, "history")),
    },
  };
  return states;
}

/** One response or page for each kind of directory source. */
const SOURCES: Record<Feed["kind"], unknown> = {
  evaluation,
  personality,
  arena,
  providers,
  agents,
  search,
  decision,
  capability,
  progress,
  hosts,
  transcription,
  streaming,
  conversation,
  voice: conversation,
  releases,
  chatbots,
  agentperf: datacenter,
  rentals: datacenter,
};

/** A value for each column format of the evaluations. The first record gets the largest. */
const SAMPLES: Partial<Record<MetricFormat, (index: number) => number>> = {
  number: (index) => 64 - 7 * index,
  ratio: (index) => 0.62 - 0.09 * index,
  elo: (index) => 1500 - 90 * index,
  money: (index) => 900 / (index + 1),
  percent: (index) => 0.82 - 0.13 * index,
  duration: (index) => 640 - 130 * index,
  tokens: (index) => 5_400_000 - 900_000 * index,
  day: (index) => Date.UTC(2026, 11, 20 - 6 * index),
};
/** Where the quartiles of a range lie, as a factor of its median. */
const SPREAD = [0.7, 0.85, 1, 1.2, 1.5];

/** Evaluations differ in their metrics, so the records get a value at every path of the board. */
function evaluationSample(board: Board, feed: Feed): string {
  const list = JSON.parse(fixture(evaluation, "evaluation")) as Record<string, unknown>[];
  const set = (record: Record<string, unknown>, path: string, value: number) => {
    const keys = path.split(".");
    let target = record;
    for (const key of keys.slice(0, -1)) {
      target[key] ??= {};
      target = target[key] as Record<string, unknown>;
    }
    target[keys.at(-1) ?? path] = value;
  };
  const metrics = [...board.columns, ...(board.extra ?? [])];
  for (const [index, record] of list.entries()) {
    const values: Record<string, number> = {};
    for (const { key, format } of metrics) {
      const path = feed.metrics[key];
      if (Array.isArray(path)) {
        const elo = 1500 - 90 * index;
        set(record, path[0], elo - 12);
        set(record, path[1], elo + 12);
      } else if (path) {
        const sample = SAMPLES[format];
        if (!sample) throw new Error(`no sample value for ${format}`);
        values[key] = sample(index);
        set(record, path, values[key]);
      }
    }
    const put = (key: string, value: number) => {
      const path = feed.metrics[key];
      if (typeof path === "string") set(record, path, value);
    };
    // The parts of a stack add up to its total, and a range is in ascending order.
    for (const { total, parts } of board.stacks ?? []) {
      const whole = total ? values[total] : undefined;
      if (whole === undefined) continue;
      const shares = (parts.length * (parts.length + 1)) / 2;
      for (const [at, part] of parts.entries())
        put(part.key, (whole * (parts.length - at)) / shares);
    }
    for (const { keys } of board.ranges ?? []) {
      const median = values[keys[2]] ?? 0;
      for (const [at, key] of keys.entries()) put(key, median * (SPREAD[at] ?? 1));
    }
  }
  return JSON.stringify(list);
}

/** Names that the weight table of a capability page gives its sub-scores. */
const WEIGHED: Record<string, string> = {
  knowledge: "Knowledge",
  science: "Science",
  reasoning: "Reasoning",
  longContext: "Long-Context",
  nonHallucination: "Non-Hallucination",
  agenticToolUse: "Agentic Tool Use",
  agenticTerminalUse: "Agentic Coding",
  agenticKnowledgeWork: "Agentic Knowledge Work",
};
/** Sampled records as a capability page, with equal weights for the sub-scores of the board. */
function capabilitySample(board: Board, feed: Feed): string {
  const names = Object.values(feed.metrics).flatMap((path) =>
    typeof path === "string" && path.startsWith("subScores.")
      ? [WEIGHED[path.slice("subScores.".length)]]
      : [],
  );
  const table = names.map((name) => `<tr><td>${name}</td><td>${100 / names.length}%</td></tr>`);
  const stream = `1:{"initialModels":${evaluationSample(board, feed)}}\n`;
  return `<table>${table.join("")}</table><script>self.__next_f.push(${JSON.stringify([1, stream])})</script>`;
}

/** Kinds whose boards differ in their metrics. */
const SAMPLED: Partial<Record<Feed["kind"], typeof capabilitySample>> = {
  evaluation: evaluationSample,
  capability: capabilitySample,
};

function demoBoard(id: BoardId) {
  const board = boardById(id);
  if (!board?.feed) throw new Error(`no fixture for ${id}`);
  const { kind } = board.feed;
  const body = SAMPLED[kind]?.(board, board.feed) ?? fixture(SOURCES[kind], kind);
  return parseDirectory(board, body);
}

/** Fixture rows of a directory board, from the same parser as the live data. */
export function demoRows(id: BoardId): Row[] {
  // The first board of the directory is the AA tab itself.
  if (id === "aa") return parseSource("aa", fixture(aa, "aa"));
  return demoBoard(id).rows;
}

/** Fixture slices of a directory board. Most boards have none. */
export function demoSlices(id: BoardId): Slice[] {
  return id === "aa" ? [] : (demoBoard(id).slices ?? []);
}

/** Fixture history of a board, also of one that loads it apart from its rows. */
export function demoHistory(id: BoardId): History | undefined {
  const source = boardById(id)?.history?.source;
  if (!source) return;
  if (source === "page") return demoBoard(id).history;
  return source === "providers"
    ? parseSnapshots(fixture(snapshots, "snapshots"))
    : parseSpeedHistory(fixture(speed, "speed"));
}
