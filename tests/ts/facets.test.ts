import { afterAll, beforeAll, expect, test } from "bun:test";
import { clearFilters, facetsOf, toggleTrait, traitSummary } from "../../src/tui/facets.ts";
import {
  type BoardState,
  nextBest,
  openRows,
  ranksFor,
  rowsFor,
  selectedIndex,
  setBest,
} from "../../src/tui/state.ts";
import { addLab, LAB, LAB_ROWS, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const ids = (state: BoardState) => rowsFor(state).map((row) => row.id);
const chosen = (state: BoardState) => rowsFor(state)[selectedIndex(state)]?.id;
/** The counts of one trait, by value. */
const counts = (state: BoardState, trait: string) =>
  Object.fromEntries(
    facetsOf(state)
      .find((facet) => facet.trait === trait)
      ?.values.map(({ value, count, selected }) => [`${selected ? "*" : ""}${value}`, count]) ?? [],
  );

test("any value inside a trait and all traits together, and ranks count the filtered list", () => {
  const open = toggleTrait(labState(), "weights", "Open");
  expect(ids(open)).toEqual(["bravo", "cedar"]);
  expect([...ranksFor(open)]).toEqual([
    ["bravo", 1],
    ["cedar", 2],
  ]);
  const either = toggleTrait(toggleTrait(labState(), "creator", "Acme"), "creator", "Cirrus");
  expect(ids(either)).toEqual(["atlas-max", "cedar", "atlas-low", "delta"]);
  const both = toggleTrait(either, "size", "Small");
  expect(ids(both)).toEqual(["delta"]);
  expect(ranksFor(both).get("delta")).toBe(1);
  // The text search finds rows in the ranked list and keeps their ranks.
  const found = { ...either, filter: "cedar" };
  expect(ids(found)).toEqual(["cedar"]);
  expect(ranksFor(found).get("cedar")).toBe(2);
  // Removing the last value removes the trait.
  expect(toggleTrait(open, "weights", "Open").traits).toBeUndefined();
});

test("the counts of a trait follow the other traits, the search, v and x", () => {
  const state = toggleTrait(labState(), "weights", "Open");
  expect(counts(state, "weights")).toEqual({ Closed: 3, "*Open": 2 });
  expect(counts(state, "creator")).toEqual({ Acme: 0, Borealis: 1, Cirrus: 1 });
  expect(counts(state, "size")).toEqual({ Large: 1, Small: 1 });
  expect(counts({ ...state, filter: "cedar" }, "weights")).toEqual({ Closed: 0, "*Open": 1 });
  // One row for each model with best modes, and one for each creator.
  expect(counts({ ...state, bestOnly: true }, "weights")).toEqual({ Closed: 2, "*Open": 2 });
  expect(counts({ ...state, bestCreators: true }, "weights")).toEqual({ Closed: 1, "*Open": 2 });
  const retired = LAB_ROWS.map((row) => ({ ...row, deprecated: row.id === "bravo" }));
  expect(counts({ ...state, rows: retired }, "weights")).toEqual({ Closed: 3, "*Open": 1 });
  expect(counts({ ...state, rows: retired, showDeprecated: true }, "weights")).toEqual({
    Closed: 3,
    "*Open": 2,
  });
});

test("values keep their order while the selection changes, and selected values stay listed", () => {
  const order = (state: BoardState) =>
    facetsOf(state)
      .find((facet) => facet.trait === "creator")
      ?.values.map(({ value }) => value);
  expect(order(labState())).toEqual(["Acme", "Borealis", "Cirrus"]);
  expect(order(toggleTrait(labState(), "weights", "Open"))).toEqual(["Acme", "Borealis", "Cirrus"]);
  const gone = labState({ traits: { creator: ["Dune"] } });
  expect(counts(gone, "creator")).toEqual({ Acme: 3, Borealis: 1, Cirrus: 1, "*Dune": 0 });
  expect(facetsOf(labState()).map((facet) => facet.trait)).toEqual([
    "creator",
    "weights",
    "size",
    "input",
  ]);
});

test("the summary names the selected values, and one call clears every filter", () => {
  const state = labState({ filter: "a", traits: { weights: ["Open"], creator: ["Acme"] } });
  expect(traitSummary(state)).toBe("creator: Acme · weights: Open");
  const many = labState({ traits: { creator: ["Acme", "Borealis", "Cirrus"] } });
  expect(traitSummary(many)).toBe("creator: 3 selected");
  const cleared = clearFilters(state);
  expect([cleared.traits, cleared.filter]).toEqual([undefined, ""]);
});

test("v cycles all rows, best modes and best creators, and skips modes without variants", () => {
  const steps = (state: BoardState, board = LAB, count = 3) => {
    const seen: string[][] = [];
    for (let i = 0; i < count; i++) {
      state = setBest(state, nextBest(board, state));
      seen.push(ids(state));
    }
    return seen;
  };
  expect(steps(labState())).toEqual([
    ["atlas-max", "bravo", "cedar", "delta"],
    ["atlas-max", "bravo", "cedar"],
    ["atlas-max", "bravo", "cedar", "atlas-low", "delta"],
  ]);
  expect(steps(labState(), { ...LAB, variants: false }, 2)).toEqual([
    ["atlas-max", "bravo", "cedar"],
    ["atlas-max", "bravo", "cedar", "atlas-low", "delta"],
  ]);
  // The best of a lower-is-better extra metric is the lowest.
  const cheapest = setBest(labState({ sort: "cost", ascending: true }), "creators");
  expect(ids(cheapest)).toEqual(["delta", "cedar", "bravo"]);
  expect(ids({ ...cheapest, ascending: false })).toEqual(["bravo", "cedar", "delta"]);
});

test("a host board groups by creator only when its rows name one", () => {
  const hosts = { ...LAB, variants: false, hideProvider: true };
  const rows = LAB_ROWS.map(({ traits, ...row }) => ({ ...row, provider: "Host" }));
  expect(nextBest(hosts, labState({ rows }))).toBeUndefined();
  expect(nextBest(hosts, labState())).toBe("creators");
});

test("the selection stays on its model, else on its creator", () => {
  const low = labState({ selectedId: "atlas-low" });
  expect(chosen(setBest(low, "modes"))).toBe("atlas-max");
  const delta = labState({ selectedId: "delta" });
  expect(chosen(setBest(delta, "creators"))).toBe("atlas-max");
  // Without the grouping, the same selection is back.
  expect(chosen(setBest(setBest(delta, "creators"), undefined))).toBe("atlas-max");
  expect(setBest(labState({ bestCreators: true }), "modes").bestCreators).toBe(false);
});

test("a category shows its own rows, and an unknown key shows the overall ones", () => {
  const state = labState({ slices: SLICES, slice: "news", selectedId: "cedar" });
  expect(ids(state)).toEqual(["bravo", "cedar"]);
  expect(chosen(state)).toBe("cedar");
  expect(ids({ ...state, slice: "gone" })).toHaveLength(5);
  expect(openRows({ ...state, slice: undefined })).toBe(LAB_ROWS);
  expect(ids({ ...state, traits: { creator: ["Cirrus"] } })).toEqual(["cedar"]);
  // A selection that the category lacks returns with the overall rows.
  const atlas = { ...state, selectedId: "atlas-low" };
  expect(chosen(atlas)).toBe("bravo");
  expect(chosen({ ...atlas, slice: undefined })).toBe("atlas-low");
});
