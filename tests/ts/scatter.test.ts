import { describe, expect, test } from "bun:test";
import type { ScatterLine, ScatterModel, ScatterPoint, Shade } from "../../src/slop/types.ts";
import { widthOf } from "../../src/tui/layout.ts";
import { scatterView } from "../../src/tui/scatter.ts";
import type { Block, Part } from "../../src/tui/text.ts";

const red: Shade = { dark: "#ff0000", light: "#aa0000" };
const green: Shade = { dark: "#00ff00", light: "#007700" };
const blue: Shade = { dark: "#0000ff", light: "#0000aa" };

/** Points get the ids `family-0`, `family-1` and so on. */
function line(
  family: string,
  values: [number, number][],
  change: Partial<ScatterLine> = {},
): ScatterLine {
  const points = values.map(
    ([x, y], i): ScatterPoint => ({
      id: `${family}-${i}`,
      effort: `effort ${i}`,
      x,
      y,
      xText: `$${x}`,
      yText: String(y),
      opacity: 1,
      onFrontier: false,
    }),
  );
  const best = points.reduce((best, point, i) => (point.y > (points[best]?.y ?? 0) ? i : best), 0);
  return {
    family,
    name: family,
    color: red,
    deprecated: false,
    points,
    best,
    opacity: 0.8,
    strong: false,
    labelOpacity: 1,
    ...change,
  };
}
const top = (item: ScatterLine) => item.points[item.best]?.y ?? 0;
const axis = (title: string, low: number, high: number, values: number[], unit = "") => ({
  title,
  low,
  high,
  ticks: values.map((value) => ({ value, label: `${unit}${value}` })),
});
const costs = axis("Cost per task (USD, log scale)", 0.01, 100, [0.01, 0.1, 1, 10, 100], "$");
const scores = axis("Intelligence index", 0, 70, [0, 20, 40, 60]);
/** Lines are in label order, best score first, as the model builder gives them. */
const scatter = (lines: ScatterLine[], change: Partial<ScatterModel> = {}): ScatterModel => ({
  kind: "scatter",
  chart: "cost-intelligence",
  title: "Cost vs intelligence",
  log: true,
  x: costs,
  y: scores,
  lines: lines.toSorted((a, b) => top(b) - top(a)),
  labels: true,
  frontier: [],
  ...change,
});

const alpha = line(
  "Alpha",
  [
    [0.1, 22],
    [1, 46],
    [10, 62],
  ],
  { color: red },
);
const beta = line(
  "Beta",
  [
    [0.05, 11],
    [0.5, 31],
    [4, 42],
  ],
  { color: green },
);
const gamma = line(
  "Gamma",
  [
    [0.2, 13],
    [2, 23],
    [20, 26],
  ],
  { color: blue },
);
const three = [alpha, beta, gamma];
const crowd = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    line(`Model ${String(i).padStart(2, "0")}`, [
      [1 + i / 10, 50],
      [2 + i / 10, 59 - i / 10],
    ]),
  );

const textOf = (block: Block) => block.lines.map((row) => row.map((part) => part.text).join(""));
/** One entry per terminal cell. A wide character fills two. */
const cellsOf = (row: Part[]) =>
  row.flatMap((part) =>
    [...part.text].flatMap((char) =>
      Array.from({ length: Bun.stringWidth(char) }, () => ({ ...part, char })),
    ),
  );
const isBraille = (char: string) => char > "⠀" && char <= "⣿";
const dotsIn = (char: string) => (char.charCodeAt(0) - 0x2800).toString(2).split("1").length - 1;
const POINTS = ["•", "●", "✚", "◆"];
/** All cells of the plot that match, without the title line, labels or axis rows. */
const where = (block: Block, match: (cell: Part & { char: string }) => boolean) =>
  block.lines.flatMap((row, y) =>
    y === 0 ? [] : cellsOf(row).flatMap((cell, x) => (match(cell) ? [{ x, y, cell }] : [])),
  );
const glyphs = (block: Block, glyph: string, color?: Shade) =>
  where(block, (cell) => cell.char === glyph && (!color || cell.color === color));
const points = (block: Block) =>
  where(block, (cell) => POINTS.includes(cell.char)).map(({ x, y }) => `${x},${y}`);
/** The app resolves a click with the last hit that covers the cell. */
const click = (block: Block, x: number, y: number): unknown =>
  block.hits.findLast((hit) => hit.y === y && x >= hit.x && x < hit.x + hit.width)?.action;
const find = (block: Block, text: string) => {
  const y = textOf(block).findIndex((row) => row.includes(text));
  const row = textOf(block)[y] ?? "";
  return { x: widthOf(row.slice(0, row.indexOf(text))), y };
};
const labelRow = (block: Block, name: string) => find(block, name).y;
const tickRow = (block: Block) => textOf(block).findLast((row) => row.includes("$")) ?? "";
const yTicks = (block: Block) =>
  textOf(block).flatMap((row) => row.match(/^ *([\d.]+) /)?.[1] ?? []);
const xTicks = (block: Block) => tickRow(block).match(/\$[\d.]+/g) ?? [];

function expectBounds(block: Block, width: number, height: number) {
  expect(block.lines).toHaveLength(height);
  for (const row of textOf(block)) expect(widthOf(row)).toBeLessThanOrEqual(width);
  for (const hit of block.hits) {
    expect(hit.x).toBeGreaterThanOrEqual(0);
    expect(hit.width).toBeGreaterThan(0);
    expect(hit.x + hit.width).toBeLessThanOrEqual(width);
    expect(hit.y).toBeGreaterThanOrEqual(0);
    expect(hit.y).toBeLessThan(height);
  }
}

describe("size", () => {
  const busy = scatter([...three, line("Delta", [[3, 33]], { strong: true, deprecated: true })], {
    cursor: "Alpha-1",
    pinned: "Gamma-2",
    frontier: [
      { x: 0.05, y: 11 },
      { x: 10, y: 62 },
    ],
  });

  test("fills every width from 30 to 300 and every height from 4 to 100", () => {
    for (let width = 30; width <= 300; width += 1)
      for (const height of [4, 5, 8, 19, 33])
        expectBounds(scatterView(busy, width, height), width, height);
    for (let height = 4; height <= 100; height += 1)
      for (const width of [30, 36, 58, 80, 140, 300])
        expectBounds(scatterView(busy, width, height), width, height);
  });

  test("survives degenerate data", () => {
    const long = "Very long model name ".repeat(12);
    const flat = axis("Flat", 5, 5, [5]);
    const inputs: Record<string, ScatterModel> = {
      "no lines": scatter([]),
      "one point": scatter([line("One", [[1, 50]])]),
      "cost zero on a log axis": scatter([line("Free", [[0, 10]]), alpha]),
      "a log axis from zero": scatter([alpha], { x: axis("Cost", 0, 100, [0, 1, 100]) }),
      "equal axis limits": scatter([line("One", [[5, 5]])], { x: flat, y: flat, log: false }),
      "outside both axes": scatter([line("Far", [[1e9, -40]])]),
      "long, CJK and control characters": scatter(
        [
          line(long, [[1, 50]]),
          line("通义千问超大规模推理模型".repeat(5), [[2, 60]]),
          line("line\nbreak\t", [[3, 40]]),
        ],
        { x: { ...costs, title: long }, y: { ...scores, title: long }, cursor: `${long}-0` },
      ),
      "more lines than rows": scatter(crowd(80), { cursor: "Model 79-0", pinned: "Model 78-1" }),
      "unknown cursor and pin": scatter(three, { cursor: "none", pinned: "missing" }),
    };
    for (const [name, model] of Object.entries(inputs))
      for (const [width, height] of [
        [30, 4],
        [36, 8],
        [58, 10],
        [80, 19],
        [200, 60],
      ] as const) {
        const block = scatterView(model, width, height);
        expectBounds(block, width, height);
        expect(textOf(block).join(""), name).not.toMatch(/NaN|undefined|Infinity/);
      }
  });

  test("bounds very long tick labels and value texts", () => {
    const wide = (values: number[]) => ({
      ...axis("每百万个词元", 0, 100, values),
      ticks: values.map((value) => ({ value, label: `${value} 每百万个词元的价格`.repeat(4) })),
    });
    const long = {
      ...alpha,
      points: alpha.points.map((point) => ({
        ...point,
        xText: "9".repeat(90),
        yText: "8".repeat(90),
      })),
    };
    const model = scatter([long], {
      x: wide([0, 50, 100]),
      y: wide([0, 50, 100]),
      log: false,
      cursor: "Alpha-0",
      pinned: "Alpha-2",
    });
    for (const [width, height] of [
      [30, 4],
      [80, 19],
    ] as const)
      expectBounds(scatterView(model, width, height), width, height);
  });
});

describe("positions", () => {
  const spread = (values: number[], change: Partial<ScatterModel> = {}) =>
    scatter(
      [
        line(
          "Span",
          values.map((x): [number, number] => [x, 30]),
        ),
      ],
      { labels: false, ...change },
    );
  const columnsOf = (block: Block) => glyphs(block, "•").map(({ x }) => x);

  test("a log axis puts equal ratios at equal distances, from limit to limit", () => {
    const [first = 0, middle = 0, last = 0] = columnsOf(
      scatterView(spread([0.01, 1, 100]), 80, 20),
    );
    // The gutter is two cells and a space, and the last cell is the high end.
    expect([first, last]).toEqual([3, 79]);
    expect(middle).toBe((first + last) / 2);
  });

  test("a linear axis puts equal steps at equal distances", () => {
    const linear = axis("Cost", 0, 100, [0, 25, 50, 75, 100], "$");
    const block = scatterView(spread([0, 25, 100], { x: linear, log: false }), 80, 20);
    const [first = 0, quarter = 0, last = 0] = columnsOf(block);
    expect([first, last]).toEqual([3, 79]);
    expect(Math.abs(quarter - first - (last - first) / 4)).toBeLessThanOrEqual(0.5);
  });

  test("the y limits are the first and last plot rows", () => {
    const model = scatter(
      [
        line("Span", [
          [0.1, 0],
          [1, 35],
          [10, 70],
        ]),
      ],
      { labels: false },
    );
    // Title, 17 plot rows, ticks and the x title.
    const rows = glyphs(scatterView(model, 80, 20), "•").map(({ y }) => y);
    expect(rows.toSorted((a, b) => a - b)).toEqual([1, 9, 17]);
  });

  test("each tick label sits under the points with its value", () => {
    const linear = axis("Cost", 0, 100, [0, 50, 100], "$");
    for (const [model, values] of [
      [spread([0.1, 1, 10]), ["$0.1 ", "$1 ", "$10 "]],
      [spread([50, 100], { x: linear, log: false }), ["$50", "$100"]],
    ] as const) {
      const block = scatterView(model, 80, 20);
      const columns = columnsOf(block);
      for (const [i, label] of values.entries()) {
        const at = tickRow(block).indexOf(label);
        const center = at + Math.floor(label.trim().length / 2);
        // The label of the high end stays inside the width.
        const expected = Math.min(columns[i] ?? -9, 80 - Math.ceil(label.trim().length / 2));
        expect(center, label).toBe(expected);
      }
    }
  });

  test("ticks outside the axis are not drawn", () => {
    const x = axis("Cost", 0.5, 20, [0.01, 1, 10, 500], "$");
    const block = scatterView(spread([1, 10], { x }), 80, 20);
    expect(xTicks(block)).toEqual(["$1", "$10"]);
  });

  test("both axes keep two tick labels on small screens", () => {
    for (const [width, height] of [
      [30, 4],
      [36, 5],
      [36, 8],
      [58, 17],
    ] as const) {
      const block = scatterView(scatter(three), width, height);
      expect(yTicks(block).length, `${width}x${height}`).toBeGreaterThanOrEqual(2);
      expect(xTicks(block).length, `${width}x${height}`).toBeGreaterThanOrEqual(2);
    }
  });

  test("score ticks have dotted gridlines in the rule tone", () => {
    const block = scatterView(scatter(three, { labels: false }), 80, 20);
    const rows = textOf(block).filter((row) => /^ *\d+ ·/.test(row));
    expect(rows.map((row) => Number.parseInt(row, 10))).toEqual([60, 40, 20, 0]);
    expect(glyphs(block, "·").every(({ cell }) => cell.color === "rule")).toBe(true);
  });

  test("the titles are strong, with the y title at the top left", () => {
    const block = scatterView(scatter(three), 80, 19);
    expect(block.lines[0]?.[0]).toMatchObject({
      text: " Intelligence index",
      color: "strong",
      bold: true,
    });
    const title = block.lines.at(-1)?.find((part) => part.text.includes("Cost per task"));
    expect(title?.color).toBe("strong");
  });

  test("the x title drops its unit note before it is cut", () => {
    const short = scatterView(scatter(three), 80, 19);
    expect(textOf(short).at(-1)).toEndWith("Cost per task");
    const full = scatterView(scatter(three, { labels: false }), 80, 19);
    expect(textOf(full).at(-1)?.trim()).toBe("Cost per task (USD, log scale)");
    // Without a row for it, the title goes to the first line.
    const tiny = scatterView(scatter(three, { labels: false }), 36, 5);
    expect(textOf(tiny)[0]).toEndWith("Cost per task");
    expect(tickRow(tiny)).not.toContain("Cost");
  });
});

describe("points and lines", () => {
  const sizes = [
    [30, 4],
    [36, 5],
    [36, 8],
    [80, 19],
  ] as const;
  const crowded = scatter(
    [...three, ...crowd(12)].map((item, i) => ({
      ...item,
      color: [red, green, blue][i % 3] ?? red,
      points: item.points.map((point) => ({ ...point, yText: "55", opacity: i % 2 ? 0.15 : 1 })),
    })),
    {
      labels: false,
      frontier: [
        { x: 0.05, y: 11 },
        { x: 0.5, y: 31 },
        { x: 10, y: 62 },
      ],
    },
  );
  const isMark = (char: string) => POINTS.includes(char) || "▲■○△□▼×*▽^#@%&svwU?".includes(char);

  test("every point of every line is drawn at every size", () => {
    for (const [width, height] of sizes) {
      const full = scatterView(crowded, width, height);
      for (const item of crowded.lines)
        for (const point of item.points) {
          // The same point alone shows where it belongs.
          const alone = scatterView(
            { ...crowded, lines: [{ ...item, points: [point], best: 0 }], frontier: [] },
            width,
            height,
          );
          const [at] = where(alone, (cell) => POINTS.includes(cell.char));
          expect(at, point.id).toBeDefined();
          const cell = cellsOf(full.lines[at?.y ?? 0] ?? [])[at?.x ?? 0];
          expect(isMark(cell?.char ?? ""), `${point.id} at ${width}x${height}`).toBe(true);
        }
    }
  });

  test("a dim item is gray and lies under the others", () => {
    const faint = (opacity: number) =>
      line(
        "Faint",
        [
          [0.1, 30],
          [10, 30],
        ],
        {
          color: green,
          opacity,
          points: line("Faint", [
            [0.1, 30],
            [10, 30],
          ]).points.map((point) => ({ ...point, opacity: 0.15 })),
        },
      );
    for (const [opacity, tone] of [
      [0.08, "rule"],
      [0.25, "muted"],
    ] as const) {
      const alone = scatterView(scatter([faint(opacity)], { labels: false }), 80, 20);
      expect(glyphs(alone, "•").map(({ cell }) => cell.color)).toEqual(["muted", "muted"]);
      const braille = where(alone, (cell) => isBraille(cell.char));
      expect(braille.length).toBeGreaterThan(20);
      expect(braille.every(({ cell }) => cell.color === tone)).toBe(true);
    }
    const full = line("Full", [
      [0.1, 30],
      [10, 30],
    ]);
    const both = scatterView(scatter([full, faint(0.08)], { labels: false }), 80, 20);
    expect(glyphs(both, "•").map(({ cell }) => cell.color)).toEqual([red, red]);
    expect(where(both, (cell) => cell.color === "rule" && isBraille(cell.char))).toEqual([]);
  });

  const flat = line("Flat", [
    [0.01, 30],
    [100, 30],
  ]);
  /** The row of the line through `flat`, between its two points. */
  const between = (block: Block) => {
    const [first, last] = glyphs(block, "•");
    return cellsOf(block.lines[first?.y ?? 0] ?? []).slice((first?.x ?? 0) + 1, last?.x ?? 0);
  };

  test("a deprecated line is dashed", () => {
    const solid = between(scatterView(scatter([flat], { labels: false }), 80, 20));
    expect(solid.every((cell) => isBraille(cell.char))).toBe(true);
    const dashed = between(
      scatterView(scatter([{ ...flat, deprecated: true }], { labels: false }), 80, 20),
    );
    expect(dashed.filter((cell) => !isBraille(cell.char)).length).toBeGreaterThan(5);
    expect(dashed.filter((cell) => isBraille(cell.char)).length).toBeGreaterThan(20);
  });

  test("the Pareto line is strong, dashed and thick, and only there when given", () => {
    const frontier = [
      { x: 0.01, y: 30 },
      { x: 100, y: 30 },
    ];
    const off = scatterView(scatter([flat], { labels: false }), 80, 20);
    expect(where(off, (cell) => cell.color === "strong" && isBraille(cell.char))).toEqual([]);
    const dim = { ...flat, opacity: 0.08 };
    const on = scatterView(scatter([dim], { labels: false, frontier }), 80, 20);
    const cells = between(on);
    const strong = cells.filter((cell) => cell.color === "strong" && isBraille(cell.char));
    expect(strong.length).toBeGreaterThan(20);
    // Gaps in the dashes show the line under it.
    expect(cells.some((cell) => cell.color === "rule")).toBe(true);
    expect(strong.some((cell) => dotsIn(cell.char) === 4)).toBe(true);
    // The points stay on top.
    expect(points(on)).toEqual(points(off));
  });

  test("a Pareto line through several points keeps its dashes in short segments", () => {
    const frontier = Array.from({ length: 41 }, (_, i) => ({ x: 10 ** (i / 10 - 2), y: 30 }));
    const block = scatterView(scatter([], { labels: false, frontier }), 80, 20);
    const plot = block.lines.slice(1).map(cellsOf);
    const row = plot.find((cells) => cells.some((cell) => cell.color === "strong"));
    // A blank cell has no style of its own, so a gap shows by its character.
    const gaps = (row ?? []).slice(3).filter((cell) => !isBraille(cell.char));
    expect(gaps.length).toBeGreaterThan(5);
  });

  test("higher scores are higher on the screen", () => {
    const rising = line("Rising", [
      [0.1, 10],
      [1, 30],
      [10, 50],
    ]);
    const block = scatterView(scatter([rising], { labels: false }), 80, 20);
    const tops = new Map<number, number>();
    for (const { x, y } of where(block, (cell) => isBraille(cell.char) || cell.char === "•"))
      if (!tops.has(x)) tops.set(x, y);
    const rows = [...tops].toSorted(([a], [b]) => a - b).map(([, y]) => y);
    expect(rows.length).toBeGreaterThan(30);
    expect(rows).toEqual(rows.toSorted((a, b) => b - a));
  });

  test("lines of one color get a shape each, shown beside their labels", () => {
    const same = [alpha, { ...beta, color: red }, gamma];
    const block = scatterView(scatter(same), 80, 20);
    const marks = ["Alpha", "Beta"].map((name) => {
      const { x, y } = find(block, name);
      const mark = cellsOf(block.lines[y] ?? [])[x - 2]?.char ?? "";
      expect(glyphs(block, mark).filter((point) => point.x < x - 2)).toHaveLength(3);
      return mark;
    });
    expect(new Set(marks).size).toBe(2);
    expect(marks).not.toContain("•");
    // The other color needs no shape.
    expect(glyphs(block, "•", blue)).toHaveLength(3);
    // The cursor does not move the shapes to other lines.
    const moved = scatterView(scatter(same, { cursor: "Alpha-0" }), 80, 20);
    expect(glyphs(moved, marks[1] ?? "")).toHaveLength(glyphs(block, marks[1] ?? "").length);
    // One point of the first line now shows the cursor.
    expect(glyphs(moved, marks[0] ?? "")).toHaveLength(glyphs(block, marks[0] ?? "").length - 1);
  });

  test("a strong line has bold dots over lines at the same place", () => {
    const twin = { ...alpha, family: "Twin", name: "Twin", color: blue, strong: true };
    const block = scatterView(scatter([alpha, twin], { labels: false }), 80, 20);
    expect(glyphs(block, "●", blue)).toHaveLength(3);
    expect(glyphs(block, "●").every(({ cell }) => cell.bold)).toBe(true);
    expect(glyphs(block, "•")).toEqual([]);
  });
});

describe("cursor and pin", () => {
  const model = (change: Partial<ScatterModel>) => scatter(three, { labels: false, ...change });

  test("differ by shape and by the pattern of their crosshairs", () => {
    const block = scatterView(model({ cursor: "Alpha-1", pinned: "Gamma-0" }), 80, 20);
    const [cursor] = glyphs(block, "✚", red);
    const [pinned] = glyphs(block, "◆", blue);
    expect(cursor?.cell.bold).toBe(true);
    expect(pinned?.cell.bold).toBe(true);
    for (const [at, across, down] of [
      [cursor, "╌", "╎"],
      [pinned, "─", "│"],
    ] as const) {
      const row = glyphs(block, across).filter(({ y }) => y === at?.y);
      const column = glyphs(block, down).filter(({ x }) => x === at?.x);
      expect(row.length).toBeGreaterThan(30);
      expect(column.length).toBeGreaterThan(8);
      expect(glyphs(block, across).every(({ y }) => y === at?.y)).toBe(true);
      expect(glyphs(block, down).every(({ x }) => x === at?.x)).toBe(true);
    }
  });

  test("show their values at both axes", () => {
    const block = scatterView(model({ cursor: "Alpha-1", pinned: "Gamma-2" }), 80, 20);
    for (const [glyph, x, y] of [
      ["✚", "$1", "46"],
      ["◆", "$20", "26"],
    ] as const) {
      const [at] = glyphs(block, glyph);
      expect(textOf(block)[at?.y ?? 0]).toStartWith(`${y} `);
      const start = tickRow(block).indexOf(x);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(Math.abs(start + 1 - (at?.x ?? -9))).toBeLessThanOrEqual(1);
    }
  });

  test("on one point draw the pin once", () => {
    const block = scatterView(model({ cursor: "Beta-1", pinned: "Beta-1" }), 80, 20);
    expect(glyphs(block, "◆")).toHaveLength(1);
    expect(glyphs(block, "✚")).toEqual([]);
    expect(glyphs(block, "╌")).toEqual([]);
    expect(glyphs(block, "─").length).toBeGreaterThan(30);
  });

  test("move no other point", () => {
    for (const [width, height] of [
      [36, 5],
      [80, 19],
    ] as const) {
      const still = points(scatterView(model({}), width, height));
      for (const item of three)
        for (const point of item.points) {
          const block = scatterView(model({ cursor: point.id }), width, height);
          expect(glyphs(block, "✚"), point.id).toHaveLength(1);
          expect(points(block)).toEqual(still);
        }
    }
  });

  test("show both values when their points are a few columns apart", () => {
    const near = line("Near", [
      [1.234, 20],
      [1.789, 40],
    ]);
    for (const [cursor, pinned] of [
      ["Near-0", "Near-1"],
      ["Near-1", "Near-0"],
    ]) {
      const block = scatterView(scatter([near], { labels: false, cursor, pinned }), 80, 20);
      const marked = [...glyphs(block, "✚"), ...glyphs(block, "◆")].toSorted((a, b) => a.x - b.x);
      expect(marked).toHaveLength(2);
      // Centered on their points the values would overlap, so both move aside.
      for (const [i, text] of ["$1.234", "$1.789"].entries()) {
        const from = tickRow(block).indexOf(text);
        const x = marked[i]?.x ?? -1;
        expect(from, text).toBeGreaterThanOrEqual(0);
        expect(x).toBeGreaterThanOrEqual(from);
        expect(x).toBeLessThan(from + text.length);
      }
    }
  });

  test("leave two tick labels on each axis", () => {
    // Long values at both ends would leave room for one tick label only.
    const wide = line("Wide", [
      [0.0123456, 20],
      [98.7654, 40],
    ]);
    const models = [
      ...three.flatMap((item) =>
        item.points.map((point) => model({ cursor: point.id, pinned: "Alpha-2" })),
      ),
      scatter([wide], { labels: false, cursor: "Wide-0", pinned: "Wide-1" }),
    ];
    // Tick labels are muted. Crosshair values have the color of their line.
    const muted = (part: Part | undefined) => part?.color === "muted" && part.text.trim() !== "";
    const isAxis = (row: Part[]) => row.some((part) => part.text.startsWith("$"));
    for (const item of models)
      for (const [width, height] of [
        [30, 4],
        [36, 8],
      ] as const) {
        const { lines } = scatterView(item, width, height);
        const across = lines.findLast(isAxis)?.filter(muted) ?? [];
        const up = lines.filter((row) => !isAxis(row) && muted(row[0]));
        const name = `${item.cursor} at ${width}x${height}`;
        expect(across.length, name).toBeGreaterThanOrEqual(2);
        expect(up.length, name).toBeGreaterThanOrEqual(2);
      }
  });
});

describe("labels", () => {
  test("follow the best score, one per row", () => {
    const block = scatterView(scatter(three), 80, 20);
    const rows = ["Alpha", "Beta", "Gamma"].map((name) => labelRow(block, name));
    expect(rows).toEqual(rows.toSorted((a, b) => a - b));
    expect(new Set(rows).size).toBe(3);
    expect(Math.min(...rows)).toBeGreaterThan(0);
  });

  test("an uncrowded label sits on the row of its best point", () => {
    const block = scatterView(scatter(three), 80, 20);
    const best = glyphs(block, "•", red).toSorted((a, b) => a.y - b.y)[0];
    expect(labelRow(block, "Alpha")).toBe(best?.y ?? -1);
  });

  test("a full plot keeps every label in order", () => {
    for (const [width, height] of [
      [58, 10],
      [80, 20],
      [140, 40],
    ] as const) {
      const count = height - 2;
      const block = scatterView(scatter(crowd(count)), width, height);
      const names = textOf(block).flatMap((row) => row.match(/Model \d+/g) ?? []);
      expect(names).toEqual(crowd(count).map((item) => item.name));
    }
  });

  test("crowded labels spread to both sides of their points", () => {
    // Far apart colors, so that every line keeps the plain point glyph.
    const colors = [
      red,
      green,
      blue,
      { dark: "#ffff00", light: "#777700" },
      { dark: "#ff00ff", light: "#770077" },
    ];
    const lines = colors.map((color, i) =>
      line(
        `Model ${i}`,
        [
          [0.02 * 1.6 ** i, 30],
          [2 * 1.6 ** i, 40 - i / 10],
        ],
        { color },
      ),
    );
    const block = scatterView(scatter(lines), 80, 20);
    const best = lines.map((item) => Math.min(...glyphs(block, "•", item.color).map(({ y }) => y)));
    expect(new Set(best).size).toBe(1);
    const rows = lines.map((item) => labelRow(block, item.name));
    const [point = 0] = best;
    expect(rows).toEqual([point - 2, point - 1, point, point + 1, point + 2]);
  });

  test("the cursor, pinned and strong lines keep their labels when rows run out", () => {
    const lines = crowd(30).map((item, i) => (i === 29 ? { ...item, strong: true } : item));
    const block = scatterView(
      scatter(lines, { cursor: "Model 25-0", pinned: "Model 27-1" }),
      80,
      10,
    );
    const names = textOf(block).flatMap((row) => row.match(/Model \d+/g) ?? []);
    expect(names).toHaveLength(8);
    expect(names.slice(0, 5)).toEqual(crowd(5).map((item) => item.name));
    expect(names.slice(5)).toEqual(["Model 25", "Model 27", "Model 29"]);
    expect(textOf(block).join("\n")).toContain("✚Model 25");
    expect(textOf(block).join("\n")).toContain("◆Model 27");
    expect(textOf(block).join("\n")).toContain("▌Model 29");
  });

  test("a strong label is bold on the selected background", () => {
    const block = scatterView(scatter([alpha, { ...beta, strong: true }, gamma]), 80, 20);
    const marked = block.lines.flat().filter((part) => part.bg);
    expect(marked.map((part) => part.text).join("")).toStartWith("▌Beta");
    expect(marked.every((part) => part.bg === "selected" && part.bold)).toBe(true);
  });

  test("a label of low opacity is gray", () => {
    const block = scatterView(scatter([alpha, { ...beta, labelOpacity: 0.2 }]), 80, 20);
    const part = (name: string) => block.lines.flat().find((item) => item.text.includes(name));
    expect(part("Beta")?.color).toBe("muted");
    expect(part("Alpha")?.color).toBe(red);
  });

  test("the column adapts to the width and to the names", () => {
    const longest = line("DeepSeek V4.1 Flash 1214", [[1, 50]]);
    expect(textOf(scatterView(scatter([longest]), 94, 20)).join("")).toContain(longest.name);
    const narrow = textOf(scatterView(scatter([longest]), 62, 20)).join("\n");
    expect(narrow).toContain("DeepSeek V4.1");
    expect(narrow).toContain("…");
    const rightmost = (name: string) => {
      const block = scatterView(scatter([line(name, [[100, 50]])]), 94, 20);
      return glyphs(block, "•")[0]?.x ?? 0;
    };
    expect(rightmost("A")).toBeGreaterThan(rightmost(longest.name));
  });

  test("off: the plot takes the full width", () => {
    const at = (labels: boolean) => {
      const block = scatterView(scatter([line("Edge", [[100, 50]])], { labels }), 80, 20);
      return { block, x: glyphs(block, "•")[0]?.x };
    };
    expect(at(false).x).toBe(79);
    expect(textOf(at(false).block).join("")).not.toContain("Edge");
    expect(at(true).x).toBeLessThan(75);
    expect(textOf(at(true).block).join("")).toContain("Edge");
  });

  test("without room for a column the chosen lines are named on the first line", () => {
    const model = scatter(three, { cursor: "Gamma-1", pinned: "Beta-0" });
    const block = scatterView(model, 40, 12);
    expect(textOf(block)[0]).toContain("✚Gamma ◆Beta");
    expect(textOf(block).slice(1).join("")).not.toContain("Gamma");
    expect(click(block, find(block, "Beta").x, 0)).toEqual({ type: "family", family: "Beta" });
    // The cursor line keeps its name longest, cut when it must be.
    const tight = scatterView(model, 30, 6);
    expect(textOf(tight)[0]).toContain("✚Gamma");
    expect(textOf(tight)[0]).not.toContain("Beta");
  });

  test("a leader joins the best point and its label", () => {
    const block = scatterView(scatter([line("Solo", [[0.1, 30]])]), 80, 20);
    const [point] = glyphs(block, "•");
    const label = find(block, "Solo");
    expect(label.y).toBe(point?.y ?? -1);
    const cells = cellsOf(block.lines[label.y] ?? []).slice((point?.x ?? 0) + 2, label.x - 1);
    expect(cells.length).toBeGreaterThan(10);
    expect(cells.every((cell) => isBraille(cell.char) && cell.color === "rule")).toBe(true);
  });

  test("a leader remains when the best point is at the right end of the axis", () => {
    const block = scatterView(scatter([line("Edge", [[100, 50]])]), 80, 20);
    const label = find(block, "Edge");
    expect(cellsOf(block.lines[label.y] ?? [])[label.x - 2]).toMatchObject({ color: "rule" });
  });
});

describe("names beside the lines", () => {
  /** Colored cells of the plot that are a point, not a name. */
  const marks = (block: Block, right: number) =>
    where(
      block,
      (cell) => /[•●▲■○△□▼×*▽]/.test(cell.char) && typeof cell.color === "object",
    ).filter(({ x }) => x < right);
  const besideHits = (block: Block) =>
    block.hits.filter((hit) => hit.action.type === "point" && hit.width > 3);

  test("each stands nearest to a point of its own line, and the column stays", () => {
    const block = scatterView({ ...scatter(three), names: "both" }, 100, 24);
    const column = Math.min(
      ...block.hits.flatMap((h) => (h.action.type === "family" ? [h.x] : [])),
    );
    const found = besideHits(block).map((hit) => {
      const cells = cellsOf(block.lines[hit.y] ?? []).slice(hit.x, hit.x + hit.width);
      const gap = (x: number) => Math.max(0, hit.x - x, x - (hit.x + hit.width - 1));
      const nearest = marks(block, column).toSorted(
        (a, b) => gap(a.x) + 2 * Math.abs(a.y - hit.y) - gap(b.x) - 2 * Math.abs(b.y - hit.y),
      )[0];
      expect(nearest?.cell.color).toBe(cells[0]?.color as Shade);
      return cells.map((cell) => cell.char).join("");
    });
    expect(found.toSorted()).toEqual(["Alpha", "Beta", "Gamma"]);
    for (const name of found) expect(textOf(block).join("\n").split(name)).toHaveLength(3);
  });

  test("cover no point, at any size", () => {
    for (const [width, height] of [
      [58, 10],
      [80, 20],
      [140, 40],
    ] as const) {
      const plain = scatterView(scatter(crowd(12)), width, height);
      const named = scatterView({ ...scatter(crowd(12)), names: "both" }, width, height);
      expect(points(named)).toEqual(points(plain));
      expectBounds(named, width, height);
    }
  });

  test("go with the labels", () => {
    const block = scatterView({ ...scatter(three, { labels: false }), names: "both" }, 100, 24);
    expect(besideHits(block)).toEqual([]);
  });
});

describe("a quiet plot", () => {
  const model = scatter([alpha, { ...beta, opacity: 0.1, labelOpacity: 0 }, gamma], {
    cursor: "Alpha-1",
    frontier: [
      { x: 0.1, y: 22 },
      { x: 10, y: 62 },
    ],
  });
  test("keeps the values of the cursor at both axes, without lines across the plot", () => {
    const loud = textOf(scatterView(model, 80, 20)).join("\n");
    const quiet = textOf(scatterView({ ...model, quiet: true }, 80, 20)).join("\n");
    expect(loud).toMatch(/[╌╎]/);
    expect(quiet).not.toMatch(/[╌╎─│]/);
    expect(quiet).toContain("✚");
    expect(tickRow(scatterView({ ...model, quiet: true }, 80, 20))).toContain("$1");
  });

  test("has no line, name or shape for an item without a label", () => {
    const block = scatterView({ ...model, names: "beside", quiet: true }, 80, 20);
    expect(textOf(block).join("")).not.toContain("Beta");
    expect(where(block, (c) => isBraille(c.char) && c.color === "rule")).toEqual([]);
    const gray = where(block, (c) => c.color === "muted" && !/[\d$. ]/.test(c.char));
    expect(gray.map(({ cell }) => cell.char)).toEqual(beta.points.map(() => "•"));
  });
});

describe("clicks", () => {
  test("a label toggles its family over the whole column", () => {
    const block = scatterView(scatter(three), 80, 20);
    for (const item of three) {
      const { x, y } = find(block, item.name);
      const expected = { type: "family", family: item.family };
      expect(click(block, x, y)).toEqual(expected);
      expect(click(block, x - 1, y)).toEqual(expected);
      expect(click(block, 79, y)).toEqual(expected);
    }
  });

  test("a point selects its variant, with one cell to each side", () => {
    const block = scatterView(scatter(three, { labels: false }), 80, 20);
    for (const item of three) {
      const marks = glyphs(block, "•", item.color);
      expect(marks).toHaveLength(3);
      for (const [i, { x, y }] of marks.toSorted((a, b) => a.x - b.x).entries())
        for (const offset of [-1, 0, 1])
          expect(click(block, x + offset, y)).toEqual({ type: "point", id: `${item.family}-${i}` });
    }
    expect(click(block, 10, 1)).toBeUndefined();
  });

  test("adjacent points select the one under the pointer", () => {
    const left = line("Left", [[1, 50]], { color: red });
    const right = line("Right", [[1.15, 50]], { color: green });
    const block = scatterView(scatter([left, right], { labels: false }), 80, 20);
    const [a] = glyphs(block, "•", red);
    const [b] = glyphs(block, "•", green);
    expect(b?.x).toBe((a?.x ?? 0) + 1);
    expect(click(block, a?.x ?? -1, a?.y ?? -1)).toEqual({ type: "point", id: "Left-0" });
    expect(click(block, b?.x ?? -1, b?.y ?? -1)).toEqual({ type: "point", id: "Right-0" });
  });

  test("the point drawn on top owns a shared cell", () => {
    const same = (family: string, color: Shade, change: Partial<ScatterLine> = {}) =>
      line(family, [[1, 50]], { color, ...change });
    const owner = (model: ScatterModel) => {
      const block = scatterView({ ...model, labels: false }, 80, 20);
      const [at] = where(block, (cell) => POINTS.includes(cell.char));
      return click(block, at?.x ?? -1, at?.y ?? -1);
    };
    const lines = [same("A", red), same("B", green), same("C", blue, { strong: true })];
    const id = (family: string) => ({ type: "point", id: `${family}-0` });
    expect(owner(scatter(lines))).toEqual(id("C"));
    expect(owner(scatter(lines, { pinned: "B-0" }))).toEqual(id("B"));
    expect(owner(scatter(lines, { pinned: "B-0", cursor: "A-0" }))).toEqual(id("A"));
    // Without emphasis the line with the better rank wins.
    expect(owner(scatter([same("A", red), same("B", green)]))).toEqual(id("A"));
  });

  test("every target lies on its glyph or name", () => {
    for (const [width, height] of [
      [30, 4],
      [36, 8],
      [80, 19],
      [140, 33],
    ] as const) {
      const block = scatterView(scatter(three, { cursor: "Alpha-0" }), width, height);
      for (const { x, y, width: size, action } of block.hits) {
        const cells = cellsOf(block.lines[y] ?? []).slice(x, x + size);
        const text = cells.map((cell) => cell.char).join("");
        if (action.type === "family") expect(text).toContain(action.family);
        else expect(cells.some((cell) => POINTS.includes(cell.char))).toBe(true);
      }
    }
  });

  test("adjacent cells of one style share a part", () => {
    const key = (part: Part | undefined) =>
      JSON.stringify([part?.color, part?.bold ?? false, part?.bg]);
    const block = scatterView(scatter(three, { cursor: "Alpha-1" }), 80, 19);
    for (const row of block.lines.slice(1, -1))
      for (const [i, part] of row.entries())
        if (i > 1 && !part.text.startsWith(" ")) expect(key(part)).not.toBe(key(row[i - 1]));
  });
});
