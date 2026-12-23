import { afterAll, beforeAll, expect, test } from "bun:test";
import { col, type Row } from "../../src/model.ts";
import { comparedRows, compareView, MARK_LIMIT, toggleMark } from "../../src/tui/compare.ts";
import type { BoardState } from "../../src/tui/state.ts";
import type { Line } from "../../src/tui/text.ts";
import { addLab, LAB, LAB_ROWS, labRow, labState, SLICES } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const textOf = (lines: Line[]) => lines.map((line) => line.map((part) => part.text).join(""));
const [MAX, , BRAVO, CEDAR, DELTA] = LAB_ROWS as [Row, Row, Row, Row, Row];
const view = (rows: Row[], width = 100, from = 0) => {
  const comparison = compareView(LAB, rows, width, from);
  return { ...comparison, head: textOf(comparison.head), body: textOf(comparison.body) };
};
/** The body line of `label`, which its column pads with two spaces at least. */
const line = (body: string[], label: string) =>
  body.find((text) => text.startsWith(`${label}  `)) ?? "";

const ids = (state: BoardState) => {
  const compared = comparedRows(state);
  return typeof compared === "string" ? compared : compared.rows.map((row) => row.id);
};

test("Space marks rows in order, unmarks them, and stops at the limit", () => {
  let state = labState();
  for (const id of ["bravo", "cedar", "bravo"]) {
    const next = toggleMark({ ...state, selectedId: id });
    state = next.state ?? state;
  }
  expect(state.marked).toEqual(["cedar"]);
  const marks = Array.from({ length: MARK_LIMIT }, (_, i) => `m${i}`);
  const full = labState({ marked: marks });
  const refused = toggleMark(full);
  expect(refused.state).toBeUndefined();
  expect(refused.notice).toContain("6 rows");
  // A mark can still go away.
  expect(toggleMark({ ...full, marked: [...marks.slice(1), "atlas-max"] }).state).toEqual(
    expect.objectContaining({ marked: marks.slice(1) }),
  );
});

test("marked rows compare in the order of their marks, also those that a filter hides", () => {
  const marked = labState({ marked: ["cedar", "atlas-max"], traits: { weights: ["Closed"] } });
  expect(ids(marked)).toEqual(["cedar", "atlas-max"]);
  const elsewhere = comparedRows({ ...marked, slices: SLICES, slice: "news" });
  expect(elsewhere).toBe("Only 1 marked row is in this category: mark another with Space");
  const partial = comparedRows(
    labState({ marked: ["bravo", "cedar", "delta"], slices: SLICES, slice: "news" }),
  );
  expect(typeof partial === "string" ? partial : partial.missing).toBe(1);
});

test("with no or one mark, the selected row compares with the first or the marked one", () => {
  expect(ids(labState({ selectedId: "bravo" }))).toEqual(["atlas-max", "bravo"]);
  expect(ids(labState())).toBe("Mark rows with Space, or select another row than the first");
  expect(ids(labState({ marked: ["cedar"], selectedId: "bravo" }))).toEqual(["cedar", "bravo"]);
  expect(ids(labState({ marked: ["cedar"], selectedId: "cedar" }))).toEqual(["atlas-max", "cedar"]);
  expect(ids(labState({ marked: ["atlas-max"], selectedId: "atlas-max" }))).toBe(
    "Mark a second row with Space, or select another one",
  );
});

test("metrics are lines, models are columns, and each line shows its best and differences", () => {
  const { head, body } = view([MAX, BRAVO, CEDAR]);
  expect(head.join("\n")).toMatch(/Atlas max\s+Bravo\s+Cedar/);
  expect(line(body, "Intelligence")).toMatch(/^Intelligence\s+60 ★\s+50\s+-10\s+45\s+-15/);
  // A lower price is better, and a missing value is a dash without a difference.
  expect(line(body, "Price /M")).toMatch(/\$9\.00\s+\$2\.00 ★ -\$7\.00\s+-\s*$/);
  expect(line(body, "Speed t/s")).toMatch(/80\s+150 ★ \+70\s+120\s+\+40/);
  expect(line(body, "First token")).toMatch(/3\.0s\s+2\.0s ★ -1\.0s\s+2\.0s ★ -1\.0s/);
  // Columns and extra metrics with values, and none without any.
  expect(line(body, "Cost per task")).not.toBe("");
  expect(line(body, "Speed p95")).not.toBe("");
  expect(body.join("\n")).not.toContain("Unused");
  expect(line(body, "Creator")).toMatch(/Acme\s+Borealis\s+Cirrus/);
  expect(line(body, "Released")).toContain("2026-09-01");
  expect(line(body, "Weights")).toMatch(/Closed\s+Open\s+Open/);
  expect(line(body, "Size")).toMatch(/Large\s+Small\s+Large/);
  expect(line(body, "Input")).toMatch(/text, image\s+text\s+text/);
  // The provider is the creator, so it does not show twice, and each fact shows once.
  expect(line(body, "Provider")).toBe("");
  expect(body.filter((text) => text.startsWith("Weights"))).toHaveLength(1);
});

test("equal values, intervals and dates have no best mark", () => {
  const board = {
    ...LAB,
    columns: [
      col("intelligence", "Intelligence"),
      col("interval", "95% interval", "interval", true),
      col("day", "Day", "day"),
    ],
    extra: [],
  };
  const rows = [1, 2].map((i) =>
    labRow({ id: `${i}`, name: `R${i}`, creator: "Lab", intelligence: 5, price: 1 }),
  );
  rows.forEach((row, i) => {
    row.metrics = { intelligence: 5, interval: 10 + i, day: Date.UTC(2026, 0, 1 + i) };
  });
  const lines = textOf(compareView(board, rows, 100, 0).body);
  expect(line(lines, "Intelligence")).not.toContain("★");
  expect(line(lines, "Intelligence")).toContain("=");
  expect(line(lines, "95% interval")).toMatch(/±10\s+±11\s*$/);
  expect(line(lines, "Day")).not.toMatch(/[★+=]/);
});

test("models that do not fit page with a first column that stays", () => {
  const rows = [MAX, BRAVO, CEDAR, DELTA];
  const first = view(rows, 36);
  expect(first.maxFrom).toBe(2);
  expect(first.head.join("\n")).toContain("‹ 2/4 ›");
  expect(first.head.join("\n")).toContain("Bravo");
  expect(first.head.join("\n")).not.toContain("Cedar");
  const last = view(rows, 36, 9);
  expect(last.head.join("\n")).toContain("‹ 4/4 ›");
  expect(last.head.join("\n")).toMatch(/Atlas[\s\S]*Delta/);
  // Paging has click targets on the arrows.
  const pages = first.hits.map((hit) => [hit.action.type, first.head[hit.y]?.[hit.x]]);
  expect(pages).toEqual([
    ["page", "‹"],
    ["page", "›"],
  ]);
  for (const width of [33, 36, 47, 60, 77, 100, 157])
    for (const from of [0, 1, 2, 3]) {
      const { head, body } = view(rows, width, from);
      expect([...head, ...body].every((text) => Bun.stringWidth(text) <= width)).toBe(true);
      expect([...head, ...body].join("\n")).not.toMatch(/undefined|NaN/);
    }
});

test("a narrow comparison puts each difference under its value", () => {
  const dear = { ...BRAVO, metrics: { ...BRAVO.metrics, price: 12_345.6 } };
  // A 36-column terminal has 33 cells of text.
  const { body, head } = view([MAX, dear], 33);
  const at = body.findIndex((text) => text.startsWith("Intel"));
  expect(body[at]).toMatch(/60 ★\s+50\s*$/);
  expect(body[at + 1]?.trim()).toBe("-10");
  expect(head[0]).toContain("Atlas");
  // With room, the difference is beside its value.
  expect(view([MAX, dear], 60).body[0]).toMatch(/60 ★\s+50\s+-10/);
});

test("a metric without a better end has no best value, and a fact does not repeat a metric", () => {
  const board = {
    ...LAB,
    columns: [
      col("size", "Parameters", "number", null),
      col("released", "Release date", "day", null, 10, { short: "Released" }),
    ],
    extra: [],
  };
  const row = (id: string, size: number): Row => ({
    ...labRow({ id, name: id, creator: "Acme", intelligence: 1, price: 1 }),
    metrics: { size, released: Date.UTC(2026, 8, 1) },
  });
  const { body } = compareView(board, [row("a", 10), row("b", 20)], 80, 0);
  const lines = textOf(body);
  expect(line(lines, "Parameters")).toContain("+10");
  expect(line(lines, "Parameters")).not.toContain("★");
  expect(line(lines, "Release date")).toContain("2026-09-01");
  expect(line(lines, "Released")).toBe("");
});
