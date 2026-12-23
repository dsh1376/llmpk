import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  type ListKind,
  type ListPanel,
  listCursor,
  listItems,
  listKey,
  listView,
  moveList,
  openList,
  pickEntry,
  searchList,
  seekList,
} from "../../src/tui/listpanel.ts";
import { type BoardState, rowsFor } from "../../src/tui/state.ts";
import { addLab, LAB, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const shown = (state: BoardState, list: ListPanel) =>
  listItems(LAB, state, list).map((item) => `${item.label} ${item.note}`.trim());
/** Choose the item that `label` names in an open list. */
function choose(state: BoardState, kind: ListKind, label: string): BoardState {
  const items = listItems(LAB, state, { kind, query: "" });
  const item = items.find((entry) => entry.label.startsWith(label));
  if (!item) throw new Error(`no item ${label}`);
  return item.apply(state);
}

test("the filter list holds one clear entry and the values of each trait with their counts", () => {
  const state = labState();
  const list = openList(LAB, state, "filters");
  expect(shown(state, list)).toEqual([
    "Clear all filters",
    "Acme 3",
    "Borealis 1",
    "Cirrus 1",
    "Closed 3",
    "Open 2",
    "Large 3",
    "Small 2",
    "text 5",
    "image 1",
  ]);
  const items = listItems(LAB, state, list);
  expect([...new Set(items.map((item) => item.heading))]).toEqual([
    undefined,
    "Creator",
    "Weights",
    "Size",
    "Input",
  ]);
  // The cursor starts on a value, and on a selected one when there is a selection.
  expect(listCursor(items, list)?.label).toBe("Acme");
  const small = choose(state, "filters", "Small");
  const next = openList(LAB, small, "filters");
  expect(listCursor(listItems(LAB, small, next), next)?.label).toBe("Small");
});

test("a choice toggles its value, and the first entry clears all filters and the search", () => {
  const open = choose(labState(), "filters", "Open");
  expect(rowsFor(open).map((row) => row.id)).toEqual(["bravo", "cedar"]);
  const both = choose(open, "filters", "Borealis");
  expect(both.traits).toEqual({ weights: ["Open"], creator: ["Borealis"] });
  expect(listItems(LAB, both, { kind: "filters", query: "" })[0]?.note).toBe("2 selected");
  const cleared = choose({ ...both, filter: "bra" }, "filters", "Clear");
  expect([cleared.traits, cleared.filter]).toEqual([undefined, ""]);
});

test("a search matches values and trait names, moves the cursor and hides the clear entry", () => {
  const state = labState();
  const list = searchList(LAB, state, openList(LAB, state, "filters"), "open");
  expect(shown(state, list)).toEqual(["Open 2"]);
  const weights = searchList(LAB, state, list, "weights");
  expect(shown(state, weights)).toEqual(["Closed 3", "Open 2"]);
  expect(listCursor(listItems(LAB, state, weights), weights)?.label).toBe("Closed");
  const none = searchList(LAB, state, list, "zzz");
  expect(shown(state, none)).toEqual([]);
  // Clearing the search keeps the cursor.
  const moved = moveList(listItems(LAB, state, weights), weights, 1);
  const back = searchList(LAB, state, moved, "");
  expect(listCursor(listItems(LAB, state, back), back)?.label).toBe("Open");
});

test("the cursor moves by entries and stops at both ends", () => {
  const state = labState();
  let list = openList(LAB, state, "filters");
  const items = listItems(LAB, state, list);
  const at = () => listCursor(items, list)?.label;
  list = moveList(items, list, 1);
  expect(at()).toBe("Borealis");
  list = moveList(items, list, -100);
  expect(at()).toBe("Clear all filters");
  list = moveList(items, list, 100);
  expect(at()).toBe("image");
});

test("the metric list names every metric with values and sorts by the chosen one", () => {
  const state = labState({ selectedId: "bravo" });
  const list = openList(LAB, state, "metrics");
  const items = listItems(LAB, state, list);
  expect(items.map((item) => item.label)).toEqual([
    "Intelligence ↓",
    "Price /M",
    "Speed t/s",
    "First token",
    "Cost per task",
    "Input cost",
    "Output cost",
    "Speed p5",
    "Speed p25",
    "Speed median",
    "Speed p75",
    "Speed p95",
  ]);
  // The notes show the values of the selected row.
  expect(items.map((item) => item.note).slice(0, 5)).toEqual([
    "50",
    "$2.00",
    "150",
    "2.0s",
    "$4.00",
  ]);
  expect(listCursor(items, list)?.label).toBe("Intelligence ↓");
  expect(items.every((item) => item.closes)).toBe(true);
  const cost = choose(state, "metrics", "Cost per task");
  expect([cost.sort, cost.ascending, cost.selectedId]).toEqual(["cost", true, "bravo"]);
  // The chosen metric again reverses its order.
  expect(choose(cost, "metrics", "Cost per task").ascending).toBe(false);
});

test("the category list shows the overall rows and each category with its size", () => {
  const state = labState({ slices: SLICES, slice: "news" });
  const list = openList(LAB, state, "categories");
  expect(shown(state, list)).toEqual(["Overall 5", "News 2", "Stories 0"]);
  expect(listCursor(listItems(LAB, state, list), list)?.label).toBe("News");
  expect(choose(state, "categories", "Stories").slice).toBe("story");
  expect(choose(state, "categories", "Overall").slice).toBeUndefined();
});

test("the panel fits its size, marks the values and keeps the cursor on screen", () => {
  const state = choose(labState(), "filters", "Open");
  const text = (list: ListPanel, width: number, height: number) =>
    listView(LAB, state, list, width, height).lines.map((line) =>
      line.map((part) => part.text).join(""),
    );
  let list = openList(LAB, state, "filters");
  const lines = text(list, 36, 20);
  expect(lines[0]?.trimEnd()).toBe(" / ▏Type to find a value");
  expect(lines.join("\n")).toContain("[x] Open");
  expect(lines.join("\n")).toContain("[ ] Closed");
  expect(lines.join("\n")).toContain(" Weights");
  for (const height of [3, 5, 20]) {
    list = openList(LAB, state, "filters");
    for (let step = 0; step < 12; step++) {
      const { lines, hits } = listView(LAB, state, list, 36, height);
      const output = lines.map((line) => line.map((part) => part.text).join(""));
      expect(output).toHaveLength(height);
      expect(output.every((line) => Bun.stringWidth(line) <= 36)).toBe(true);
      expect(output.filter((line) => line.startsWith("▌"))).toHaveLength(1);
      for (const hit of hits.filter((hit) => hit.action.type === "pick")) {
        const item = listItems(LAB, state, list).find(
          (entry) => hit.action.type === "pick" && entry.id === hit.action.id,
        );
        expect(output[hit.y]).toContain(item?.label ?? "?");
      }
      list = moveList(listItems(LAB, state, list), list, 1);
    }
  }
  const none = text(searchList(LAB, state, list, "zzz"), 80, 10);
  expect(none[1]).toContain("No values match “zzz”");
});

test("a scrollbar shows only when the list does not fit", () => {
  const state = labState();
  const list = openList(LAB, state, "filters");
  const bar = (height: number) =>
    listView(LAB, state, list, 60, height).hits.filter((hit) => hit.action.type === "panel").length;
  expect([bar(30), bar(8)]).toEqual([0, 7]);
});

const NONE = {
  escape: false,
  return: false,
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageUp: false,
  pageDown: false,
  home: false,
  end: false,
  backspace: false,
  delete: false,
  ctrl: false,
  meta: false,
  tab: false,
};

test("keys search, move, choose and close an open list", () => {
  const state = labState();
  const press = (list: ListPanel, input: string, key: Partial<typeof NONE> = {}) =>
    listKey(LAB, state, list, input, { ...NONE, ...key }, 3);
  const under = (result: { list?: ListPanel }) =>
    result.list && listCursor(listItems(LAB, state, result.list), result.list)?.label;
  const list = openList(LAB, state, "filters");
  expect(under(press(list, "", { downArrow: true }))).toBe("Borealis");
  expect(under(press(list, "", { pageDown: true }))).toBe("Closed");
  expect(under(press(list, "", { end: true }))).toBe("image");
  expect(under(press(list, "", { home: true }))).toBe("Clear all filters");
  expect(press(list, " ").item?.label).toBe("Acme");
  // Only the filters take Space: the names in the other lists have several words.
  for (const kind of ["metrics", "categories"] as const) {
    const spaced = press(openList(LAB, state, kind), " ");
    expect([spaced.list?.query, spaced.item]).toEqual([" ", undefined]);
  }
  expect(press(list, "", { return: true }).item?.label).toBe("Acme");
  // Letters are text, also ones that are keys elsewhere, and Enter can come with them.
  const typed = press(list, "q").list;
  expect(typed?.query).toBe("q");
  expect(press(list, "open\r")).toMatchObject({ list: { query: "open" }, item: { label: "Open" } });
  expect(press(typed ?? list, "", { backspace: true }).list?.query).toBe("");
  expect(press(typed ?? list, "u", { ctrl: true }).list?.query).toBe("");
  expect(press(typed ?? list, "", { escape: true }).list?.query).toBe("");
  expect(press(list, "", { escape: true }).list).toBeUndefined();
  // Ctrl, Alt and Tab type nothing.
  for (const result of [press(list, "v", { ctrl: true }), press(list, "v", { meta: true })])
    expect(result).toEqual({ list });
  expect(press(list, "\t", { tab: true })).toEqual({ list });
});

test("a click picks an entry, and the scrollbar seeks in the list", () => {
  const state = labState();
  const list = openList(LAB, state, "filters");
  const items = listItems(LAB, state, list);
  const open = items.find((item) => item.label === "Open");
  const picked = pickEntry(LAB, state, list, open?.id ?? "");
  expect([picked.item?.label, picked.list?.cursor]).toEqual(["Open", open?.id]);
  expect(pickEntry(LAB, state, list, "gone")).toEqual({ list, item: undefined });
  const at = (ratio: number) => {
    const next = seekList(LAB, state, list, ratio);
    return listCursor(items, next)?.label;
  };
  expect([at(0), at(1)]).toEqual(["Clear all filters", "image"]);
});
