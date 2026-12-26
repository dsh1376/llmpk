import { expect, test } from "bun:test";
import type { History } from "../../src/model.ts";
import { historyChart } from "../../src/tui/historychart.ts";
import { availableViews, stepDay } from "../../src/tui/views.ts";
import { LAB, labRow, labState } from "./lab.ts";

const day = (date: number, value: number) => ({ time: Date.UTC(2026, 11, date), value });
const BOARD = { ...LAB, history: { metric: "speed", source: "page" as const } };
const history: History = {
  series: {
    "atlas-max": [day(1, 80), day(2, 90), day(4, 85)],
    bravo: [day(1, 150), day(4, 160)],
    cedar: [day(3, 1000)],
  },
};
const text = (view: ReturnType<typeof historyChart>) =>
  view.lines.map((line) => line.map((part) => part.text).join(""));

test("the view is offered only for rows with samples, or when it loads them itself", () => {
  const views = (board: typeof LAB, change = {}) => availableViews(board, labState(change));
  expect(views(BOARD, { history })).toContain("history");
  expect(views(BOARD)).not.toContain("history");
  expect(views(BOARD, { history: { series: { other: [day(1, 1)] } } })).not.toContain("history");
  expect(views({ ...LAB, history: { metric: "speed", source: "models" } })).toContain("history");
  expect(views(LAB, { history })).not.toContain("history");
});

test("the chart draws a line for each row with samples and names the open day", () => {
  const view = historyChart(BOARD, labState({ history }), 100, 20);
  const lines = text(view);
  expect(lines).toHaveLength(20);
  expect(lines[0]).toContain("Speed t/s");
  expect(lines[0]).toContain("3 of 5 rows");
  for (const name of ["Atlas max", "Bravo", "Cedar"])
    expect(lines.some((line) => line.includes(name))).toBe(true);
  expect(lines.some((line) => line.includes("Delta"))).toBe(false);
  expect(view.status).toBe("Atlas (max) · Speed t/s 85 · 2026-12-04");
});

test("each line has its newest value, its model and its mode, without a crosshair", () => {
  const rows = [
    { ...labRow({ id: "one", name: "x", creator: "Acme", intelligence: 9, price: 1 }) },
    { ...labRow({ id: "two", name: "y", creator: "Acme", intelligence: 8, price: 1 }) },
  ].map((row, i) => ({
    ...row,
    name: `Atlas Large (${i ? "low" : "max"}, Default Fallback)`,
    model: "Atlas Large",
    mode: i ? "low" : "max",
  }));
  const series = { one: [day(1, 70), day(2, 80)], two: [day(1, 40), day(2, 50)] };
  const draw = (width: number) =>
    text(historyChart(BOARD, labState({ rows, history: { series } }), width, 20)).join("\n");
  expect(draw(120)).toContain("80 Atlas Large max");
  expect(draw(120)).toContain("50 Atlas Large low");
  expect(draw(120)).not.toMatch(/[╌╎]/);
  // A narrow chart gives up the value before a part of the name.
  expect(draw(60)).toContain("Atlas Large max");
  expect(draw(60)).not.toContain("80 Atlas");
});

test("marked rows replace the leading rows, and the scale fits the drawn lines", () => {
  const view = historyChart(BOARD, labState({ history, marked: ["bravo"] }), 100, 20);
  const shown = text(view).join("\n");
  expect(shown).toContain("Bravo");
  expect(shown).toContain("Atlas max");
  expect(shown).not.toContain("Cedar");
  expect(shown).not.toContain("1000");
  expect(shown).toContain("◆");
});

test("without marks the chart has the first eight rows and the selected one", () => {
  const rows = Array.from({ length: 12 }, (_, i) =>
    labRow({ id: `m${i}`, name: `Model-${i}.`, creator: "Acme", intelligence: 90 - i, price: 1 }),
  );
  const series = Object.fromEntries(rows.map((row, i) => [row.id, [day(1, i), day(2, i + 1)]]));
  const state = labState({ rows, history: { series }, selectedId: "m11" });
  const shown = text(historyChart(BOARD, state, 120, 40)).join("\n");
  const names = rows.filter((row) => shown.includes(row.name)).map((row) => row.id);
  expect(names).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m11"]);
});

test("a click on a line name selects its row", () => {
  const state = labState({ history });
  const { hits } = historyChart(BOARD, state, 100, 20);
  const places = hits.flatMap(({ action }) => (action.type === "row" ? [action.index] : []));
  // Bravo is the second row by intelligence, and Cedar the third.
  expect(new Set(places)).toEqual(new Set([0, 1, 2]));
  expect(hits.every(({ action }) => action.type === "row")).toBe(true);
});

test("days step over the samples of the selected row and stop at both ends", () => {
  let state = labState({ history });
  const step = (delta: number) => {
    state = stepDay(state, delta);
    return state.day;
  };
  expect(step(-1)).toBe(Date.UTC(2026, 11, 2));
  expect(step(-1)).toBe(Date.UTC(2026, 11, 1));
  expect(step(-1)).toBe(Date.UTC(2026, 11, 1));
  // Another row opens its last day before the chosen one, or its first.
  expect(historyChart(BOARD, { ...state, selectedId: "cedar" }, 100, 20).status).toContain(
    "2026-12-03",
  );
  step(1);
  expect(step(1)).toBeUndefined();
  expect(step(1)).toBeUndefined();
});

test("a chart without samples says why and is no chart to save", () => {
  const draw = (change = {}) => historyChart(BOARD, labState(change), 80, 10);
  expect(text(draw()).join("")).toContain("Loading history…");
  expect(text(draw({ historyError: "HTTP 500" })).join("")).toContain("No history: HTTP 500");
  const none = draw({ history: { series: {} } });
  expect(text(none).join("")).toContain("No Speed t/s history for these rows");
  expect(none.status).toBeUndefined();
  expect(draw({ history, selectedId: "delta" }).status).toBe("Delta · no Speed t/s history");
});

test("every supported size keeps its lines inside", () => {
  for (const [width, height] of [
    [36, 5],
    [60, 12],
    [200, 50],
  ] as const)
    for (const line of text(historyChart(BOARD, labState({ history }), width, height)))
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width);
});
