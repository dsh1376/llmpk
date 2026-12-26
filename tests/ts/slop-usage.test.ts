import { describe, expect, test } from "bun:test";
import type {
  BalanceHistory,
  BalanceModel,
  Catalog,
  ShareModel,
  UsageEmphasis,
  UsageMetricsRow,
  UsageOptions,
  UsageSnapshot,
} from "../../src/slop/types.ts";
import {
  ALL_HARNESSES,
  canShowAll,
  harnessList,
  methodology,
  PAIRS,
  USAGE_CHARTS,
  USAGE_DAYS,
  USAGE_METRICS,
  usageDefaults,
  usageModel,
} from "../../src/slop/usage.ts";

const shade = (name: string) => ({ dark: `${name}-dark`, light: `${name}-light` });
const catalog: Catalog = {
  variants: [],
  frontier: [{ family: "claude-opus-9", tier: "Large", color: shade("opus") }],
  notable: [{ family: "gpt-x", color: shade("gpt-x") }],
  labs: [
    { id: "openai", name: "OpenAI", color: shade("openai") },
    { id: "anthropic", name: "Anthropic", color: shade("anthropic") },
    { id: "google", name: "Google", color: shade("google") },
  ],
};

const metric = (
  day: string,
  harness: string,
  model: string,
  change: Partial<UsageMetricsRow> = {},
): UsageMetricsRow => ({
  day,
  harness,
  model,
  terminal: 0,
  tokenTurns: 0,
  pricedTurns: 0,
  input: 0,
  output: 0,
  fresh: 0,
  cached: 0,
  written: 0,
  completed: 0,
  failed: 0,
  interrupted: 0,
  subagentTurns: 0,
  subagents: 0,
  timedTurns: 0,
  durationMs: 0,
  estimatedCost: 0,
  ...change,
});
const [D1, D2, D3] = ["2026-01-01", "2026-01-02", "2026-01-03"] as const;
const sent = (day: string, harness: string, turns: number) => ({ day, harness, turns });
const turns = (day: string, harness: string, model: string, count: number) => ({
  day,
  harness,
  model,
  turns: count,
});

const snapshot: UsageSnapshot = {
  fetchedAt: Date.UTC(2026, 0, 4, 2, 24, 7),
  start: D1,
  endExclusive: "2026-01-04",
  sent: [
    sent(D1, "claudeAgent", 600),
    sent(D1, "codex", 300),
    sent(D1, "antigravity", 100),
    sent(D1, "grok", 50),
    sent(D2, "claudeAgent", 500),
    sent(D2, "codex", 500),
    sent(D3, "claudeAgent", 400),
    sent(D3, "codex", 400),
    sent(D3, "antigravity", 200),
  ],
  models: [
    turns(D1, "claudeAgent", "Opus 9", 60),
    turns(D1, "codex", "GPT-X", 40),
    turns(D3, "claudeAgent", "Opus 9", 30),
    turns(D3, "codex", "GPT-X", 70),
  ],
  metrics: [
    metric(D1, "claudeAgent", "Opus 9", {
      terminal: 10,
      tokenTurns: 8,
      pricedTurns: 8,
      input: 8000,
      output: 800,
      cached: 6000,
      fresh: 1000,
      written: 1000,
      completed: 9,
      failed: 1,
      subagentTurns: 10,
      subagents: 2,
      timedTurns: 9,
      durationMs: 90_000,
      estimatedCost: 4,
    }),
    metric(D3, "codex", "GPT-X", {
      terminal: 10,
      tokenTurns: 10,
      pricedTurns: 5,
      input: 10_000,
      output: 2000,
      cached: 5000,
      fresh: 5000,
      completed: 10,
      subagentTurns: 10,
      timedTurns: 10,
      durationMs: 50_000,
      estimatedCost: 1,
    }),
  ],
  queries: { sent: "SELECT 1", completed: "SELECT 2", metrics: "SELECT 3" },
};
const history: BalanceHistory = {
  rows: [
    { day: "2025-12-30", claudeAgent: 0.2, codex: 0.8, antigravity: 0, estimated: true },
    { day: "2025-12-31", claudeAgent: 0.3, codex: 0.7, antigravity: 0, estimated: true },
    { day: D1, claudeAgent: 0.6, codex: 0.3, antigravity: 0.1, estimated: false },
    { day: D2, claudeAgent: 0.5, codex: 0.5, antigravity: 0, estimated: false },
  ],
};

const options = (change: Partial<UsageOptions> = {}): UsageOptions => ({
  ...usageDefaults(),
  ...change,
});
function balance(
  change: Partial<UsageOptions> = {},
  emphasis: UsageEmphasis = {},
  past?: BalanceHistory,
  data = snapshot,
): BalanceModel {
  const model = usageModel(catalog, data, past, options(change), emphasis);
  if (model.kind !== "balance") throw new Error("expected the head to head chart");
  return model;
}
function share(
  change: Partial<UsageOptions> = {},
  emphasis: UsageEmphasis = {},
  data = snapshot,
): ShareModel {
  const model = usageModel(
    catalog,
    data,
    history,
    options({ chart: "models", ...change }),
    emphasis,
  );
  if (model.kind !== "share") throw new Error("expected a share chart");
  return model;
}
const rows = (model: ShareModel) =>
  model.ranking.map((row) => [row.rank, row.name, row.share, row.change]);

test("offers the site's charts, measures, ranges and pairs", () => {
  expect(USAGE_CHARTS.map((chart) => chart.label)).toEqual(["Head to head", "Models", "Harnesses"]);
  expect(USAGE_METRICS.map((item) => item.label)).toEqual(["Turns", "Tokens", "Est. spend"]);
  expect(USAGE_DAYS).toEqual([7, 14, 30]);
  expect(PAIRS.map((pair) => pair.label)).toEqual([
    "Claude vs Codex",
    "Claude vs Antigravity",
    "Codex vs Antigravity",
  ]);
  expect(ALL_HARNESSES).toHaveLength(11);
  expect(usageDefaults()).toEqual({
    chart: "balance",
    days: 30,
    all: true,
    metric: "prompts",
    selected: ["claudeAgent", "codex", "antigravity"],
    allModels: false,
  });
});

describe("head to head", () => {
  test("stacks the daily shares of the three harnesses", () => {
    const model = balance({ selected: [] });
    expect(model.title).toBe("Claude Code vs Codex vs Antigravity");
    expect(model.dayLabels).toEqual(["Jan 1", "Jan 2", "Jan 3"]);
    expect(model.series.map((series) => series.shares)).toEqual([
      [60, 50, 40],
      [30, 50, 40],
      [10, 0, 20],
    ]);
    expect(model.series.map((series) => series.color)).toEqual([
      shade("anthropic"),
      shade("openai"),
      shade("google"),
    ]);
    expect(model.scores.map((score) => score.share)).toEqual(["40.0%", "40.0%", "20.0%"]);
    expect([model.pair, model.shown, model.caption]).toEqual([false, 2, "Jan 3 · UTC"]);
    expect(model.lead).toBeUndefined();
    expect(model.notes).toEqual([
      "Daily share of turns among the three harnesses. Turns count completed turn events, including turns no user message started.",
    ]);
  });

  test("gives the lead of a pair and how far it moved", () => {
    const model = balance({ vs: "claude-codex" });
    expect(model.lead).toEqual({ day: "Jan 3", value: "0.0", leader: "Even" });
    expect(model.caption).toBe("33.3pp toward Codex since Jan 1");
    expect(model.scores.map((score) => score.name)).toEqual(["Claude Code", "Codex"]);
    const first = balance({ vs: "claude-codex" }, { day: 0 });
    expect(first.lead).toEqual({ day: "Jan 1", value: "+33.3", leader: "Claude leads" });
    expect([first.day, first.shown]).toEqual([0, 0]);
  });

  test("ignores an inspected day outside the chart", () => {
    const model = balance({}, { day: 3 });
    expect([model.day, model.shown]).toEqual([undefined, 2]);
  });

  test("takes turns from the history, all of it or the window", () => {
    const all = balance({}, {}, history);
    expect(all.dayLabels).toEqual(["Dec 30", "Dec 31", "Jan 1", "Jan 2"]);
    expect(all.notes[0]).toBe(
      "Daily share of turns among the three harnesses. Turns count turns a user started. Dec 30 to Dec 31 are estimated.",
    );
    const recent = balance({ all: false }, {}, history);
    expect(recent.dayLabels).toEqual(["Jan 1", "Jan 2"]);
    expect(recent.notes[0]).toBe(
      "Daily share of turns among the three harnesses. Turns count turns a user started.",
    );
    // Tokens have no history, so they show the window of the snapshot.
    expect(balance({ metric: "tokens" }, {}, history).days).toEqual([D1, D2, D3]);
  });

  test("leaves a day without reports from every harness empty", () => {
    const data = {
      ...snapshot,
      metrics: [
        metric(D1, "claudeAgent", "Opus 9", { tokenTurns: 1, input: 90, output: 10 }),
        metric(D1, "codex", "GPT-X", { tokenTurns: 1, input: 270, output: 30 }),
        metric(D2, "claudeAgent", "Opus 9", { tokenTurns: 1, input: 5 }),
      ],
    };
    const pair = balance({ metric: "tokens", vs: "claude-codex" }, {}, history, data);
    expect(pair.observed).toEqual([true, false, false]);
    expect(pair.series.map((series) => series.shares)).toEqual([
      [25, 0, 0],
      [75, 0, 0],
    ]);
    expect(pair.lead).toEqual({ day: "Jan 1", value: "-50.0", leader: "Codex leads" });
    expect(pair.notes[0]).toBe(
      "Daily share of tokens among the two harnesses. Reported input + output, including cached input. Reports may be partial. Days without reports from every harness are gaps.",
    );
    const three = balance({ metric: "tokens" }, {}, history, data);
    expect(three.empty).toBe("No reported usage for this selection.");
    expect([three.shown, three.caption]).toEqual([-1, ""]);
    expect(three.scores.map((score) => score.share)).toEqual(["—", "—", "—"]);
    const gap = balance({ metric: "tokens", vs: "codex-antigravity" }, {}, history, data);
    expect(gap.empty).toBe("No days with reports from both harnesses.");
    expect(gap.lead).toEqual({ day: "No reports", value: "—", leader: "No reports from both" });
  });

  test("warns that spend leaves out Gemini prices", () => {
    expect(balance({ metric: "spend" }).notes[0]).toBe(
      "Daily share of estimated spend among the three harnesses. Saved September API rates; only priced reports, not actual bills. Gemini models have no saved price, so Antigravity is understated. Days without reports from every harness are gaps.",
    );
  });

  test("emphasizes a series that the chart shows", () => {
    expect(balance({}, { focus: "codex" }).focus).toBe("codex");
    // The site has no focus for a pair. Here the keys and the scores need a visible effect.
    expect(balance({ vs: "claude-codex" }, { focus: "codex" }).focus).toBe("codex");
    expect(balance({ vs: "claude-codex" }, { focus: "antigravity" }).focus).toBeUndefined();
  });
});

describe("models", () => {
  test("ranks models by the period and gives the change in points", () => {
    const model = share();
    expect(rows(model)).toEqual([
      ["1", "GPT-X", "55.0%", "+30.0pp"],
      ["2", "Opus 9", "45.0%", "-30.0pp"],
    ]);
    expect(model.ranking.map((row) => row.color)).toEqual([shade("gpt-x"), shade("opus")]);
    expect(model.ranking.map((row) => row.perTurn)).toEqual(["", ""]);
    expect(model.series.map((series) => series.shares)).toEqual([
      [40, 0, 70],
      [60, 0, 30],
    ]);
    expect(model.observed).toEqual([true, false, true]);
    expect([model.title, model.caption, model.range, model.rankingTitle]).toEqual([
      "Model usage",
      "Daily share of turns, selected harnesses",
      "Jan 1 – Jan 3 · UTC",
      "3-day averages",
    ]);
  });

  test("shows one inspected day without changes", () => {
    const model = share({}, { day: 0 });
    expect(rows(model)).toEqual([
      ["1", "GPT-X", "40.0%", ""],
      ["2", "Opus 9", "60.0%", ""],
    ]);
    expect(model.rankingTitle).toBe("Jan 1");
    expect(model.stats.title).toBe("Selected harnesses · Jan 1");
    // A day without data has no shares.
    expect(share({}, { day: 1 }).ranking[0]?.share).toBe("—");
  });

  test("summarizes the period, or the focused model", () => {
    const model = share();
    expect(model.stats).toEqual({
      title: "Selected harnesses · period averages & rates",
      coverage: "Token reports 90.0% · Priced 72.2%",
      items: [
        ["Input / turn", "1K"],
        ["Output / turn", "155.6"],
        ["Est. cost / turn", "$0.38"],
        ["Input from cache", "61.1%"],
        ["With subagents", "10.0%"],
        ["Completed", "95.0%"],
        ["Interrupted", "0.0%"],
        ["Avg duration", "7.4s"],
      ],
    });
    const focused = share({}, { focus: "GPT-X" });
    expect(focused.focus).toBe("GPT-X");
    expect(focused.stats.title).toBe("GPT-X · period averages & rates");
    expect(focused.stats.coverage).toBe("Token reports 100.0% · Priced 50.0%");
    expect(focused.stats.items.map(([, value]) => value)).toEqual([
      "1K",
      "200",
      "$0.20",
      "50.0%",
      "0.0%",
      "100.0%",
      "0.0%",
      "5s",
    ]);
    expect(share({}, { focus: "Nobody" }).focus).toBeUndefined();
  });

  test("measures tokens and spend with values per turn", () => {
    const tokens = share({ metric: "tokens" });
    expect(tokens.ranking.map((row) => [row.name, row.share, row.change, row.perTurn])).toEqual([
      ["GPT-X", "57.7%", "+100.0pp", "1.2K"],
      ["Opus 9", "42.3%", "-100.0pp", "1.1K"],
    ]);
    expect(tokens.notes[1]).toBe(
      "Input + output, including cached input. Token coverage: 90.0% of terminal turns. Averages use reporting terminal turns; duration uses completed turns. Steps / turn: not recorded.",
    );
    const spend = share({ metric: "spend" });
    expect(spend.ranking.map((row) => [row.name, row.share, row.perTurn])).toEqual([
      ["Opus 9", "80.0%", "$0.50"],
      ["GPT-X", "20.0%", "$0.20"],
    ]);
    expect(spend.caption).toBe("Daily share of estimated spend, selected harnesses");
    expect(spend.notes[1]).toStartWith(
      "API-equivalent estimate at saved September rates, not bills. Priced: 72.2% of token-reporting turns.",
    );
  });

  test("keeps the top eight, the unreported turns and the rest as Other", () => {
    const many = {
      ...snapshot,
      models: [
        ...Array.from({ length: 10 }, (_, i) => turns(D1, "codex", `Model ${i + 1}`, 100 - i * 10)),
        turns(D1, "codex", "Unreported model", 5),
        turns(D1, "codex", "Other models", 1),
      ],
    };
    const top = share({}, {}, many);
    expect(top.ranking.map((row) => row.name)).toEqual([
      ...Array.from({ length: 8 }, (_, i) => `Model ${i + 1}`),
      "Unreported",
      "Other",
    ]);
    expect(top.ranking.slice(-2).map((row) => [row.id, row.rank])).toEqual([
      ["Unreported model", "9"],
      ["other", ""],
    ]);
    // Model 9 and 10 with the source's own "Other models": 31 of 556 turns.
    expect(top.ranking.at(-1)?.share).toBe("5.6%");
    const all = share({ allModels: true }, {}, many);
    expect(all.ranking).toHaveLength(12);
    expect(all.ranking.at(-1)?.share).toBe("0.2%");
  });

  test("keeps a model out of Other when it has a tenth of some day", () => {
    const late = {
      ...snapshot,
      models: [
        ...Array.from({ length: 10 }, (_, i) => turns(D1, "codex", `Model ${i + 1}`, 200 - i * 10)),
        turns(D2, "codex", "Model 1", 80),
        turns(D2, "codex", "New model", 10),
        turns(D2, "codex", "Rare model", 9),
      ],
    };
    const names = share({}, {}, late).ranking.map((row) => row.name);
    expect(names).toContain("New model");
    expect(names).not.toContain("Rare model");
    expect(names).not.toContain("Model 9");
    expect(names.at(-1)).toBe("Other");
  });

  test("keeps mixed models apart for tokens and leaves unpriced rows out of Other", () => {
    const data = {
      ...snapshot,
      metrics: [
        metric(D1, "codex", "Mixed models", { tokenTurns: 1, input: 900 }),
        metric(D1, "codex", "GPT-X", {
          tokenTurns: 1,
          input: 100,
          pricedTurns: 1,
          estimatedCost: 3,
        }),
        metric(D1, "codex", "Other models", {
          terminal: 4,
          completed: 4,
          tokenTurns: 2,
          input: 50,
          pricedTurns: 2,
          estimatedCost: 1,
        }),
        metric(D2, "codex", "Other models", { terminal: 6, completed: 0 }),
      ],
    };
    const tokens = share({ metric: "tokens" }, {}, data);
    // The bucket is not one of the eight models, but it sorts by size among them.
    expect(tokens.ranking.map((row) => row.name)).toEqual(["Mixed models", "GPT-X", "Other"]);
    expect(tokens.ranking[0]?.color).toEqual({ dark: "#b9a89b", light: "#776253" });
    const spend = share({ metric: "spend" }, { focus: "other" }, data);
    expect(spend.ranking.map((row) => [row.name, row.perTurn])).toEqual([
      ["GPT-X", "$3.00"],
      ["Other", "$0.50"],
    ]);
    // The unpriced row of the second day does not lower the completion rate of "Other".
    expect(spend.stats.items.find(([label]) => label === "Completed")?.[1]).toBe("100.0%");
  });

  test("colors models by their lab without a catalog", () => {
    const model = usageModel(undefined, snapshot, undefined, options({ chart: "models" }), {});
    expect(model.series.map((series) => series.color)).toEqual([
      { dark: "#f1f3f5", light: "#303840" },
      { dark: "#df9477", light: "#ae5235" },
    ]);
  });

  test("says when the selection has no usage", () => {
    const model = share({ selected: [] });
    expect(model.empty).toBe("No reported usage for this selection.");
    expect(model.ranking).toEqual([]);
    expect(model.stats.coverage).toBe("Token reports Unavailable · Priced Unavailable");
    expect(model.stats.items[0]).toEqual(["Input / turn", "Unavailable"]);
  });
});

describe("harnesses", () => {
  test("ranks the selected harnesses", () => {
    const model = share({ chart: "harnesses" });
    expect(model.title).toBe("Harness usage");
    expect(rows(model)).toEqual([
      ["1", "Claude Code", "50.0%", "-20.0pp"],
      ["2", "Codex", "40.0%", "+10.0pp"],
      ["3", "Antigravity", "10.0%", "+10.0pp"],
    ]);
  });

  test("lists every harness with its share of all turns", () => {
    const list = harnessList(catalog, snapshot, options({ metric: "spend", selected: ["grok"] }));
    expect(list.map((item) => [item.name, item.share, item.selected])).toEqual([
      ["Claude Code", "49.2%", false],
      ["Codex", "39.3%", false],
      ["Antigravity", "9.8%", false],
      ["Grok", "1.6%", true],
      ["OpenCode", "0.0%", false],
      ["Cursor", "0.0%", false],
      ["Pi", "0.0%", false],
      ["Devin", "0.0%", false],
      ["Gemini CLI", "0.0%", false],
      ["GitHub Copilot", "0.0%", false],
      ["Other", "0.0%", false],
    ]);
  });
});

test("offers all history for turns with a history only", () => {
  expect(canShowAll(options(), history)).toBe(true);
  expect(canShowAll(options(), undefined)).toBe(false);
  expect(canShowAll(options({ metric: "tokens" }), history)).toBe(false);
});

test("gives the method texts with a UTC fetch time and without the completed query", () => {
  const prices = { source: "Report", note: "USD per million tokens", rates: { "GPT-X": [1, 2] } };
  const method = methodology({ ...snapshot, prices });
  expect(method.paragraphs).toHaveLength(8);
  expect(method.paragraphs[0]).toBe(
    "Source: T3 Code release-build telemetry in Slophouse, our ClickHouse store. Complete UTC days. Fetched 2026-01-04 02:24 UTC.",
  );
  expect(method.prices).toEqual(prices);
  expect(method.queries).toEqual([
    ["sent", "SELECT 1"],
    ["metrics", "SELECT 3"],
  ]);
  expect(methodology(snapshot).prices).toBeUndefined();
});
