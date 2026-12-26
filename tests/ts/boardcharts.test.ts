import { describe, expect, test } from "bun:test";
import { boardById } from "../../src/directory.ts";
import { type Board, col, type Row } from "../../src/model.ts";
import {
  type BoardChart,
  rangeChart,
  scatterChart,
  stackChart,
} from "../../src/tui/boardcharts.ts";
import { widthOf } from "../../src/tui/layout.ts";
import { type BoardState, initialState, rowsFor } from "../../src/tui/state.ts";
import type { Part } from "../../src/tui/text.ts";

const DAY = 86_400_000;
const RED = "#ff0000";
const board: Board = {
  ...(boardById("aa/vials-aa") as Board),
  nameLabel: "Model",
  columns: [
    col("score", "Score"),
    col("cost", "Cost", "money", true),
    col("total", "Total spend", "money", true),
    col("median", "Median turns", "number", true),
  ],
  extra: [
    col("released", "Released", "day"),
    col("rate", "Pass rate", "percent"),
    col("tokens", "Tokens", "tokens", true),
    col("time", "Time", "duration", true),
    col("elo", "Elo", "elo"),
    col("input", "Input", "money", true),
    col("output", "Output", "money", true),
    col("low", "Turns P5", "number", true),
    col("q1", "Turns P25", "number", true),
    col("q3", "Turns P75", "number", true),
    col("high", "Turns P95", "number", true),
  ],
  axes: ["cost", "released"],
  stacks: [
    {
      key: "spend",
      label: "Spend",
      total: "total",
      parts: [
        { key: "input", label: "Input" },
        { key: "output", label: "Output" },
      ],
    },
  ],
  ranges: [{ key: "turns", label: "Turns", keys: ["low", "q1", "median", "q3", "high"] }],
};

const row = (name: string, metrics: Row["metrics"], change: Partial<Row> = {}): Row => ({
  id: name,
  name,
  provider: "Lab",
  metrics,
  fields: {},
  ...change,
});
const stateWith = (rows: Row[], change: Partial<BoardState> = {}): BoardState => ({
  ...initialState(board),
  rows,
  loading: false,
  ...change,
});

type Cell = Part & { char: string };
const textOf = (chart: BoardChart) =>
  chart.lines.map((line) => line.map((part) => part.text).join(""));
/** One entry for each terminal cell. A wide character fills two. */
const cellsOf = (chart: BoardChart, y: number): Cell[] =>
  (chart.lines[y] ?? []).flatMap((part) =>
    [...part.text].flatMap((char) =>
      Array.from({ length: Bun.stringWidth(char) }, () => ({ ...part, char })),
    ),
  );
const slice = (chart: BoardChart, y: number, x: number, width: number) =>
  cellsOf(chart, y)
    .slice(x, x + width)
    .map((cell) => cell.char)
    .join("");
const indexOf = (hit: BoardChart["hits"][number]) =>
  hit.action.type === "row" ? hit.action.index : undefined;
const rowHits = (chart: BoardChart) => chart.hits.filter((hit) => hit.action.type === "row");
/** The row under a cell. Later targets cover earlier ones. */
const rowAt = (chart: BoardChart, x: number, y: number) => {
  const hit = chart.hits.findLast((h) => h.y === y && x >= h.x && x < h.x + h.width);
  return hit && indexOf(hit);
};

const GLYPH = /[•●▲■○△□▼×*▽✚◆◈]/;
/** The mark of a row in the scatter chart. */
function markOf(chart: BoardChart, index: number) {
  for (const hit of rowHits(chart)) {
    if (indexOf(hit) !== index) continue;
    const cells = cellsOf(chart, hit.y);
    for (let x = hit.x; x < hit.x + hit.width; x++) {
      const cell = cells[x];
      if (cell && GLYPH.test(cell.char)) return { ...cell, x, y: hit.y };
    }
  }
}
const nameOf = (state: BoardState, index: number) => rowsFor(state)[index]?.name ?? "";
const markByName = (chart: BoardChart, state: BoardState, name: string) => {
  const index = rowsFor(state).findIndex((item) => item.name === name);
  const mark = markOf(chart, index);
  if (!mark) throw new Error(`no mark for ${name}`);
  return mark;
};
type Mark = ReturnType<typeof markByName>;
const marksByName = (chart: BoardChart, state: BoardState, names: [string, string, string]) =>
  names.map((name) => markByName(chart, state, name)) as [Mark, Mark, Mark];
const isBraille = (char = "") => char > "⠀" && char <= "⣿";
const brailleIn = (chart: BoardChart, color?: string) =>
  chart.lines.some((line) =>
    line.some(
      (part) => (color === undefined || part.color === color) && [...part.text].some(isBraille),
    ),
  );

/** A small seeded generator, so that failures repeat. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

describe("scatter", () => {
  const three = [
    row("a", { score: 10, cost: 1 }),
    row("b", { score: 20, cost: 10 }),
    row("c", { score: 30, cost: 100 }),
  ];
  const plain = { noLabels: true, noFrontier: true };

  test("a log axis puts equal ratios, and a linear axis equal steps, at equal distances", () => {
    const state = stateWith(three, plain);
    const log = scatterChart(board, state, 100, 24);
    const [a, b, c] = marksByName(log, state, ["a", "b", "c"]);
    expect(textOf(log).join("\n")).toContain("log scale");
    expect(Math.abs(b.x - a.x - (c.x - b.x))).toBeLessThanOrEqual(1);
    // Better scores are higher, in equal steps.
    expect(a.y).toBeGreaterThan(b.y);
    expect(Math.abs(a.y - b.y - (b.y - c.y))).toBeLessThanOrEqual(1);

    const linearState = stateWith(three, { ...plain, linear: true });
    const linear = scatterChart(board, linearState, 100, 24);
    const [d, e, f] = marksByName(linear, linearState, ["a", "b", "c"]);
    expect(textOf(linear).join("\n")).not.toContain("log scale");
    expect((f.x - e.x) / (e.x - d.x)).toBeGreaterThan(7);
  });

  test("starts with a log axis for amounts only, and `linear` overrides it", () => {
    for (const [format, log] of [
      ["money", true],
      ["tokens", true],
      ["duration", true],
      ["number", false],
      ["ratio", false],
    ] as const) {
      const columns = board.columns.map((c) => (c.key === "cost" ? { ...c, format } : c));
      const drawn = (linear?: boolean) =>
        textOf(scatterChart({ ...board, columns }, stateWith(three, { ...plain, linear }), 100, 24))
          .join("\n")
          .includes("log scale");
      expect([format, drawn(), drawn(false), drawn(true)]).toEqual([format, log, true, false]);
    }
  });

  test("draws a linear axis for a date, a percentage and a number at or below zero", () => {
    const dated = [
      row("a", { score: 1, released: 0 }),
      row("b", { score: 2, released: 100 * DAY }),
    ];
    const rated = [row("a", { score: 1, rate: 0.1 }), row("b", { score: 2, rate: 0.9 })];
    const turns = [row("a", { score: 1, median: 10 }), row("b", { score: 2, median: 0 })];
    for (const [rows, xKey] of [
      [dated, "released"],
      [rated, "rate"],
      [turns, "median"],
    ] as const) {
      const state = stateWith(rows, { ...plain, xKey });
      const chart = scatterChart(board, state, 80, 20);
      expect(textOf(chart).join("\n")).not.toContain("log scale");
      expect(markByName(chart, state, "b")).toBeDefined();
    }
  });

  test.each([
    ["cost", "Cost", "$0.00"],
    ["tokens", "Tokens", "0"],
    ["time", "Time", "0.00s"],
  ] as const)(
    "leaves %s of zero out of the log axis and its scales, until the axis is linear",
    (xKey, label, nothing) => {
      const over = (name: string, score: number, value: number) =>
        row(name, { score, [xKey]: value });
      const paid = [over("a", 10, 1), over("b", 20, 10), over("c", 30, 100)];
      const rows = [...paid, over("free", 50, 0), over("gift", 40, 0), row("blank", { score: 5 })];
      const state = stateWith(rows, { noLabels: true, xKey, selectedId: "free" });
      const indexFor = (name: string) => rowsFor(state).findIndex((item) => item.name === name);
      const chart = scatterChart(board, state, 100, 24);
      expect(textOf(chart).join("\n")).toContain("log scale");
      expect(textOf(chart)[0]).toContain(`1 row has no ${label}, 2 have ${label} 0`);
      for (const name of ["free", "gift"]) expect(markOf(chart, indexFor(name))).toBeUndefined();
      // The other rows stand where they would without the ones left out.
      const alone = stateWith(paid, { noLabels: true, xKey, selectedId: "a" });
      const bare = scatterChart(board, alone, 100, 24);
      for (const name of ["a", "b", "c"]) {
        const { x, y } = markByName(bare, alone, name);
        expect(markByName(chart, state, name)).toMatchObject({ x, y });
      }
      expect(chart.status).toBe(`free · Score 50 · ${label} ${nothing} · not on the log axis`);

      const linear = scatterChart(board, { ...state, linear: true }, 100, 24);
      expect(textOf(linear).join("\n")).not.toContain("log scale");
      expect(textOf(linear)[0]).toContain(`1 row has no ${label}`);
      expect(textOf(linear)[0]).not.toContain(`${label} 0`);
      for (const name of ["free", "gift"]) expect(markOf(linear, indexFor(name))).toBeDefined();
      expect(linear.status).toBe(`free · Score 50 · ${label} ${nothing} · on the Pareto line`);
    },
  );

  test("keeps a linear axis without an amount above zero, also after a filter", () => {
    const none = stateWith(
      [row("a", { score: 1, cost: 0 }), row("b", { score: 2, cost: 0 })],
      plain,
    );
    const chart = scatterChart(board, none, 80, 20);
    expect(textOf(chart).join("\n")).not.toContain("log scale");
    expect(textOf(chart)[0]).not.toContain(" row");
    for (const name of ["a", "b"]) expect(markByName(chart, none, name)).toBeDefined();
    const some = stateWith([...three, row("free", { score: 5, cost: 0 })], {
      ...plain,
      filter: "free",
    });
    const filtered = scatterChart(board, some, 80, 20);
    expect(textOf(filtered).join("\n")).not.toContain("log scale");
    expect(markByName(filtered, some, "free")).toBeDefined();
  });

  test('says "0 or less" when a value that is left out is negative', () => {
    const rows = [...three, row("owed", { score: 5, cost: -1 })];
    const chart = scatterChart(board, stateWith(rows, plain), 100, 20);
    expect(textOf(chart)[0]).toContain("1 row has Cost 0 or less");
  });

  test("shortens the note, and then the Y title, before the note loses a count", () => {
    const rows = [
      ...three,
      ...Array.from({ length: 31 }, (_, i) => row(`blank${i}`, { score: 1 })),
      ...Array.from({ length: 8 }, (_, i) => row(`free${i}`, { score: 1, cost: 0 })),
    ];
    for (const item of rows) item.metrics.median = 1;
    const title = (width: number, change: Partial<BoardState> = {}, other = board) =>
      textOf(scatterChart(other, stateWith(rows, { ...plain, ...change }), width, 20))[0] ?? "";
    expect(title(80)).toContain("31 rows have no Cost, 8 have Cost 0");
    expect(title(36)).toContain("31 no Cost, 8 at 0");
    // A lower-is-better Y gives up its direction before the note gives up a count.
    const lower = { sort: "median", xKey: "cost" };
    for (let width = 36; width <= 60; width++) {
      expect(title(width, lower)).toMatch(/^ Median turns.* 31 [^…]*, 8 [^…]*$/);
      expect(title(width, lower)).not.toContain("…");
    }
    expect(title(36, lower)).not.toContain("lower is better");
    expect(title(80, lower)).toContain("Median turns (lower is better)");
    // Beside a long label only the sum fits.
    const label = "A metric with a very long name indeed";
    const long = { ...board, columns: [...board.columns, col("long", label, "number", true)] };
    for (const item of rows) item.metrics.long = 1;
    expect(title(36, { sort: "long", xKey: "cost" }, long)).toMatch(/^ A metric.*… +39 not shown$/);
  });

  test("takes the Pareto set from the rows that the axis shows", () => {
    const next = random(13);
    const rows = Array.from({ length: 60 }, (_, i) =>
      row(`r${i}`, {
        score: Math.round(next() * 1000),
        cost: next() < 0.2 ? 0 : 1 + Math.round(next() * 900),
      }),
    );
    expect(rows.filter((item) => item.metrics.cost === 0).length).toBeGreaterThan(5);
    for (const linear of [false, true]) {
      const state = stateWith(rows, { noLabels: true, linear, selectedId: "r0" });
      const chart = scatterChart(board, state, 220, 70);
      const list = rowsFor(state);
      const shown = list.filter((item) => linear || (item.metrics.cost as number) > 0);
      const member = (item: Row) =>
        !shown.some((other) => {
          const [a, b] = [-(other.metrics.cost as number), other.metrics.score as number];
          const [c, d] = [-(item.metrics.cost as number), item.metrics.score as number];
          return a >= c && b >= d && (a > c || b > d);
        });
      for (const [index, item] of list.entries()) {
        if (item.id === "r0") continue;
        const mark = markOf(chart, index);
        if (!shown.includes(item)) expect(`${item.id} ${mark?.char}`).toBe(`${item.id} undefined`);
        else if (member(item)) expect(`${item.id} ${Boolean(mark?.bold)}`).toBe(`${item.id} true`);
        else if (mark) expect(`${item.id} ${Boolean(mark.bold)}`).toBe(`${item.id} false`);
      }
    }
  });

  test.each([
    ["cost", [1, 40], /\$\d/],
    ["tokens", [2e5, 9e6], /\d[kM]\b/],
    ["time", [4, 900], /\d[sm]\b/],
    ["rate", [0.2, 0.9], /\d%/],
    ["elo", [900, 1300], /\b1[012]00\b/],
    ["released", [Date.UTC(2023, 0, 1), Date.UTC(2026, 6, 1)], /\b202[456]\b/],
  ] as const)("writes the %s axis in its format", (xKey, [low, high], pattern) => {
    const rows = [row("a", { score: 1, [xKey]: low }), row("b", { score: 2, [xKey]: high })];
    const chart = scatterChart(board, stateWith(rows, { xKey, noLabels: true }), 80, 20);
    const ticks = textOf(chart).at(-2) as string;
    // The crosshair also writes a value, so a second match is a tick.
    expect(ticks.match(new RegExp(pattern, "g"))?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("labels both axes in the format of their metric", () => {
    const dated = [
      row("a", { score: 0.2, released: Date.UTC(2024, 0, 1) }),
      row("b", { score: 0.8, released: Date.UTC(2026, 6, 1) }),
    ];
    const over = scatterChart(board, stateWith(dated, { xKey: "released" }), 80, 20);
    expect(textOf(over).join("\n")).toMatch(/20\d\d/);
    const costs = scatterChart(board, stateWith(three), 80, 20);
    expect(textOf(costs).join("\n")).toContain("$10");
    expect(textOf(costs).join("\n")).toContain("Cost (lower is better, log scale)");
    const lower = scatterChart(board, stateWith(three, { sort: "cost", xKey: "score" }), 80, 20);
    expect(textOf(lower)[0]).toContain("Cost (lower is better)");
  });

  test("takes the X axis from the state, then from the board, then from any other metric", () => {
    const rows = [row("a", { score: 1, cost: 2, rate: 0.5, released: DAY })];
    const title = (change: Partial<BoardState>, other = board) =>
      textOf(scatterChart(other, stateWith(rows, change), 80, 20)).join("\n");
    expect(title({})).toContain("Cost (");
    expect(title({ xKey: "rate" })).toContain("Pass rate");
    expect(title({}, { ...board, axes: ["released"] })).toContain("Released");
    expect(title({ sort: "cost" })).toContain("Released");
    expect(title({}, { ...board, axes: [] })).toContain("Cost (");
  });

  test("shapes tell the selected, the marked and the other rows apart", () => {
    const rows = [...three, row("d", { score: 25, cost: 30 })];
    const state = stateWith(rows, { ...plain, selectedId: "a", marked: ["b"] });
    const chart = scatterChart(board, state, 80, 20);
    const glyph = (name: string) => markByName(chart, state, name).char;
    expect([glyph("a"), glyph("b"), glyph("c")]).toEqual(["✚", "◆", "●"]);
    const both = stateWith(rows, { ...plain, selectedId: "b", marked: ["b"] });
    expect(markByName(scatterChart(board, both, 80, 20), both, "b").char).toBe("◈");
  });

  test("marks carry the provider color", () => {
    const rows = three.map((item) => ({ ...item, color: RED }));
    const state = stateWith(rows, plain);
    expect(markByName(scatterChart(board, state, 80, 20), state, "a").color).toEqual({ dark: RED });
  });

  test("joins the modes of one model in the order of effort", () => {
    const rows = (
      [
        ["low", 1, 10, 20],
        ["medium", 2, 20, 40],
        ["high", 3, 40, 10],
      ] as const
    ).map(([mode, modeOrder, cost, score]) =>
      row(mode, { score, cost }, { model: "m", mode, modeOrder, color: RED }),
    );
    const state = stateWith(rows, { ...plain, linear: true });
    const chart = scatterChart(board, state, 100, 30);
    const [low, medium, high] = marksByName(chart, state, ["low", "medium", "high"]);
    const near = (a: typeof low, b: typeof low) => {
      const [x, y] = [Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)];
      return [-1, 0, 1].some((dy) =>
        [-1, 0, 1].some((dx) => isBraille(cellsOf(chart, y + dy)[x + dx]?.char)),
      );
    };
    expect([near(low, medium), near(medium, high), near(low, high)]).toEqual([true, true, false]);
  });

  test("leaves out rows without a value on an axis and says how many", () => {
    const rows = [...three, row("d", { score: 5, cost: null }), row("e", { score: 6 })];
    const state = stateWith(rows);
    const chart = scatterChart(board, state, 100, 20);
    expect(textOf(chart)[0]).toContain("2 rows have no Cost");
    for (const name of ["d", "e"]) {
      const index = rowsFor(state).findIndex((item) => item.name === name);
      expect(rowHits(chart).some((hit) => indexOf(hit) === index)).toBe(false);
    }
  });

  test.each([
    ["score", "cost"],
    ["cost", "score"],
  ] as const)("bolds the Pareto set of %s over %s, as a brute force search does", (sort, xKey) => {
    const next = random(7);
    const rows = Array.from({ length: 60 }, (_, i) =>
      row(`r${i}`, { score: Math.round(next() * 1000), cost: 1 + Math.round(next() * 900) }),
    );
    // Two rows on one spot, which is on the line, share their place.
    rows.push(row("top", { score: 2000, cost: 450 }), row("twin", { score: 2000, cost: 450 }));
    const state = stateWith(rows, {
      sort,
      xKey,
      ascending: false,
      noLabels: true,
      linear: true,
      selectedId: "r0",
    });
    const chart = scatterChart(board, state, 220, 70);
    const list = rowsFor(state);
    // A lower cost and a higher score are better, whatever the order of the list.
    const gain = (item: Row) =>
      [-(item.metrics.cost as number), item.metrics.score as number] as const;
    const member = (item: Row) =>
      !list.some((other) => {
        const [a, b] = gain(other);
        const [c, d] = gain(item);
        return a >= c && b >= d && (a > c || b > d);
      });
    let seen = 0;
    for (const [index, item] of list.entries()) {
      // The selected row has its own shape and is always bold.
      if (item.id === "r0") continue;
      const mark = markOf(chart, index);
      if (!mark) {
        const hidden = list.some((other) => other !== item && `${gain(other)}` === `${gain(item)}`);
        expect(`${item.id} ${member(item) && !hidden}`).toBe(`${item.id} false`);
        continue;
      }
      seen += 1;
      expect(`${item.id} ${Boolean(mark.bold)}`).toBe(`${item.id} ${member(item)}`);
    }
    expect(seen).toBeGreaterThan(50);
    expect(brailleIn(chart, "strong")).toBe(true);
    for (const selectedId of ["top", "twin"])
      expect(scatterChart(board, { ...state, selectedId }, 220, 70).status).toContain("Pareto");
  });

  test("draws no Pareto line when hidden, over a date or without a direction", () => {
    // A higher score costs more, so no row beats another.
    const rows = [
      row("a", { score: 1, cost: 1, released: 3 * DAY }),
      row("b", { score: 2, cost: 2, released: 2 * DAY }),
      row("c", { score: 3, cost: 3, released: DAY }),
    ];
    const lined = (change: Partial<BoardState>, other = board) =>
      brailleIn(
        scatterChart(other, stateWith(rows, { noLabels: true, ...change }), 80, 20),
        "strong",
      );
    expect(lined({})).toBe(true);
    expect(lined({ noFrontier: true })).toBe(false);
    expect(lined({ xKey: "released" })).toBe(false);
    const extra = [
      ...(board.extra ?? []),
      { key: "odd", label: "Odd", format: "number", width: 7 },
    ];
    const undirected = rows.map((item) => ({
      ...item,
      metrics: { ...item.metrics, odd: item.metrics.cost ?? 0 },
    }));
    const chart = scatterChart(
      { ...board, extra: extra as Board["extra"] },
      stateWith(undirected, { noLabels: true, xKey: "odd" }),
      80,
      20,
    );
    expect(brailleIn(chart, "strong")).toBe(false);
  });

  test("a click on a label or mark selects its row, and no chosen mark is covered", () => {
    const next = random(3);
    const rows = Array.from({ length: 80 }, (_, i) =>
      row(`model-${i}`, { score: Math.round(next() * 100), cost: 1 + next() * 100 }),
    );
    const state = stateWith(rows, { selectedId: "model-5", marked: ["model-9", "model-23"] });
    const chart = scatterChart(board, state, 120, 30);
    const named = (hit: BoardChart["hits"][number]) => nameOf(state, indexOf(hit) ?? -1);
    // A point takes three cells at most, so a wider target is a label.
    const labels = rowHits(chart).filter((hit) => hit.y > 0 && hit.width > 3);
    expect(labels.length).toBeGreaterThan(5);
    for (const hit of labels) {
      expect(slice(chart, hit.y, hit.x, hit.width)).toBe(named(hit));
      for (let x = hit.x; x < hit.x + hit.width; x++)
        expect(rowAt(chart, x, hit.y)).toBe(indexOf(hit) as number);
    }
    const chosen = ["model-5", "model-9", "model-23"];
    for (const name of chosen) expect(labels.map(named)).toContain(name);
    for (const [i, a] of labels.entries())
      for (const b of labels.slice(i + 1))
        if (a.y === b.y) expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
    // Marks disappear only under the label of a chosen row, and chosen marks never do.
    const bare = scatterChart(board, { ...state, noLabels: true }, 120, 30);
    expect(rowHits(bare).filter((hit) => hit.width > 3)).toEqual([]);
    for (const [index, item] of rowsFor(state).entries()) {
      const mark = markOf(bare, index);
      if (!mark) continue;
      const over = labels.find(
        (hit) => hit.y === mark.y && mark.x >= hit.x && mark.x < hit.x + hit.width,
      );
      if (!over) {
        expect(markOf(chart, index)).toMatchObject({ x: mark.x, y: mark.y });
        expect(rowAt(chart, mark.x, mark.y)).toBe(index);
      } else {
        expect(chosen).toContain(named(over));
        expect(chosen).not.toContain(item.name);
      }
    }
  });

  /** The labels of a chart, by the name of the row that a click on each selects. */
  const labelled = (chart: BoardChart, state: BoardState) =>
    new Map(
      rowHits(chart)
        .filter((hit) => hit.y > 0 && hit.width > 3)
        .map((hit) => [nameOf(state, indexOf(hit) ?? -1), hit]),
    );
  const variant = (mode: string, modeOrder: number, cost: number, score: number) =>
    row(
      `Claude Opus 5.6 (${mode}, Default Fallback)`,
      { score, cost },
      { model: "Claude Opus 5.6", mode, modeOrder },
    );
  const modes = [variant("low", 1, 1, 10), variant("xhigh", 2, 100, 30)];
  const [LOW, HIGH] = modes.map((item) => item.name) as [string, string];

  test.each([36, 120])(
    "names the mode of two chosen modes of one model, at %i columns",
    (width) => {
      const rows = [...modes, row("other", { score: 20, cost: 10 })];
      const state = stateWith(rows, { selectedId: HIGH, marked: [LOW] });
      const chart = scatterChart(board, state, width, 20);
      const labels = labelled(chart, state);
      const read = (name: string) => {
        const hit = labels.get(name);
        if (!hit) throw new Error(`no label for ${name}`);
        for (let x = hit.x; x < hit.x + hit.width; x++)
          expect(rowAt(chart, x, hit.y)).toBe(indexOf(hit) as number);
        return {
          text: slice(chart, hit.y, hit.x, hit.width),
          bg: cellsOf(chart, hit.y)[hit.x]?.bg,
        };
      };
      expect(read(LOW).text).toContain("(low)");
      expect(read(HIGH).text).toContain("(xhigh)");
      // Only the selected label stands out; the marked mode of the same model does not.
      expect([read(HIGH).bg, read(LOW).bg]).toEqual(["selected", undefined]);
    },
  );

  /** Eight models on the Pareto line or at the top, and 20 that nothing sets apart. */
  const field = [
    ...Array.from({ length: 8 }, (_, i) =>
      row(`lead-${i}`, { score: 50 + i * 6, cost: 2 ** i }, { color: "#22aa44" }),
    ),
    ...Array.from({ length: 20 }, (_, i) =>
      row(`rest-${i}`, { score: 5 + ((i * 7) % 40), cost: 3 + ((i * 11) % 60) }, { color: RED }),
    ),
  ];

  test("names and colors the models that stand out, and says how many are gray", () => {
    const state = stateWith(field, { selectedId: "lead-7" });
    const chart = scatterChart(board, state, 120, 30);
    const names = [...labelled(chart, state).keys()];
    expect(names.toSorted()).toEqual(Array.from({ length: 8 }, (_, i) => `lead-${i}`));
    for (const [index, item] of rowsFor(state).entries()) {
      const mark = markOf(chart, index);
      if (!mark || item.name === "lead-7") continue;
      const loud = item.name.startsWith("lead");
      expect(mark.color).toEqual(loud ? { dark: "#22aa44" } : "muted");
      if (!loud) expect(mark.char).toBe("•");
    }
    for (const width of [36, 80, 120])
      expect(textOf(scatterChart(board, state, width, 20))[0]).toMatch(/\b2\d gray/);
  });

  test.each([80, 120])(
    "the names at both ends of X stand beside those ends, at %i columns",
    (width) => {
      // One provider, as when only the shape tells the last point from the points around it.
      const like = (name: string, modes: [number, number][]) =>
        modes.map(([cost, score], i) =>
          row(
            `${name} ${i}`,
            { score, cost },
            { model: name, mode: `m${i}`, modeOrder: i, color: RED },
          ),
        );
      const rows = [
        ...like("Costly", [
          [20, 40],
          [60, 52],
          [300, 66],
        ]),
        ...like("Middle", [
          [10, 48],
          [40, 60],
          [90, 70],
        ]),
        ...like("Frugal", [
          [1, 20],
          [4, 30],
          [9, 34],
        ]),
        ...field.slice(8),
      ];
      const state = stateWith(rows, { selectedId: "Middle 2" });
      const chart = scatterChart(board, state, width, 30);
      for (const [name, end] of [
        ["Costly", "Costly 2"],
        ["Frugal", "Frugal 0"],
      ] as const) {
        const mark = markByName(chart, state, end);
        const y = textOf(chart).findIndex((line) => line.includes(name));
        const x = textOf(chart)[y]?.indexOf(name) ?? -1;
        expect(Math.abs(y - mark.y), name).toBeLessThanOrEqual(1);
        const gap = Math.max(x - mark.x, mark.x - (x + name.length - 1), 0);
        expect(gap, name).toBeLessThanOrEqual(2);
      }
    },
  );

  test("a selected or marked gray point gets its name and its shape", () => {
    const state = stateWith(field, { selectedId: "rest-3", marked: ["rest-8"] });
    for (const [width, height] of [
      [34, 5],
      [80, 20],
      [120, 30],
    ] as const) {
      const chart = scatterChart(board, state, width, height);
      const labels = labelled(chart, state);
      for (const name of ["rest-3", "rest-8"]) {
        const hit = labels.get(name);
        expect([name, hit && slice(chart, hit.y, hit.x, hit.width)]).toEqual([name, name]);
      }
      expect(markByName(chart, state, "rest-3").char).toBe("✚");
      expect(markByName(chart, state, "rest-8").char).toBe("◆");
    }
  });

  test("a model without a name has no line in its color", () => {
    const TEAL = "#118877";
    const modes = (name: string, color: string, at: [number, number][]) =>
      at.map(([cost, score], i) =>
        row(`${name} ${i}`, { score, cost }, { model: name, mode: `m${i}`, modeOrder: i, color }),
      );
    // Only the selected model has a name in so few rows.
    const rows = [
      ...modes("Costly", TEAL, [
        [20, 10],
        [60, 30],
        [300, 66],
      ]),
      ...field,
    ];
    const state = stateWith(rows, { selectedId: "lead-7" });
    const drawn = (width: number, height: number) => {
      const chart = scatterChart(board, state, width, height);
      const named = textOf(chart).some((line) => line.includes("Costly"));
      const inks = chart.lines
        .flat()
        .map(({ color }) => (typeof color === "object" ? color.dark : ""));
      return [named, inks.includes(TEAL)];
    };
    expect(drawn(120, 30)).toEqual([true, true]);
    // No other name has a clear place in so few rows.
    expect(drawn(36, 4)).toEqual([false, false]);
  });

  test("a click on a gray point selects its row", () => {
    const state = stateWith(field, { selectedId: "lead-7" });
    const chart = scatterChart(board, state, 120, 30);
    const gray = rowsFor(state).flatMap((item, index) => {
      const mark = item.name.startsWith("rest") ? markOf(chart, index) : undefined;
      return mark ? [{ index, mark }] : [];
    });
    expect(gray.length).toBeGreaterThan(15);
    for (const { index, mark } of gray) expect(rowAt(chart, mark.x, mark.y)).toBe(index);
  });

  test("names a model without its mode when only one of its modes is chosen", () => {
    const state = stateWith(modes, { selectedId: HIGH });
    const chart = scatterChart(board, state, 100, 20);
    const hit = labelled(chart, state).get(HIGH);
    expect(hit && slice(chart, hit.y, hit.x, hit.width)).toBe("Claude Opus 5.6");
  });

  test("uses the whole name when the model and mode of two chosen rows are the same", () => {
    const rows = [
      row("X (high)", { score: 10, cost: 1 }, { model: "X", mode: "high" }),
      row("X (high, Default Fallback)", { score: 30, cost: 100 }, { model: "X", mode: "high" }),
    ];
    const state = stateWith(rows, { marked: rows.map((item) => item.id) });
    const chart = scatterChart(board, state, 100, 20);
    const labels = labelled(chart, state);
    for (const { name } of rows) {
      const hit = labels.get(name);
      expect(hit && slice(chart, hit.y, hit.x, hit.width)).toBe(name);
    }
  });

  test("names no row whose point another row covers", () => {
    // Pairs on one spot: only one row of each shows there.
    const rows = Array.from({ length: 10 }, (_, i) =>
      row(`pair-${i}`, { score: Math.floor(i / 2) * 10, cost: 10 ** Math.floor(i / 2) }),
    );
    const chart = scatterChart(board, stateWith(rows, { noFrontier: true }), 100, 30);
    const labels = rowHits(chart).filter((hit) => hit.y > 0 && hit.width > 3);
    expect(labels.length).toBeGreaterThan(3);
    for (const hit of labels) expect(markOf(chart, indexOf(hit) as number)).toBeDefined();
  });

  test("labels of marked rows cover no marked point", () => {
    const next = random(9);
    const rows = Array.from({ length: 60 }, (_, i) =>
      row(`model-${i}`, { score: Math.round(next() * 100), cost: 1 + next() * 100 }),
    );
    const state = stateWith(rows, { marked: rows.map((item) => item.id) });
    const chart = scatterChart(board, state, 100, 24);
    expect(rowHits(chart).filter((hit) => hit.y > 0 && hit.width > 3).length).toBeGreaterThan(5);
    const bare = scatterChart(board, { ...state, noLabels: true }, 100, 24);
    for (const index of rows.keys()) {
      const mark = markOf(bare, index);
      if (mark) expect(markOf(chart, index)).toMatchObject({ x: mark.x, y: mark.y });
    }
  });

  test("a click on a mark or label selects the row that it covers", () => {
    const next = random(11);
    const rows = Array.from({ length: 30 }, (_, i) =>
      row(`r${i}`, { score: Math.round(next() * 100), cost: 1 + next() * 100 }),
    );
    for (const ascending of [false, true]) {
      const state = stateWith(rows, { ascending, noLabels: true });
      const chart = scatterChart(board, state, 140, 40);
      const marks = rowsFor(state).flatMap((item, index) => {
        const mark = markOf(chart, index);
        if (!mark) return [];
        expect(rowAt(chart, mark.x, mark.y)).toBe(index);
        const { score, cost } = item.metrics;
        return [{ x: mark.x, y: mark.y, score: score as number, cost: cost as number }];
      });
      expect(marks.length).toBeGreaterThan(25);
      for (const a of marks)
        for (const b of marks) {
          if (a.score > b.score) expect(a.y).toBeLessThanOrEqual(b.y);
          if (a.cost < b.cost) expect(a.x).toBeLessThanOrEqual(b.x);
        }
    }
  });

  test("states the selected row and its values", () => {
    const state = stateWith([...three, row("d", { score: 99 })], { selectedId: "c" });
    expect(scatterChart(board, state, 80, 20).status).toBe(
      "c · Score 30 · Cost $100.00 · on the Pareto line",
    );
    expect(scatterChart(board, { ...state, selectedId: "d" }, 80, 20).status).toBe(
      "d · Score 99 · no Cost",
    );
  });

  test("filtering keeps the scales", () => {
    const state = stateWith(three, plain);
    const full = scatterChart(board, state, 80, 20);
    const some = { ...state, filter: "b" };
    expect(markByName(scatterChart(board, some, 80, 20), some, "b")).toMatchObject({
      x: markByName(full, state, "b").x,
      y: markByName(full, state, "b").y,
    });
  });
});

describe("range", () => {
  const spread = (name: string, values: (number | null)[], change: Partial<Row> = {}) => {
    const [low = null, q1 = null, median = null, q3 = null, high = null] = values;
    return row(name, { score: 1, low, q1, median, q3, high }, change);
  };
  const point = (name: string, value: number) => spread(name, [value, value, value, value, value]);
  /** Cells of a row of the chart that hold a character. */
  const cellsWith = (chart: BoardChart, y: number, char: string) =>
    cellsOf(chart, y).flatMap((cell, x) => (cell.char === char ? [x] : []));
  const lineOf = (chart: BoardChart, name: string) =>
    textOf(chart).findIndex((text) => text.includes(name));
  const medianAt = (chart: BoardChart, name: string) =>
    cellsWith(chart, lineOf(chart, name), "●")[0] as number;
  const mediansOf = (chart: BoardChart, names: [string, string, string]) =>
    names.map((name) => medianAt(chart, name)) as [number, number, number];

  test("draws whiskers, the box and the median on one scale", () => {
    const rows = [
      spread("full", [0, 25, 50, 75, 100], { color: RED }),
      spread("lower", [0, 0, 25, 50, 50]),
    ];
    const chart = rangeChart(board, stateWith(rows), 100, 10);
    const y = lineOf(chart, "full");
    const from = cellsWith(chart, y, "─")[0] as number;
    const to = cellsWith(chart, y, "─").at(-1) as number;
    const median = medianAt(chart, "full");
    const box = cellsWith(chart, y, "━");
    const span = to - from;
    expect(span).toBeGreaterThan(30);
    expect(Math.abs(median - from - span / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((box[0] as number) - from - span / 4)).toBeLessThanOrEqual(1);
    expect(Math.abs((box.at(-1) as number) - from - (span * 3) / 4)).toBeLessThanOrEqual(1);
    expect(cellsOf(chart, y)[box[0] as number]?.color).toEqual({ dark: RED });
    expect(Math.abs(medianAt(chart, "lower") - from - span / 4)).toBeLessThanOrEqual(1);
    expect(textOf(chart)[y]).toMatch(/ 50.$/);
  });

  test("uses a log scale only when the values span more than a factor of 30", () => {
    const wide = [point("one", 1), point("ten", 10), point("hundred", 100)];
    const log = rangeChart(board, stateWith(wide), 100, 10);
    const [a, b, c] = mediansOf(log, ["one", "ten", "hundred"]);
    expect(Math.abs(b - a - (c - b))).toBeLessThanOrEqual(1);
    const narrow = [point("ten", 10), point("twenty", 20), point("twoHundred", 200)];
    const linear = rangeChart(board, stateWith(narrow), 100, 10);
    const [d, e, f] = mediansOf(linear, ["ten", "twenty", "twoHundred"]);
    expect((f - e) / (e - d)).toBeGreaterThan(10);
  });

  test("ticks stand at their values", () => {
    const rows = [spread("full", [0, 25, 50, 75, 100])];
    const chart = rangeChart(board, stateWith(rows), 110, 10);
    const header = textOf(chart).find((text) => text.includes("Median")) as string;
    const y = lineOf(chart, "full");
    const center = widthOf(header.slice(0, header.indexOf("50"))) + 1;
    expect(Math.abs(center - medianAt(chart, "full"))).toBeLessThanOrEqual(1);
    expect(cellsWith(chart, y, "─").at(-1)).toBeLessThan(header.indexOf("Median"));
  });

  test("leaves out missing ends and dashes rows without values", () => {
    const rows = [
      spread("open", [null, 25, 50, 75, 100]),
      spread("none", [null, null, null, null, null]),
      spread("odd", [90, 60, 50, 40, -10]),
    ];
    const chart = rangeChart(board, stateWith(rows), 100, 10);
    // Without a low end the box starts the row, and the line goes on to the high end.
    expect(textOf(chart)[lineOf(chart, "open")]).toMatch(/open +━+●━+─+ /);
    expect(textOf(chart)[lineOf(chart, "none")]).not.toMatch(/[━●─]/);
    expect(textOf(chart)[lineOf(chart, "none")]).toMatch(/ -.$/);
  });

  test("states the values of the selected row", () => {
    const rows = [spread("full", [1, 2, 3, 4, 5]), spread("none", [])];
    const state = stateWith(rows, { selectedId: "full" });
    expect(rangeChart(board, state, 80, 10).status).toBe(
      "full · Turns: median 3 · quartiles 2–4 · low 1 · high 5",
    );
    expect(rangeChart(board, { ...state, selectedId: "none" }, 80, 10).status).toBe(
      "none · no Turns values",
    );
  });

  test("the median header sorts and shows the direction; other sorts are named", () => {
    const rows = [spread("full", [1, 2, 3, 4, 5])];
    const sorted = rangeChart(board, stateWith(rows, { sort: "median", ascending: true }), 80, 10);
    const header = textOf(sorted).findIndex((text) => text.includes("Median ↑"));
    const x = (textOf(sorted)[header] as string).indexOf("Median ↑");
    expect(sorted.hits.findLast((hit) => hit.y === header && x >= hit.x)?.action).toEqual({
      type: "sort",
      key: "median",
    });
    expect(textOf(sorted).join("\n")).not.toContain("by ");
    const other = rangeChart(board, stateWith(rows, { sort: "score" }), 80, 10);
    expect(textOf(other)[0]).toContain("by Score ↓");
  });

  test("works at 36 columns", () => {
    // A long mode leaves few cells, which the box takes before the names do.
    const long = { mode: "persistent" };
    const rows = [
      spread("Claude Code - Claude Opus 5.6", [1, 2, 3, 4, 10], long),
      spread("Claude Code - Claude Fable 5.2", [1, 2, 3, 4, 10], long),
    ];
    const chart = rangeChart(board, stateWith(rows), 36, 8);
    const text = textOf(chart).join("\n");
    const y = lineOf(chart, "5.6");
    const [from, to] = [cellsWith(chart, y, "─")[0], cellsWith(chart, y, "─").at(-1)];
    expect((to as number) - (from as number)).toBeGreaterThanOrEqual(5);
    expect(text).toContain("5.2");
  });
});

describe("stack", () => {
  const spend = (name: string, input: number | null, output: number | null, total?: number) =>
    row(
      name,
      { score: 1, input, output, total: total ?? (input ?? 0) + (output ?? 0) },
      { color: RED },
    );
  const lineOf = (chart: BoardChart, name: string) =>
    textOf(chart).findIndex((text) => text.includes(name));
  /** Cells of a part: its fill and letter, by the legend of two parts. */
  const partOf = (chart: BoardChart, name: string, letter: "A" | "B") => {
    const fill = letter === "A" ? "█" : "▓";
    const text = textOf(chart)[lineOf(chart, name)] ?? "";
    return [...text].filter((char) => char === fill || char === letter).length;
  };

  /** A selected row names amounts in its bar, so the tests select one that they do not measure. */
  const other = spend("zz", 1, 0);

  test("divides each bar by the share of each part, and shows the amount beside it", () => {
    const rows = [spend("big", 25, 75), spend("small", 40, 10), other];
    const chart = stackChart(board, stateWith(rows, { selectedId: "zz" }), 100, 10);
    const whole = partOf(chart, "small", "A") + partOf(chart, "small", "B");
    expect(textOf(chart).join("\n")).toContain("share of the total");
    for (const name of ["big", "small"])
      expect(textOf(chart)[lineOf(chart, name)]).not.toContain("▫");
    expect(textOf(chart)[lineOf(chart, "small")]).toContain("$50.00");
    const big = partOf(chart, "big", "A") + partOf(chart, "big", "B");
    expect(Math.abs(partOf(chart, "big", "A") - big / 4)).toBeLessThanOrEqual(1);
    expect(whole).toBe(big);
    expect(Math.abs(partOf(chart, "small", "A") - (whole * 4) / 5)).toBeLessThanOrEqual(1);
  });

  /** A bar: the cells from the title of the stack to the end of the line. */
  const barOf = (chart: BoardChart, name: string, label: string) => {
    const lines = textOf(chart);
    const head = lines.find((text) => text.includes("Total")) as string;
    const line = lines.find((text) => text.includes(` ${name} `)) as string;
    return line.slice(head.indexOf(label));
  };
  /** Cells of each part: its letter starts it, and its fill goes on. */
  const sizesOf = (bar: string) =>
    new Map(
      [...bar.matchAll(/([A-Z])([█▓▒░]*)/g)].map((found) => [
        found[1] as string,
        1 + (found[2] as string).length,
      ]),
    );
  const parts = ["a", "b", "c", "d", "e"].map((key) => ({ key, label: key }));
  const five: Board = { ...board, stacks: [{ key: "five", label: "Five", parts }] };
  const amounts = (values: number[]) =>
    Object.fromEntries(parts.map(({ key }, i) => [key, values[i] ?? null]));

  test("gives a larger part no fewer cells than a smaller one, at every width", () => {
    const next = random(5);
    const values = Array.from({ length: 12 }, () => parts.map(() => Math.round(next() ** 3 * 100)));
    values.push([400, 400, 400, 400, 400], [1, 30, 2, 0, 3]);
    const rows = values.map((found, i) => row(`r${i}`, { score: 1, ...amounts(found) }));
    const state = stateWith([...rows, row("zz", { score: 1, a: 1 })], { selectedId: "zz" });
    for (let width = 40; width < 130; width++) {
      const chart = stackChart(five, state, width, 24);
      const whole = [...sizesOf(barOf(chart, "r12", "Five")).values()].reduce((a, b) => a + b);
      for (const [index, found] of values.entries()) {
        const sizes = sizesOf(barOf(chart, `r${index}`, "Five"));
        const cells = [..."ABCDE"].map((letter) => sizes.get(letter) ?? 0);
        const drawn = cells.reduce((a, b) => a + b);
        expect(drawn).toBe(found.some(Boolean) ? whole : 0);
        for (const [i, a] of found.entries())
          for (const [j, b] of found.entries())
            if (a > b) expect(cells[i]).toBeGreaterThanOrEqual(cells[j] as number);
      }
    }
  });

  test("starts each part with its letter, so that parts of one fill stay apart", () => {
    const rows = [
      row("two", { score: 1, ...amounts([25, Number.NaN, Number.NaN, Number.NaN, 75]) }),
      row("zz", { score: 1, a: 1, b: 1, c: 1, d: 1 }),
    ];
    for (const key of ["b", "c", "d"]) (rows[0] as Row).metrics[key] = null;
    const state = stateWith(rows, { selectedId: "zz" });
    const bar = barOf(stackChart(five, state, 100, 10), "two", "Five");
    // Parts A and E share a fill, so only the letter shows where E begins.
    expect(bar).toMatch(/^A█+E█+ /);
    const sizes = sizesOf(bar);
    const first = sizes.get("A") as number;
    expect(Math.abs(first - (first + (sizes.get("E") as number)) / 4)).toBeLessThanOrEqual(1);
  });

  test("dashes the bar of a row without parts, and keeps its total", () => {
    const rows = [row("sum", { score: 1, total: 5 }), spend("zz", 1, 1)];
    const chart = stackChart(board, stateWith(rows, { selectedId: "zz" }), 80, 10);
    expect(barOf(chart, "sum", "Spend")).toMatch(/^- +\$5\.00/);
  });

  test("the largest bar fills the plot at every width", () => {
    const parts = ["p0", "p1", "p2"].map((key) => ({ key, label: key }));
    const thirds: Board = { ...board, stacks: [{ key: "t", label: "T", parts }] };
    const state = stateWith([row("a", { score: 1, p0: 1, p1: 1, p2: 1 })]);
    for (let width = 40; width < 100; width++) {
      const lines = textOf(stackChart(thirds, state, width, 8));
      const head = lines.findIndex((text) => text.includes("Total"));
      expect(lines[head + 1]).not.toContain("▫");
      // A bar of the wrong length would move the total out of its column.
      expect(widthOf((lines[head + 1] as string).trimEnd())).toBe(
        widthOf((lines[head] as string).trimEnd()),
      );
    }
  });

  test("names each part in a legend, and tells them apart without color", () => {
    const chart = stackChart(board, stateWith([spend("a", 1, 1)]), 80, 10);
    expect(textOf(chart)[0]).toContain("A █ Input");
    expect(textOf(chart)[0]).toContain("B ▓ Output");
    const parts = Array.from({ length: 6 }, (_, i) => ({ key: `p${i}`, label: `Part ${i}` }));
    const many: Board = { ...board, stacks: [{ key: "six", label: "Six", parts }] };
    const metrics = Object.fromEntries(parts.map((part) => [part.key, 10]));
    const state = stateWith([
      row("a", { score: 1, ...metrics }),
      row("b", { score: 1, ...metrics }),
    ]);
    const wide = stackChart(many, state, 100, 12);
    for (const letter of "ABCDEF") expect(textOf(wide)[0]).toContain(letter);
    const bar = textOf(wide)[lineOf(wide, "b ")] ?? "";
    // Parts 1 and 5 share a fill, so their letters tell them apart.
    expect(bar.match(/[A-F]/g)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  test("shortens part names rather than take more lines than a third of the height", () => {
    const parts = ["Input", "Cache read", "Cache write", "Reasoning", "Answer"].map((label) => ({
      key: label,
      label,
    }));
    const five: Board = { ...board, stacks: [{ key: "five", label: "Five", parts }] };
    const state = stateWith([row("a", Object.fromEntries(parts.map((p) => [p.key, 1])))]);
    for (const [height, legendLines] of [
      // One line cannot hold five names apart.
      [3, 0],
      [6, 2],
      [30, 3],
    ] as const) {
      const lines = textOf(stackChart(five, state, 36, height));
      expect(lines.findIndex((line) => line.includes("Total"))).toBe(legendLines);
      if (legendLines)
        for (const letter of "ABCDE")
          expect(lines.slice(0, legendLines).join("")).toContain(letter);
    }
  });

  test("shows no two parts with one text, and leaves out a legend that would", () => {
    const labels = ["Input", "Cache read", "Cache write", "Reasoning", "Answer"];
    const stacked: Board = {
      ...board,
      stacks: [{ key: "s", label: "S", parts: labels.map((label) => ({ key: label, label })) }],
    };
    const ones = Object.fromEntries(labels.map((label) => [label, 1]));
    const state = stateWith(["a", "b", "c"].map((name) => row(name, ones)));
    let without = 0;
    let named = 0;
    for (let width = 36; width <= 120; width++)
      for (let height = 3; height <= 12; height++) {
        const lines = textOf(stackChart(stacked, state, width, height));
        const head = lines.findIndex((line) => line.includes("Total"));
        if (!head) {
          without += 1;
          // The line that the legend would take shows a row.
          expect(lines[2]).toContain("b ");
          continue;
        }
        named += 1;
        const items = lines.slice(0, head).flatMap((line) => line.trim().split(/ {2,}/));
        const found = items.map((item) => /^([A-E]) (?:[█▓▒░] )?(.+)$/.exec(item));
        expect(found.map((match) => match?.[1])).toEqual([..."ABCDE"]);
        expect(new Set(found.map((match) => match?.[2])).size).toBe(labels.length);
        for (const [i, match] of found.entries())
          expect(labels[i]?.startsWith((match?.[2] ?? "-").replace("…", ""))).toBe(true);
      }
    expect(Math.min(without, named)).toBeGreaterThan(0);
  });

  test("names no part that is zero or missing in every row", () => {
    const parts = ["in", "read", "out"].map((key) => ({ key, label: `Part ${key}` }));
    const three: Board = { ...board, stacks: [{ key: "s", label: "S", parts }] };
    const costs = [row("a", { in: 0, read: 2, out: 3 }), row("b", { in: null, read: 1, out: 1 })];
    const chart = stackChart(three, stateWith(costs), 100, 8);
    expect(textOf(chart).join("\n")).not.toContain("Part in");
    expect(chart.status).toBe("a · S 5 · Part read 2 · Part out 3");
    // A list where all parts are zero still says what they are.
    const free = stackChart(three, stateWith([row("a", { in: 0, read: 0, out: 0 })]), 100, 8);
    expect(textOf(free).join("\n")).toContain("Part in");
  });

  test("cuts no legend line at the edge of the chart", () => {
    const parts = ["one", "two"].map((end) => ({
      key: end,
      label: `A part with a very long name of kind ${end}`,
    }));
    const long: Board = { ...board, stacks: [{ key: "l", label: "L", parts }] };
    const state = stateWith([row("a", { one: 1, two: 1 })]);
    // The two names differ past the edge, so no legend can tell them apart here.
    expect(textOf(stackChart(long, state, 36, 12))[0]).toContain("Total");
    expect(textOf(stackChart(long, state, 120, 12))[0]).toContain("kind one");
  });

  test("keeps null parts out and dashes rows without any", () => {
    const rows = [spend("half", 10, null, 10), row("none", { score: 1, total: null })];
    const chart = stackChart(board, stateWith(rows), 80, 10);
    expect(partOf(chart, "half", "B")).toBe(0);
    const none = textOf(chart)[lineOf(chart, "none")] as string;
    expect(none).not.toMatch(/[█▓▫]/);
    expect(none).toMatch(/ -.$/);
  });

  test("shows the given total and does not stretch the parts to it", () => {
    const rows = [spend("gap", 30, 30, 100), spend("full", 50, 50), other];
    const chart = stackChart(board, stateWith(rows, { selectedId: "zz" }), 100, 10);
    const gap = textOf(chart)[lineOf(chart, "gap")] as string;
    expect(gap).toContain("▫");
    expect(gap).toContain("$100.00");
    const size = (name: string) => partOf(chart, name, "A") + partOf(chart, name, "B");
    expect(Math.abs(size("gap") - size("full") * 0.6)).toBeLessThanOrEqual(1);
  });

  test("names the shares of the selected row in the bar and its amounts in the status", () => {
    const rows = [spend("a", 25, 75), spend("b", 10, 10)];
    const chart = stackChart(board, stateWith(rows, { selectedId: "a" }), 120, 10);
    expect(textOf(chart)[lineOf(chart, "a ")]).toContain("A 25%");
    expect(textOf(chart)[lineOf(chart, "a ")]).toContain("B 75%");
    expect(textOf(chart)[lineOf(chart, "b ")]).not.toContain("%");
    expect(chart.status).toBe("a · Spend $100.00 · Input $25.00 · Output $75.00");
    const none = stackChart(board, stateWith([row("none", { score: 1 }), ...rows]), 120, 10);
    expect(none.status).toContain("Spend");
  });

  test("the total header sorts and shows the direction", () => {
    const state = stateWith([spend("a", 1, 2)], { sort: "total", ascending: true });
    const chart = stackChart(board, state, 80, 10);
    const y = textOf(chart).findIndex((text) => text.includes("Total ↑"));
    const x = (textOf(chart)[y] as string).indexOf("Total ↑");
    expect(chart.hits.findLast((hit) => hit.y === y && x >= hit.x)?.action).toEqual({
      type: "sort",
      key: "total",
    });
    const other = stackChart(board, stateWith([spend("a", 1, 2)], { sort: "score" }), 100, 10);
    expect(textOf(other).join("\n")).toContain("by Score ↓");
  });
});

describe("names in lists", () => {
  const LISTS = [
    ["stack", stackChart],
    ["range", rangeChart],
  ] as const;
  const item = (name: string, change: Partial<Row> = {}) =>
    row(
      name,
      { score: 1, input: 1, output: 1, total: 2, low: 1, q1: 2, median: 3, q3: 4, high: 5 },
      change,
    );
  const ONE = "Generator of very long image names, variant one";
  const TWO = "Generator of very long image names, variant two";
  const SHARED = "A long model name that two modes of it share";
  const LONE = "Another model whose name is far too long to show";

  test.each(LISTS)("%s cuts a name at its end, unless another would read alike", (_, draw) => {
    const rows = [
      item(ONE),
      item(TWO),
      item(LONE),
      item("m", { name: `${SHARED} (max)`, model: SHARED, mode: "max" }),
      item("l", { name: `${SHARED} (low)`, model: SHARED, mode: "low" }),
    ];
    const lines = textOf(draw(board, stateWith(rows), 80, 10));
    const header = lines.findIndex((line) => line.includes("Mode "));
    const [from, to] = [lines[header]?.indexOf("Model"), lines[header]?.indexOf("Mode ")];
    const names = lines.slice(header + 1).map((line) => line.slice(from, to).trimEnd());
    // The two modes of one model share its name, so they are not a reason to keep the end.
    const cut = names.filter((name) => name.endsWith("…"));
    expect(cut).toHaveLength(3);
    for (const name of cut)
      expect([LONE, SHARED].some((full) => full.startsWith(name.slice(0, -1)))).toBe(true);
    expect(names.filter((name) => /…[^…]* one$/.test(name))).toHaveLength(1);
    expect(names.filter((name) => /…[^…]* two$/.test(name))).toHaveLength(1);
  });

  test.each(LISTS)("%s keeps the cut of a name while its twin is scrolled away", (_, draw) => {
    const rows = [item(ONE), ...Array.from({ length: 20 }, (_, i) => item(`m${i}`)), item(TWO)];
    const text = textOf(draw(board, stateWith(rows), 80, 8)).join("\n");
    expect(text).not.toContain(" two");
    expect(text).toMatch(/…[^…\n]* one /);
  });
});

const CHARTS = [
  ["scatter", scatterChart],
  ["stack", stackChart],
  ["range", rangeChart],
] as const;

describe("lists", () => {
  const many = Array.from({ length: 50 }, (_, i) =>
    row(`row-${i}`, {
      score: i,
      cost: i + 1,
      total: i + 1,
      input: i + 1,
      output: 0,
      low: i,
      q1: i,
      median: i + 1,
      q3: i + 2,
      high: i + 3,
    }),
  );

  test("follow the order of the rows, scroll to the selection and select on click", () => {
    for (const [, draw] of CHARTS.slice(1)) {
      const state = stateWith(many, { sort: "cost", ascending: true });
      const top = draw(board, state, 80, 12);
      expect(textOf(top).find((line) => line.includes("row-"))).toContain("row-0 ");
      const chart = draw(board, { ...state, selectedId: "row-30" }, 80, 12);
      expect(textOf(chart).some((line) => line.startsWith("▌") && line.includes("row-30"))).toBe(
        true,
      );
      const hits = rowHits(chart);
      expect(hits.length).toBeGreaterThan(5);
      for (const hit of hits)
        expect(textOf(chart)[hit.y]).toContain(`${nameOf(state, indexOf(hit) ?? -1)} `);
      expect(chart.hits.some((hit) => hit.action.type === "scroll")).toBe(true);
    }
  });

  test("mark compared rows, also the selected one, without moving the plot", () => {
    for (const [, draw] of CHARTS.slice(1))
      for (const width of [36, 80]) {
        const marked = ["row-48", "row-49"];
        const state = stateWith(many, { marked, selectedId: "row-49" });
        const lines = textOf(draw(board, state, width, 12));
        const line = (name: string) => lines.find((text) => text.includes(`${name} `)) ?? "";
        expect(line("row-49")).toMatch(/^▌.*◆.*row-49/);
        expect(line("row-48")).toMatch(/^ .*◆.*row-48/);
        expect(line("row-47")).not.toContain("◆");
        expect(new Set([49, 48, 47].map((i) => line(`row-${i}`).indexOf("row-"))).size).toBe(1);
      }
  });

  test("scale to the rows that the trait filters leave", () => {
    const sized = (name: string, size: number, weights: string) =>
      row(name, Object.fromEntries(Object.keys(many[0]?.metrics ?? {}).map((key) => [key, size])), {
        traits: { weights: [weights] },
      });
    const rows = [sized("big", 1000, "Closed"), sized("mid", 10, "Open"), sized("low", 5, "Open")];
    for (const [name, draw] of CHARTS) {
      const open = stateWith(rows, { linear: true, traits: { weights: ["Open"] } });
      const alone = stateWith(rows.slice(1), { linear: true });
      expect([name, textOf(draw(board, open, 80, 14))]).toEqual([
        name,
        textOf(draw(board, alone, 80, 14)),
      ]);
    }
  });

  test("drop the rank and provider mark on narrow screens", () => {
    for (const [, draw] of CHARTS.slice(1)) {
      const rows = many.map((item) => ({ ...item, color: RED }));
      const wide = textOf(draw(board, stateWith(rows), 49, 12)).join("\n");
      const narrow = textOf(draw(board, stateWith(rows), 48, 12)).join("\n");
      expect(wide).toContain("▪");
      expect(wide).toMatch(/ 1 ▪ row-49/);
      expect(narrow).not.toContain("▪");
    }
  });
});

describe("empty and degenerate data", () => {
  const blank = [row("a", {}), row("b", { score: null, cost: null, total: null, median: null })];

  test("says in one line why there is nothing to draw", () => {
    for (const [name, draw] of CHARTS) {
      for (const [rows, other] of [
        [[], board],
        [blank, board],
        [blank, { ...board, stacks: undefined, ranges: undefined, axes: undefined }],
      ] as const) {
        const chart = draw(other as Board, stateWith([...rows]), 60, 12);
        const filled = textOf(chart).filter((line) => line.trim());
        expect([name, filled.length, chart.hits.length]).toEqual([name, 1, 0]);
        expect(chart.lines).toHaveLength(12);
      }
    }
  });

  test("says that the scatter view needs a second metric", () => {
    const single: Board = { ...board, columns: [col("score", "Score")], extra: [], axes: [] };
    const chart = scatterChart(single, stateWith([row("a", { score: 1 })]), 60, 10);
    expect(textOf(chart).join("")).toContain("No other metric to plot against Score");
  });

  const difficult = [
    row("中文模型名字很长的排行榜测试", { score: 1, cost: 1, total: 3, input: 1, output: 2 }),
    row(
      "zero",
      {
        score: 0,
        cost: 0,
        total: 0,
        input: 0,
        output: 0,
        low: 0,
        q1: 0,
        median: 0,
        q3: 0,
        high: 0,
      },
      { color: RED, mode: "非常长的推理模式", modeOrder: 3 },
    ),
    row("negative", { score: -5, cost: -2, total: -1, input: -1, output: 0, median: -3 }),
    row("equal", { score: 1, cost: 1, median: 1, low: 1, high: 1 }),
    row("huge", { score: 1e12, cost: 1e12, total: 1e12, input: 1e12, median: 1e12, low: 1 }),
    row("tiny", { score: 1e-9, cost: 1e-9, total: 1e-9, output: 1e-9, median: 1e-9 }),
    row("nulls", { score: null, cost: null, total: null, median: null }),
    row(
      "a model with a very long name that no column holds",
      {
        score: 3,
        cost: 7,
        total: 9,
        input: 4,
        output: 5,
        low: 1,
        q1: 2,
        median: 3,
        q3: 4,
        high: 5,
      },
      { model: "a model with a very long name that no column holds", mode: "max", modeOrder: 5 },
    ),
    row("é́ café 👩‍👩‍👧‍👦 family", { score: 2, cost: 4, median: 4, low: 2, q1: 3, q3: 5, high: 9 }),
  ];
  const crowd = Array.from({ length: 700 }, (_, i) =>
    row(`row-${i}`, {
      score: i % 71,
      cost: 1 + (i % 53),
      total: i % 41,
      input: i % 17,
      output: i % 13,
      low: i % 7,
      q1: i % 11,
      median: i % 29,
      q3: i % 31,
      high: i % 37,
      released: i * DAY,
    }),
  );

  function expectBounds(chart: BoardChart, count: number, width: number, height: number) {
    expect(chart.lines).toHaveLength(height);
    for (const line of textOf(chart)) expect(widthOf(line)).toBeLessThanOrEqual(width);
    for (const hit of chart.hits) {
      expect(hit.x).toBeGreaterThanOrEqual(0);
      expect(hit.x + hit.width).toBeLessThanOrEqual(width);
      expect(hit.y).toBeGreaterThanOrEqual(0);
      expect(hit.y).toBeLessThan(height);
      const index = indexOf(hit);
      if (index !== undefined) expect(index).toBeLessThan(count);
    }
  }
  const sweep = (rows: Row[], change: Partial<BoardState> = {}) => {
    const state = stateWith(rows, { marked: ["zero", "huge"], ...change });
    const sizes: [number, number][] = [];
    for (let width = 36; width <= 240; width++) sizes.push([width, 3], [width, 24]);
    for (let height = 3; height <= 80; height++)
      sizes.push([36, height], [49, height], [120, height]);
    for (const height of [3, 40, 80]) sizes.push([48, height], [240, height]);
    for (const [width, height] of sizes)
      for (const [, draw] of CHARTS)
        expectBounds(draw(board, state, width, height), rows.length, width, height);
  };

  test("fills every size with difficult rows", () => {
    sweep(difficult);
    sweep(difficult.slice(0, 1), { sort: "cost", ascending: true });
  });

  test("fills large and small sizes with 700 rows", () => {
    const state = stateWith(crowd, { selectedId: "row-650" });
    for (const [width, height] of [
      [36, 3],
      [36, 8],
      [80, 24],
      [160, 40],
      [240, 80],
    ] as const)
      for (const [, draw] of CHARTS) {
        expectBounds(draw(board, state, width, height), crowd.length, width, height);
        expectBounds(
          draw(board, { ...state, xKey: "released" }, width, height),
          crowd.length,
          width,
          height,
        );
      }
  });
});
