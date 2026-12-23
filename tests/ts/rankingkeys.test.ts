import { afterAll, beforeAll, expect, test } from "bun:test";
import { col } from "../../src/model.ts";
import { rankingKey } from "../../src/tui/rankingkeys.ts";
import { type BoardState, rowsFor } from "../../src/tui/state.ts";
import { addLab, LAB, LAB_ROWS, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const apply = (state: BoardState, ...keys: string[]) => {
  for (const key of keys) state = rankingKey(LAB, state, key)?.state ?? state;
  return state;
};

test("keys that the board already has, and others, are not handled", () => {
  for (const key of [
    "j",
    "k",
    "h",
    "l",
    "g",
    "G",
    "o",
    "x",
    "y",
    "Y",
    "/",
    "q",
    "d",
    "r",
    "?",
    "z",
  ])
    expect(rankingKey(LAB, labState(), key)).toBeUndefined();
  expect(rankingKey(LAB, labState(), "\t")).toBeUndefined();
});

test("m, M and v cycle the views and the grouping", () => {
  expect(apply(labState(), "m").view).toBe("chart");
  expect(apply(labState(), "M").view).toBe("range");
  expect(apply(labState(), "v").bestOnly).toBe(true);
  expect(apply(labState(), "v", "v").bestCreators).toBe(true);
  expect(rowsFor(apply(labState(), "v", "v", "v"))).toHaveLength(5);
});

test("scatter keys act only in the scatter view", () => {
  const scatter = labState({ view: "scatter" });
  expect(apply(scatter, "a").xKey).toBe("firstToken");
  expect(apply(scatter, "A").xKey).toBe("speed");
  expect(apply(scatter, "L").linear).toBe(true);
  expect(apply(scatter, "L", "L").linear).toBe(false);
  expect(apply(scatter, "p").noFrontier).toBe(true);
  expect(apply(scatter, "n").noLabels).toBe(true);
  for (const key of ["a", "A", "L", "p", "n", "b", "B"]) {
    const table = rankingKey(LAB, labState(), key);
    expect(table).toEqual({});
  }
});

test("b and B act in the stack and range views", () => {
  expect(apply(labState({ view: "stack" }), "b").stack).toBe("speed");
  expect(apply(labState({ view: "stack" }), "B").stack).toBe("speed");
  expect(apply(labState({ view: "range" }), "b").range).toBe("cost");
  expect(apply(labState({ view: "scatter" }), "b").stack).toBeUndefined();
});

test("t, T and S act on boards with categories", () => {
  const state = labState({ slices: SLICES });
  expect(apply(state, "t").slice).toBe("news");
  expect(apply(state, "T").slice).toBe("story");
  expect(rankingKey(LAB, state, "S")).toEqual({ list: "categories" });
  for (const key of ["t", "T", "S"]) expect(rankingKey(LAB, labState(), key)).toEqual({});
});

test("f and s open their lists, when there is something to list", () => {
  expect(rankingKey(LAB, labState(), "f")).toEqual({ list: "filters" });
  expect(rankingKey(LAB, labState(), "s")).toEqual({ list: "metrics" });
  const bare = LAB_ROWS.map(({ traits, ...row }) => row);
  expect(rankingKey(LAB, labState({ rows: bare }), "f")).toEqual({});
  const one = LAB_ROWS.map((row) => ({ ...row, metrics: { intelligence: 1 } }));
  expect(rankingKey(LAB, labState({ rows: one }), "s")).toEqual({});
});

test("Space marks, c compares and C clears", () => {
  const marked = apply(labState(), " ", "j");
  expect(marked.marked).toEqual(["atlas-max"]);
  const both = apply({ ...marked, selectedId: "bravo" }, " ");
  expect(rankingKey(LAB, both, "c")).toEqual({ compare: true });
  const cleared = rankingKey(LAB, both, "C");
  expect(cleared?.state?.marked).toBeUndefined();
  expect(cleared?.notice).toBe("2 marks cleared");
  expect(rankingKey(LAB, labState(), "C")).toEqual({});
  expect(rankingKey(LAB, labState(), "c")?.notice).toContain("Mark rows with Space");
  const full = labState({ marked: ["a", "b", "c", "d", "e", "f"] });
  expect(rankingKey(LAB, full, " ")?.notice).toContain("Only 6 rows");
});

test("w opens the page of the selected row, else of the board", () => {
  expect(rankingKey(LAB, labState({ selectedId: "bravo" }), "w")).toEqual({
    url: "https://artificialanalysis.ai/models/bravo",
  });
  const rows = LAB_ROWS.map(({ url, ...row }) => row);
  expect(rankingKey(LAB, labState({ rows }), "w")).toEqual({
    url: "https://artificialanalysis.ai/test-lab",
  });
});

test("e exports a chart view and explains itself in the table", () => {
  for (const view of ["chart", "scatter", "stack", "range"] as const)
    expect(rankingKey(LAB, labState({ view }), "e")).toEqual({ export: true });
  expect(rankingKey(LAB, labState(), "e")?.notice).toContain("press m");
});

test("a key with nothing to do leaves the state alone", () => {
  const { axes, stacks, ranges, variants, hideProvider } = LAB;
  LAB.axes = ["price"];
  LAB.stacks = stacks?.slice(0, 1);
  LAB.ranges = ranges?.slice(0, 1);
  LAB.variants = false;
  LAB.hideProvider = true;
  try {
    const rows = LAB_ROWS.map(({ traits, ...row }) => row);
    const scatter = labState({ rows, view: "scatter" });
    for (const key of ["a", "A", "v"]) expect(rankingKey(LAB, scatter, key), key).toEqual({});
    for (const view of ["stack", "range"] as const)
      expect(rankingKey(LAB, labState({ rows, view }), "b"), view).toEqual({});
    // The price is the metric now, so the chart has no other choice of axis either.
    const dated = {
      ...LAB,
      columns: [col("score", "Score", "elo")],
      extra: [col("released", "Released", "day", false)],
      axes: undefined,
    };
    const valued = rows.map((row, i) => ({
      ...row,
      metrics: { score: 1200 + i, released: Date.UTC(2026, i, 1) },
    }));
    const elo = labState({ rows: valued, view: "scatter", sort: "score" });
    for (const key of ["a", "L", "p"]) expect(rankingKey(dated, elo, key), key).toEqual({});
  } finally {
    Object.assign(LAB, { axes, stacks, ranges, variants, hideProvider });
  }
});
