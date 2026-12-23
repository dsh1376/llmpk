import { afterAll, beforeAll, expect, test } from "bun:test";
import { demoStates } from "../../src/data/demo.ts";
import { BOARDS, type Board, col } from "../../src/model.ts";
import { helpSections } from "../../src/tui/help.ts";
import type { BoardState } from "../../src/tui/state.ts";
import { addLab, LAB, LAB_ROWS, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const keys = (board: Board, state: BoardState) =>
  helpSections(board, state).flatMap((section) => section.keys ?? []);
const names = (board: Board, state: BoardState) => keys(board, state).map(([key]) => key);
const action = (board: Board, state: BoardState, name: string) =>
  keys(board, state).find(([key]) => key === name)?.[1];
/** Keys that this stage adds to ranking boards. */
const ADDED = ["s", "f", "t  T", "S", "a  A", "L", "p", "n", "b  B", "e", "Space", "c", "C", "w"];

test("a board with every feature lists every key, with the views and groupings it has", () => {
  const state = labState({ slices: SLICES });
  for (const key of ADDED) expect(names(LAB, state)).toContain(key);
  expect(action(LAB, state, "m  M")).toBe(
    "Next / previous view: table, bars, scatter, stack, range",
  );
  expect(action(LAB, state, "v")).toBe("Best mode of each model / of each creator / all rows");
  expect(action(LAB, state, "Esc")).toBe("Close a panel, then clear the filters");
  const notes = helpSections(LAB, state).flatMap((section) => section.notes ?? []);
  expect(notes.join(" ")).toContain("★");
  expect(notes.join(" ")).toContain("◆");
});

test("keys show only where the data lets them work", () => {
  const bare = LAB_ROWS.map(({ traits, ...row }) => ({
    ...row,
    metrics: { intelligence: row.metrics.intelligence ?? null },
  }));
  const board = { ...LAB, variants: false, stacks: undefined, ranges: undefined, extra: [] };
  const state = labState({ rows: bare });
  for (const key of ["s", "f", "t  T", "S", "a  A", "L", "p", "n", "b  B"])
    expect(names(board, state)).not.toContain(key);
  expect(names(board, state)).toContain("Space");
  expect(names(board, state)).toContain("e");
  expect(action(board, state, "m  M")).toBe("Next / previous view: table, bars");
  expect(action(board, state, "v")).toBe("Best of each creator / all rows");
  expect(action(board, state, "Esc")).toBe("Close a panel, then clear the filter");
});

test("boards of other layouts have none of the new keys", () => {
  const states = demoStates();
  for (const board of BOARDS.filter((item) => item.layout === "feed" || item.layout === "calendar"))
    for (const key of [...ADDED, "m  M", "v"])
      expect(names(board, states[board.id])).not.toContain(key);
});

test("help leaves out a chart key that no choice of metric and axis can use", () => {
  const board = { ...LAB, stacks: LAB.stacks?.slice(0, 1), ranges: LAB.ranges?.slice(0, 1) };
  expect(names(board, labState())).toContain("a  A");
  expect(names(board, labState())).not.toContain("b  B");
  // An Elo score against a date: no other axis, no log scale and no better end.
  const dated = {
    ...LAB,
    columns: [col("score", "Score", "elo")],
    extra: [col("released", "Released", "day", false)],
    axes: undefined,
    stacks: undefined,
    ranges: undefined,
  };
  const rows = LAB_ROWS.map((row, i) => ({
    ...row,
    metrics: { score: 1200 + i, released: Date.UTC(2026, i, 1) },
  }));
  const state = labState({ rows, sort: "score" });
  expect(names(dated, state)).toContain("n");
  for (const key of ["a  A", "L", "p", "b  B"]) expect(names(dated, state)).not.toContain(key);
});
