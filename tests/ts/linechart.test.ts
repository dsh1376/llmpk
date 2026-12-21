import { describe, expect, test } from "bun:test";
import { widthOf } from "../../src/tui/layout.ts";
import {
  type ChartSeries,
  chartCapacity,
  type LineChartOptions,
  lineChart,
} from "../../src/tui/linechart.ts";
import type { Action, Block, Part } from "../../src/tui/text.ts";

const usd = (value: number) => `$${value}`;
const percent = (value: number) => `${Number((value * 100).toFixed(1))}%`;
const options = (change: Partial<LineChartOptions> = {}): LineChartOptions => ({
  width: 78,
  height: 21,
  selected: 0,
  xTitle: "Cost per task",
  yTitle: "Intelligence",
  formatX: usd,
  formatY: String,
  ...change,
});
const series = (label: string, points: [number, number][], dark?: string): ChartSeries => ({
  label,
  color: dark ? { dark } : undefined,
  points: points.map(([x, y], i) => ({ mode: `mode ${i}`, x, y })),
});
const alpha = series(
  "Alpha",
  [
    [0.1, 20],
    [1, 45],
    [10, 60],
  ],
  "#ff0000",
);
const beta = series(
  "Beta",
  [
    [0.05, 10],
    [0.5, 30],
    [4, 40],
  ],
  "#00ff00",
);
const gamma = series(
  "Gamma",
  [
    [0.2, 12],
    [2, 22],
    [20, 25],
  ],
  "#0000ff",
);
const models = [beta, alpha, gamma];

const textOf = (block: Block) => block.lines.map((line) => line.map((part) => part.text).join(""));
/** One entry per terminal cell; wide characters fill two. */
const cellsOf = (line: Part[]) =>
  line.flatMap((part) =>
    [...part.text].flatMap((char) =>
      Array.from({ length: Bun.stringWidth(char) }, () => ({ ...part, char })),
    ),
  );
const isBraille = (char: string) => char > "\u2800" && char <= "\u28ff";
/** The app resolves a click with the last hit that covers the cell. */
const click = (block: Block, x: number, y: number): Action | undefined =>
  block.hits.findLast((hit) => hit.y === y && x >= hit.x && x < hit.x + hit.width)?.action;
const find = (block: Block, text: string) => {
  const y = textOf(block).findIndex((line) => line.includes(text));
  const line = textOf(block)[y] ?? "";
  return { x: widthOf(line.slice(0, line.indexOf(text))), y };
};
const glyphs = (block: Block, glyph: string, dark?: string) =>
  block.lines.flatMap((line, y) =>
    cellsOf(line).flatMap((cell, x) =>
      cell.char === glyph && (!dark || (typeof cell.color === "object" && cell.color.dark === dark))
        ? [{ x, y, cell }]
        : [],
    ),
  );
const expectBounds = (block: Block, width: number, height: number) => {
  expect(block.lines).toHaveLength(height);
  for (const line of textOf(block)) expect(widthOf(line)).toBeLessThanOrEqual(width);
  for (const hit of block.hits) {
    expect(hit.x).toBeGreaterThanOrEqual(0);
    expect(hit.width).toBeGreaterThan(0);
    expect(hit.x + hit.width).toBeLessThanOrEqual(width);
    expect(hit.y).toBeGreaterThanOrEqual(1);
    expect(hit.y).toBeLessThanOrEqual(height - 2);
  }
};
const crowd = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    series(`Model ${String(i).padStart(2, "0")}`, [
      [1 + i, 50],
      [2 + i, 50 + i / 100],
    ]),
  );

describe("size", () => {
  test("fills the requested size at every width and height", () => {
    for (let width = 30; width <= 200; width += 1)
      for (const height of [4, 5, 6, 9, 10, 11, 21, 33, 60])
        expectBounds(lineChart(models, options({ width, height, selected: 1 })), width, height);
    for (let height = 4; height <= 60; height += 1)
      for (const width of [30, 55, 56, 78, 94, 200])
        expectBounds(lineChart(models, options({ width, height, selected: 1 })), width, height);
  });

  test("survives degenerate data", () => {
    const long = "Very long model name ".repeat(12);
    const inputs: Record<string, ChartSeries[]> = {
      "one point": [series("One", [[1, 50]])],
      "one point at zero": [series("Zero", [[1, 0]])],
      "same x": [
        series("Same x", [
          [2, 10],
          [2, 20],
        ]),
      ],
      "same y": [
        series("Same y", [
          [1, 7],
          [9, 7],
        ]),
      ],
      "free models": [
        series("Free", [
          [0, 10],
          [3, 20],
        ]),
        series("All free", [[0, 15]]),
      ],
      "long and CJK": [
        series(long, [[1, 50]]),
        series("通义千问超大规模推理模型".repeat(5), [[2, 60]]),
        series("line\nbreak\t", [[3, 40]]),
      ],
      "more series than rows": crowd(80),
      "no series": [],
    };
    for (const [name, input] of Object.entries(inputs))
      for (const [width, height] of [
        [30, 4],
        [36, 6],
        [56, 10],
        [78, 21],
        [200, 60],
      ] as const)
        for (const selected of [-3, 0, 1, 999]) {
          const block = lineChart(
            input,
            options({ width, height, selected, xTitle: long, yTitle: long }),
          );
          expectBounds(block, width, height);
          expect(textOf(block).join(""), name).not.toMatch(/NaN|undefined|Infinity/);
        }
  });

  test("bounds very long tick labels", () => {
    const wide = (value: number) => `${value} 每百万个词元的价格`.repeat(4);
    for (const [width, height] of [
      [30, 4],
      [78, 21],
    ] as const)
      expectBounds(
        lineChart(models, options({ width, height, formatX: wide, formatY: wide })),
        width,
        height,
      );
  });

  test("clamps the selection", () => {
    expect(glyphs(lineChart(models, options({ selected: 99 })), "●", "#0000ff")).toHaveLength(3);
    expect(glyphs(lineChart(models, options({ selected: -1 })), "●", "#00ff00")).toHaveLength(3);
  });
});

describe("labels", () => {
  test("follow the best score, one per row", () => {
    const block = lineChart(models, options());
    const rows = ["Alpha", "Beta", "Gamma"].map((label) => find(block, label).y);
    expect(rows).toEqual(rows.toSorted((a, b) => a - b));
    expect(new Set(rows).size).toBe(3);
    expect(Math.min(...rows)).toBeGreaterThan(0);
  });

  test("an uncrowded label sits on the row of its best point", () => {
    const block = lineChart(models, options());
    const best = glyphs(block, "•", "#ff0000").at(0);
    expect(find(block, "Alpha").y).toBe(best?.y ?? -1);
  });

  test("a full chart keeps every label in order inside the plot", () => {
    for (const [width, height] of [
      [56, 10],
      [78, 21],
      [120, 40],
    ] as const) {
      const count = chartCapacity(width, height);
      const block = lineChart(crowd(count), options({ width, height, selected: 2 }));
      const names = textOf(block).flatMap((line) => line.match(/Model \d+/g) ?? []);
      expect(names).toEqual(
        crowd(count)
          .map((item) => item.label)
          .toReversed(),
      );
    }
  });

  test("crowded labels stay close to their points on both sides", () => {
    const block = lineChart(
      [...crowd(5), series("Low", [[1, 0]]), series("High", [[1, 100]])],
      options(),
    );
    const point = glyphs(block, "•").filter(({ y }) => y > 5 && y < 15)[0]?.y ?? -1;
    const rows = crowd(5).map((item) => find(block, item.label).y);
    for (const row of rows) expect(Math.abs(row - point)).toBeLessThanOrEqual(3);
  });

  test("the selected series stays when there are more series than rows", () => {
    const block = lineChart(crowd(80), options({ selected: 0 }));
    expect(textOf(block).join("\n")).toContain("▌Model 00");
    expect(click(block, find(block, "Model 00").x, find(block, "Model 00").y)).toEqual({
      type: "series",
      index: 0,
    });
  });

  test("only the selected label has the marker and background", () => {
    const block = lineChart(models, options({ selected: 1 }));
    expect(textOf(block).filter((line) => line.includes("▌"))).toHaveLength(1);
    const marked = block.lines.flat().filter((part) => part.bg);
    expect(marked.map((part) => part.text).join("")).toStartWith("▌Alpha");
    expect(marked.every((part) => part.bg === "selected")).toBe(true);
  });

  test("the column adapts to the width and to the names", () => {
    const longest = series("DeepSeek V4.1 Flash 1214", [[1, 50]]);
    expect(textOf(lineChart([longest], options({ width: 94, height: 33 }))).join("")).toContain(
      "DeepSeek V4.1 Flash 1214",
    );
    const narrow = textOf(lineChart([longest], options())).join("\n");
    expect(narrow).toContain("DeepSeek V4.1");
    expect(narrow).toContain("…");
    const plotWidth = (input: ChartSeries[]) => {
      const row = lineChart(input, options({ width: 94 })).lines.find((line) =>
        line.some((part) => part.text.includes("·")),
      );
      return cellsOf(row ?? []).findLastIndex((cell) => cell.char === "·");
    };
    expect(plotWidth([series("A", [[1, 50]])])).toBeGreaterThan(plotWidth([longest]));
  });

  test("a series without a color uses the text tone", () => {
    const block = lineChart([series("Plain", [[1, 50]]), alpha], options({ selected: 1 }));
    const part = block.lines.flat().find((item) => item.text.includes("Plain"));
    expect(part?.color).toBe("text");
    expect(glyphs(block, "•")[0]?.cell.color).toBe("text");
  });
});

describe("compact charts", () => {
  test("draw the selected series without labels", () => {
    for (const [width, height] of [
      [36, 6],
      [55, 21],
      [120, 9],
    ] as const) {
      expect(chartCapacity(width, height)).toBe(1);
      const block = lineChart(models, options({ width, height, selected: 1 }));
      expect(glyphs(block, "●")).toHaveLength(3);
      expect(glyphs(block, "•")).toHaveLength(0);
      expect(textOf(block).join("")).not.toMatch(/Alpha|Beta|Gamma|▌/);
      expect(new Set(block.hits.map((hit) => JSON.stringify(hit.action)))).toEqual(
        new Set([JSON.stringify({ type: "series", index: 1 })]),
      );
    }
  });

  test("put the cost title at the end of the first line when it fits", () => {
    const block = lineChart(models, options({ width: 36, height: 6 }));
    expect(textOf(block)[0]).toEndWith("Cost per task");
    expect(widthOf(textOf(block)[0] ?? "")).toBe(36);
    const cramped = options({ width: 36, height: 6, yTitle: "Intelligence index score" });
    expect(textOf(lineChart(models, cramped))[0]?.trim()).toBe("Intelligence index score");
  });

  test("capacity grows with the height", () => {
    expect(chartCapacity(56, 10)).toBeGreaterThan(1);
    expect(chartCapacity(78, 21)).toBeGreaterThanOrEqual(11);
    expect(chartCapacity(94, 33)).toBeGreaterThan(chartCapacity(94, 21));
  });
});

describe("axes", () => {
  const xLabels = (block: Block) => (textOf(block).at(-1) ?? "").split(/\s{1,}/).filter(Boolean);
  const spanning = (from: number, to: number) => [
    series("Span", [
      [from, 10],
      [to, 60],
    ]),
  ];

  test("titles are strong", () => {
    const block = lineChart(models, options());
    const title = block.lines[0]?.find((part) => part.text.includes("Intelligence"));
    expect(title).toMatchObject({ color: "strong", bold: true });
    const cost = block.lines.at(-1)?.find((part) => part.text.includes("Cost per task"));
    expect(cost?.color).toBe("strong");
    expect(find(block, "Cost per task").x).toBe(find(block, "Alpha").x);
  });

  test("cost ticks are 1-2-5 decades and do not touch", () => {
    for (const [from, to] of [
      [0.0001, 0.003],
      [0.008, 25],
      [0.0001, 900],
      [2, 5],
      [3, 3],
      [2, 2],
    ] as const)
      for (const width of [30, 36, 78, 120]) {
        const block = lineChart(spanning(from, to), options({ width, xTitle: "" }));
        const labels = xLabels(block);
        expect(labels.length, `${from} to ${to} at ${width}`).toBeGreaterThanOrEqual(2);
        const values = labels.map((label) => Number(label.slice(1)));
        expect(values).toEqual(values.toSorted((a, b) => a - b));
        for (const value of values) expect(value.toExponential()).toMatch(/^[125]e/);
      }
  });

  test("token counts get ticks", () => {
    const tokens = (value: number) => (value >= 1000 ? `${value / 1000}k` : String(value));
    const block = lineChart(spanning(9_000, 640_000), options({ formatX: tokens, xTitle: "" }));
    expect(xLabels(block)).toContain("10k");
    expect(xLabels(block)).toContain("500k");
  });

  test("a tick label is over the points with its value", () => {
    const input = [
      series("Ticks", [
        [1, 10],
        [10, 30],
        [100, 60],
      ]),
    ];
    const block = lineChart(input, options());
    const axis = block.lines.length - 1;
    const points = glyphs(block, "●").toSorted((a, b) => a.x - b.x);
    for (const [i, label] of ["$1 ", "$10 ", "$100"].entries()) {
      const at = textOf(block)[axis]?.indexOf(label) ?? -99;
      expect(Math.abs(at + 1 - (points[i]?.x ?? -1))).toBeLessThanOrEqual(1);
    }
  });

  test("score ticks are round and have dotted gridlines", () => {
    const block = lineChart(spanning(0.01, 20), options());
    const rows = textOf(block).filter((line) => /^ *\d+ ·/.test(line));
    expect(rows.map((line) => Number.parseInt(line, 10))).toEqual([60, 50, 40, 30, 20, 10]);
    expect(glyphs(block, "·").every(({ cell }) => cell.color === "rule")).toBe(true);
  });

  test("fractional scores get distinct percent ticks", () => {
    const input = [
      series("Fraction", [
        [1, 0.412],
        [5, 0.455],
      ]),
    ];
    for (const [width, height] of [
      [36, 6],
      [78, 21],
    ] as const) {
      const block = lineChart(input, options({ width, height, formatY: percent }));
      const labels = textOf(block).flatMap((line) => line.match(/^ *([\d.]+)% /)?.[1] ?? []);
      expect(labels.length).toBeGreaterThanOrEqual(1);
      expect(new Set(labels).size).toBe(labels.length);
      for (const label of labels) {
        expect(Number(label)).toBeGreaterThan(40);
        expect(Number(label)).toBeLessThan(47);
      }
    }
  });

  test("a zero score gets no negative ticks", () => {
    for (const height of [6, 21]) {
      const zero = lineChart([series("Zero", [[1, 0]])], options({ height }));
      const labels = textOf(zero).flatMap((line) => line.match(/^ *(-?[\d.]+) /)?.[1] ?? []);
      expect(labels).toContain("0");
      expect(labels.filter((label) => label.startsWith("-"))).toEqual([]);
    }
  });

  test("two costs in one narrow decade both get a tick", () => {
    const block = lineChart(spanning(0.0001, 0.0002), options({ width: 30, height: 8 }));
    expect(xLabels(block)).toEqual(["$0.0001", "$0.0002"]);
  });

  test("rounded labels never repeat on the score axis", () => {
    const input = [
      series("Close", [
        [1, 0.451],
        [5, 0.462],
      ]),
    ];
    const whole = (value: number) => `${Math.round(value * 100)}%`;
    const labels = textOf(lineChart(input, options({ formatY: whole }))).flatMap(
      (line) => line.match(/^ *(\d+%) /)?.[1] ?? [],
    );
    expect(labels).toEqual(["46%"]);
  });
});

describe("lines", () => {
  test("rise with the score", () => {
    const rising = series("Rising", [
      [0.1, 10],
      [1, 30],
      [10, 50],
    ]);
    const block = lineChart([rising], options());
    const tops = new Map<number, number>();
    block.lines.slice(1, -1).forEach((line, y) => {
      cellsOf(line).forEach((cell, x) => {
        const line = isBraille(cell.char) && cell.color === "text";
        if ((line || cell.char === "●") && !tops.has(x)) tops.set(x, y);
      });
    });
    const rows = [...tops].toSorted(([a], [b]) => a - b).map(([, y]) => y);
    expect(rows.length).toBeGreaterThan(30);
    expect(rows).toEqual(rows.toSorted((a, b) => b - a));
    expect(rows[0]).toBeGreaterThan((rows.at(-1) ?? 0) + 10);
  });

  test("points are dots, and larger and bold for the selected series", () => {
    const block = lineChart(models, options({ selected: 1 }));
    expect(glyphs(block, "●", "#ff0000")).toHaveLength(3);
    expect(glyphs(block, "●").every(({ cell }) => cell.bold)).toBe(true);
    expect(glyphs(block, "•", "#00ff00")).toHaveLength(3);
    expect(glyphs(block, "•").some(({ cell }) => cell.bold)).toBe(false);
  });

  test("same-color models repeat distinct point shapes beside their labels", () => {
    const block = lineChart(
      [alpha, { ...beta, color: alpha.color }, gamma],
      options({ selected: 2 }),
    );
    const marks = ["Alpha", "Beta"].map((label) => {
      const { x, y } = find(block, label);
      const cells = cellsOf(block.lines[y] ?? []);
      expect(cells[x - 1]?.char).toBe(" ");
      const mark = cells[x - 2]?.char ?? "";
      expect(mark.trim()).not.toBe("");
      const points = glyphs(block, mark).filter((point) => point.x < x - 2);
      expect(points).toHaveLength(3);
      for (const point of points)
        expect(click(block, point.x, point.y)).toEqual({
          type: "series",
          index: label === "Alpha" ? 0 : 1,
        });
      return mark;
    });
    expect(new Set(marks).size).toBe(2);
  });

  test("the selected label identifies its dot among same-color lines", () => {
    const block = lineChart([alpha, { ...beta, color: alpha.color }], options());
    expect(textOf(block).join("\n")).toContain("●▌Alpha");
  });

  test("the selected line leaves other models' points visible and clickable", () => {
    const across = series(
      "Across",
      [
        [1, 50],
        [100, 50],
      ],
      "#ff0000",
    );
    const middle = series("Middle", [[10, 50]], "#00ff00");
    const block = lineChart([across, middle], options());
    const points = glyphs(block, "•", "#00ff00");
    expect(points).toHaveLength(1);
    for (const { x, y } of points) expect(click(block, x, y)).toEqual({ type: "series", index: 1 });
  });

  test("the selected series covers an identical one", () => {
    const twin = { ...alpha, label: "Twin", color: { dark: "#123456" } };
    for (const input of [
      [alpha, twin],
      [twin, alpha],
    ]) {
      const selected = input.indexOf(twin);
      const block = lineChart(input, options({ selected }));
      const plot = block.lines.slice(1, -1).flatMap((line) => cellsOf(line).slice(0, 55));
      const colors = new Set(plot.map((cell) => cell.color).filter((c) => typeof c === "object"));
      expect([...colors]).toEqual([twin.color]);
    }
  });

  test("a leader joins the best point and its label", () => {
    const block = lineChart(models, options({ selected: 1 }));
    const label = find(block, "▌Alpha");
    const best = glyphs(block, "●")[0];
    const between = cellsOf(block.lines[label.y] ?? []).slice((best?.x ?? 0) + 2, label.x);
    expect(between.length).toBeGreaterThan(0);
    expect(between.every((cell) => isBraille(cell.char) && cell.color === "rule")).toBe(true);
  });

  test("a leader remains when the best point is at the right edge of a wide range", () => {
    const wide = series("Wide", [
      [0.0001, 10],
      [900_000, 60],
    ]);
    const block = lineChart([wide], options());
    const label = find(block, "▌Wide");
    expect(cellsOf(block.lines[label.y] ?? [])[label.x - 1]).toMatchObject({ color: "rule" });
  });

  test("adjacent cells of one style share a part", () => {
    const key = (part: Part | undefined) =>
      JSON.stringify([part?.color, part?.bold ?? false, part?.bg]);
    const block = lineChart(models, options({ selected: 1 }));
    for (const line of block.lines)
      for (const [i, part] of line.entries())
        if (i > 1 && !part.text.startsWith(" ")) expect(key(part)).not.toBe(key(line[i - 1]));
  });
});

describe("clicks", () => {
  test("a label selects its series over the full column", () => {
    const block = lineChart(models, options({ selected: 1 }));
    for (const [index, item] of models.entries()) {
      const { x, y } = find(block, item.label);
      const expected = { type: "series", index } as const;
      expect(click(block, x, y)).toEqual(expected);
      expect(click(block, x - 1, y)).toEqual(expected);
      expect(click(block, 77, y)).toEqual(expected);
    }
  });

  test("a point selects its series", () => {
    const block = lineChart(models, options({ selected: 1 }));
    const targets = [
      { index: 0, points: glyphs(block, "•", "#00ff00") },
      { index: 1, points: glyphs(block, "●") },
      { index: 2, points: glyphs(block, "•", "#0000ff") },
    ];
    for (const { index, points } of targets)
      for (const { x, y } of points)
        for (const offset of [-1, 0, 1])
          expect(click(block, x + offset, y)).toEqual({ type: "series", index });
    expect(click(block, 40, 1)).toBeUndefined();
  });

  test("clicking adjacent points selects the model at the pointer", () => {
    const left = series("Left", [[1, 50]], "#ff0000");
    const right = series("Right", [[1.05, 50]], "#00ff00");
    const block = lineChart([left, right], options());
    const a = glyphs(block, "●")[0];
    const b = glyphs(block, "•")[0];
    expect(b?.x).toBe((a?.x ?? 0) + 1);
    expect(click(block, b?.x ?? -1, b?.y ?? -1)).toEqual({ type: "series", index: 1 });
  });

  test("the selected series wins where targets overlap", () => {
    const near = (label: string) => series(label, [[1, 50]]);
    for (const selected of [0, 1, 2]) {
      const block = lineChart([near("A"), near("B"), near("C")], options({ selected }));
      const point = glyphs(block, "●")[0];
      expect(click(block, point?.x ?? -1, point?.y ?? -1)).toEqual({
        type: "series",
        index: selected,
      });
    }
  });
});
