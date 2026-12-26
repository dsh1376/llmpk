import { describe, expect, test } from "bun:test";
import type { Bar, BarGroup, BarModel, Shade } from "../../src/slop/types.ts";
import { barView } from "../../src/tui/bars.ts";
import { widthOf } from "../../src/tui/layout.ts";
import type { Block } from "../../src/tui/text.ts";

const red: Shade = { dark: "#ff0000", light: "#aa0000" };
const green: Shade = { dark: "#00ff00", light: "#007700" };

const EFFORTS = [
  ["low", "L", 0.73],
  ["medium", "M", 0.78],
  ["high", "H", 0.84],
  ["xhigh", "X", 0.89],
  ["max", "Mx", 0.95],
] as const;
/** One bar per value, from the low effort up. Ids are `family-effort`. */
function group(family: string, values: number[], change: Partial<BarGroup> = {}): BarGroup {
  const bars = values.map((value, i): Bar => {
    const [effort, short, strength] = EFFORTS[i] ?? ["persistent", "P", 1];
    const id = `${family}-${effort}`;
    return { id, effort, short, value, text: String(value), strength, opacity: 1 };
  });
  return { id: family, family, name: family, color: red, bars, ...change };
}
/** The high end is 1000 and the largest value of the tests is 800. */
function chart(groups: BarGroup[], change: Partial<BarModel> = {}): BarModel {
  return {
    kind: "bars",
    chart: "tokens-task",
    title: "Tokens per task",
    unit: "output tokens",
    grouped: true,
    high: 1000,
    max: 800,
    ticks: [0, 200, 400, 600, 800, 1000].map((value) => ({ value, label: String(value) })),
    groups,
    ...change,
  };
}
const alpha = group("Alpha", [100, 200, 300, 400, 800]);
const beta = group("Beta", [200, 400, 600], { color: green });
const gamma = group("Gamma", [50, 60, 70, 80, 90]);
/** Six models of five efforts: 30 bars. */
const many = Array.from({ length: 6 }, (_, i) =>
  group(`Model ${i}`, [100, 200, 300, 400 + i, 500 + i]),
);

const textOf = (block: Block) => block.lines.map((row) => row.map((part) => part.text).join(""));
const rowWith = (block: Block, text: string) =>
  textOf(block).findIndex((row) => row.includes(text));
const at = (block: Block, y: number, text: string) => {
  const row = textOf(block)[y] ?? "";
  return widthOf(row.slice(0, row.indexOf(text)));
};
const click = (block: Block, x: number, y: number): unknown =>
  block.hits.findLast((hit) => hit.y === y && x >= hit.x && x < hit.x + hit.width)?.action;
const point = (family: string, effort: string) => ({ type: "point", id: `${family}-${effort}` });
const familyOf = (family: string) => ({ type: "family", family });
/** Cells of block shades in a row. */
const barCells = (row = "") => row.match(/[▒▓█]+/)?.[0].length ?? 0;
/** Rows of one bar each, whose value follows the bar. The bar of a model row ends its row. */
const barRows = (block: Block) => textOf(block).filter((row) => /[▒▓█] \S/.test(row));
const scrollbar = (block: Block) =>
  block.lines
    .slice(1)
    .map((row) => row.at(-1)?.text ?? "")
    .join("");

function expectBounds(block: Block, width: number, height: number) {
  expect(block.lines).toHaveLength(height);
  for (const row of textOf(block)) expect(widthOf(row)).toBeLessThanOrEqual(width);
  for (const hit of block.hits) {
    expect(hit.x).toBeGreaterThanOrEqual(0);
    expect(hit.width).toBeGreaterThan(0);
    expect(hit.x + hit.width).toBeLessThanOrEqual(width);
    expect(hit.y).toBeGreaterThanOrEqual(1);
    expect(hit.y).toBeLessThan(height);
  }
}

describe("size", () => {
  const picked = { cursor: "Beta-medium", pinned: "Alpha-max" };
  const models = [
    chart([alpha, beta, gamma], picked),
    chart([...many, alpha, beta], picked),
    chart(
      [alpha, beta].flatMap((item) =>
        item.bars.map((bar) => ({ ...item, id: bar.id, bars: [bar] })),
      ),
      { ...picked, grouped: false },
    ),
  ];

  test("fills every width from 30 to 300 and every height from 4 to 100", () => {
    for (const model of models) {
      for (let width = 30; width <= 300; width += 1)
        for (const height of [4, 5, 9, 19, 45])
          expectBounds(barView(model, width, height), width, height);
      for (let height = 4; height <= 100; height += 1)
        for (const width of [30, 36, 58, 80, 140, 300])
          expectBounds(barView(model, width, height), width, height);
    }
  });

  test("survives degenerate data", () => {
    const long = "Very long model name ".repeat(12);
    const huge = group("Huge", [1, 2]);
    const inputs: Record<string, BarModel> = {
      "no groups": chart([]),
      "one bar": chart([group("One", [5])]),
      zeros: chart([group("Zero", [0, 0])], { max: 0, high: 0 }),
      "eight efforts": chart([group("Eight", [1, 2, 3, 4, 5, 6, 7, 8])]),
      "long texts": chart([
        { ...huge, bars: huge.bars.map((bar) => ({ ...bar, text: "9".repeat(90) })) },
      ]),
      "long, CJK and control characters": chart(
        [group(long, [1, 2]), group("通义千问超大规模推理模型", [3]), group("line\nbreak\t", [4])],
        { unit: long, cursor: `${long}-low` },
      ),
      "unknown cursor and pin": chart(many, { cursor: "none", pinned: "missing" }),
    };
    for (const [name, model] of Object.entries(inputs))
      for (const [width, height] of [
        [30, 4],
        [36, 8],
        [58, 10],
        [80, 19],
        [200, 60],
      ] as const) {
        const block = barView(model, width, height);
        expectBounds(block, width, height);
        expect(textOf(block).join(""), name).not.toMatch(/NaN|undefined|Infinity/);
      }
  });
});

describe("one row per effort", () => {
  const block = barView(chart([alpha, beta]), 80, 12);
  const rows = textOf(block).slice(1, 9);

  test("shows every effort with its letter and value, and each name once", () => {
    expect(rows.map((row) => row.trim().split(/\s+/).at(-1))).toEqual([
      ...["100", "200", "300", "400", "800"],
      ...["200", "400", "600"],
    ]);
    expect(rows.map((row) => row.match(/ (L|M|H|X|Mx) /)?.[1])).toEqual([
      ...["L", "M", "H", "X", "Mx"],
      ...["L", "M", "H"],
    ]);
    expect(
      textOf(block)
        .join("\n")
        .match(/Alpha|Beta/g),
    ).toEqual(["Alpha", "Beta"]);
  });

  test("sizes each bar by its value over the high end of the axis", () => {
    const lengths = rows.map(barCells);
    const full = (lengths[4] ?? 0) / 0.8;
    expect(full).toBeGreaterThan(55);
    for (const [i, value] of [100, 200, 300, 400, 800, 200, 400, 600].entries())
      expect(Math.abs((lengths[i] ?? 0) - (value / 1000) * full)).toBeLessThanOrEqual(1);
    // A value that rounds to nothing still shows, and zero does not.
    const small = textOf(barView(chart([group("Small", [1, 0])]), 80, 6));
    expect(small.slice(1, 3).map(barCells)).toEqual([1, 0]);
  });

  test("puts the axis ticks where bars of those values end", () => {
    const header = textOf(block)[0] ?? "";
    const start = at(block, 1, "▒");
    const full = barCells(textOf(block)[5]) / 0.8;
    for (const value of [200, 600, 1000]) {
      const label = String(value);
      const center = header.indexOf(` ${label}`) + 1 + Math.floor(label.length / 2);
      expect(Math.abs(center - (start + (value / 1000) * full))).toBeLessThanOrEqual(2);
    }
  });

  test("fades weaker efforts with lighter shades", () => {
    expect(rows.slice(0, 5).map((row) => row.match(/[▒▓█]/)?.[0])).toEqual([
      "▒",
      "▒",
      "▓",
      "▓",
      "█",
    ]);
  });

  test("uses the model color, and gray for a dim bar", () => {
    const dim = { ...beta, bars: beta.bars.map((bar) => ({ ...bar, opacity: 0.25 })) };
    const view = barView(chart([alpha, dim]), 80, 12);
    const colors = view.lines
      .flat()
      .filter((part) => /[▒▓█]/.test(part.text))
      .map((part) => part.color);
    expect(colors).toEqual([...Array(5).fill(red), ...Array(3).fill("muted")]);
    const name = view.lines.flat().find((part) => part.text.startsWith("Beta"));
    expect(name?.color).toBe("muted");
  });

  test("a bar selects its point and a name toggles its family", () => {
    const view = barView(chart([alpha, beta]), 80, 12);
    expect(click(view, at(view, 1, "Alpha"), 1)).toEqual(familyOf("Alpha"));
    expect(click(view, at(view, 1, "▒"), 1)).toEqual(point("Alpha", "low"));
    expect(click(view, 79, 1)).toEqual(point("Alpha", "low"));
    // Below the name the whole row belongs to the bar.
    expect(click(view, 2, 2)).toEqual(point("Alpha", "medium"));
    expect(click(view, 2, 6)).toEqual(familyOf("Beta"));
    expect(click(view, 30, 8)).toEqual(point("Beta", "high"));
  });

  test("keeps one bar per row when the models are not grouped", () => {
    const groups = [alpha, beta].flatMap((item) =>
      item.bars.map((bar) => ({ ...item, id: bar.id, bars: [bar] })),
    );
    const view = barView(chart(groups, { grouped: false, cursor: "Beta-high" }), 80, 5);
    const shown = textOf(view).slice(1);
    for (const row of shown) expect(row).toMatch(/(Alpha|Beta)\s+(L|M|H|X|Mx)\s+[▒▓█]+ \d+/);
    expect(shown.filter((row) => row.startsWith("▌Beta"))).toHaveLength(1);
    expect(scrollbar(view)).toContain("┃");
  });
});

describe("one row per model", () => {
  const model = chart(many);
  const table = barView(model, 100, 12);

  test("takes over when the bars do not fit, and shows every model", () => {
    expect(barRows(barView(model, 100, 31))).toHaveLength(30);
    const names = textOf(table).flatMap((row) => row.match(/Model \d/g) ?? []);
    expect(names).toEqual(many.map((item) => item.name));
    expect(barRows(table)).toEqual([]);
    expect(scrollbar(table)).not.toContain("┃");
  });

  test("lists the values by effort, then as a range, then the largest", () => {
    const columns = barView(chart([alpha, beta]), 100, 3);
    expect(textOf(columns)[0]).toMatch(/L +M +H +X +Mx/);
    expect(textOf(columns)[1]).toMatch(/Alpha +100 +200 +300 +400 +800/);
    // A model without an effort shows a dash there.
    expect(textOf(columns)[2]).toMatch(/Beta +200 +400 +600 +- +-/);
    const range = barView(chart([alpha, beta]), 50, 3);
    expect(textOf(range)[1]).toContain("100 → 800");
    expect(textOf(range)[2]).toContain("200 → 600");
    // Long names leave no room for a range.
    const named = [alpha, beta].map((item) => ({ ...item, name: `${item.name} preview` }));
    const long = [alpha, beta].map((item) => ({ ...item, name: `Gemini 4 ${item.name}` }));
    expect(textOf(barView(chart(long), 70, 3))[0]).toContain("output tokens, low → high");
    const largest = barView(chart(named), 30, 3);
    expect(textOf(largest).join("")).not.toContain("→");
    expect(textOf(largest)[1]).toContain(" 800 ");
    expect(textOf(largest)[2]).toContain(" 600 ");
  });

  test("draws a bar to the lowest value and a lighter one on to the highest", () => {
    const view = barView(chart([alpha, beta, group("One", [400])]), 100, 4);
    const tracks = textOf(view)
      .slice(1)
      .map(
        (row) =>
          /(█+)(▒*)/
            .exec(row)
            ?.slice(1)
            .map((run) => run.length) ?? [],
      );
    const [[low = 0, rest = 0] = [], [betaLow = 0, betaRest = 0] = [], one = []] = tracks;
    // Alpha runs from 100 to 800, which is the largest value of the chart and ends the track.
    const cells = low + rest;
    expect(cells).toBeGreaterThan(40);
    expect(Math.abs(low - cells / 8)).toBeLessThan(2);
    expect(Math.abs(betaLow - cells / 4)).toBeLessThan(2);
    expect(Math.abs(betaLow + betaRest - (cells * 3) / 4)).toBeLessThan(2);
    expect(one).toEqual([one[0] as number, 0]);
    expect(widthOf(textOf(view)[1] ?? "")).toBe(100);
    const inks = view.lines[1]?.filter((part) => /[█▒]/.test(part.text)).map((part) => part.color);
    expect(inks).toEqual([red, red]);
  });

  test("labels the end of the axis with the largest value", () => {
    const view = barView(chart([alpha, beta], { max: 800 }), 100, 3);
    const header = textOf(view)[0] ?? "";
    const row = textOf(view)[1] ?? "";
    expect(header).toEndWith("800");
    // The end label closes where the mark of the largest value ends.
    expect(widthOf(header)).toBe(widthOf(row.trimEnd()));
    expect(header).not.toContain("1000");
    // A tick is at its value over the largest value, not over the high end.
    const start = row.lastIndexOf("800 ") + 4;
    const full = row.trimEnd().length - start - 2;
    expect(Math.abs(header.indexOf("400") + 1 - (start + full / 2))).toBeLessThanOrEqual(2);
  });

  test("selects points by value or bar, and families by name", () => {
    const view = barView(chart([alpha, beta]), 100, 3);
    expect(click(view, at(view, 1, "Alpha"), 1)).toEqual(familyOf("Alpha"));
    expect(click(view, at(view, 1, "300"), 1)).toEqual(point("Alpha", "high"));
    expect(click(view, at(view, 2, "400"), 2)).toEqual(point("Beta", "medium"));
    // A click on the bar selects the effort whose value is nearest.
    const start = (textOf(view)[1] ?? "").indexOf("█");
    const last = widthOf((textOf(view)[1] ?? "").trimEnd()) - 1;
    for (const [i, [effort]] of EFFORTS.entries()) {
      const value = alpha.bars[i]?.value ?? 0;
      const x = start + Math.round((value / 800) * (last - start));
      expect(click(view, x, 1)).toEqual(point("Alpha", effort));
    }
    expect(click(view, start, 1)).toEqual(point("Alpha", "low"));
    const range = barView(chart([alpha, beta]), 50, 3);
    expect(click(range, at(range, 1, "100 → 800"), 1)).toBeUndefined();
  });

  test("gives the opened bars their own axis, up to the high end", () => {
    const view = barView(chart(many, { cursor: "Model 3-high" }), 80, 20);
    const first = textOf(view).indexOf(barRows(view)[0] ?? "");
    const axis = textOf(view)[first - 1] ?? "";
    for (const [offset, value] of [
      [1, 200],
      [3, 400],
    ] as const) {
      const row = textOf(view)[first + offset] ?? "";
      const end = row.search(/[▒▓█]/) + barCells(row);
      const label = String(value);
      const center = axis.indexOf(label) + Math.floor(label.length / 2);
      expect(Math.abs(center - end), label).toBeLessThanOrEqual(1);
    }
  });

  test("opens the cursor's and the pinned model below when rows remain", () => {
    const picked = { cursor: "Model 3-high", pinned: "Model 1-low" };
    const view = barView(chart(many, picked), 80, 20);
    const below = textOf(view).slice(8);
    expect(below.filter((row) => barCells(row))).toHaveLength(10);
    expect(below.join("\n")).toMatch(/Model 3[\s\S]*Model 1/);
    expect(below.find((row) => row.startsWith("▌"))).toContain("▓");
    expect(click(view, 30, rowWith(view, "▌    "))).toEqual(point("Model 3", "high"));
    // Room for one model only goes to the cursor's.
    const short = barView(chart(many, picked), 80, 13);
    expect(barRows(short)).toHaveLength(5);
    expect(textOf(short).slice(8).join("\n")).toContain("Model 3");
    const none = barView(chart(many, picked), 80, 12);
    expect(barRows(none)).toEqual([]);
  });

  test("dim models are gray", () => {
    const dim = { ...beta, bars: beta.bars.map((bar) => ({ ...bar, opacity: 0.25 })) };
    const view = barView(chart([alpha, dim]), 100, 3);
    const second = view.lines[2] ?? [];
    expect(second.filter((part) => part.color === green)).toEqual([]);
    expect(second.find((part) => part.text.startsWith("Beta"))?.color).toBe("muted");
    expect(view.lines[1]?.some((part) => part.color === red)).toBe(true);
  });
});

describe("cursor and pin", () => {
  const sizes = [
    [100, 8],
    [50, 8],
    [30, 8],
    [80, 40],
  ] as const;

  test("differ by their marks in every form, and show their values", () => {
    const picked = { cursor: "Model 2-medium", pinned: "Model 4-high" };
    for (const [width, height] of sizes) {
      const view = barView(chart(many, picked), width, height);
      const marked = (mark: string) => textOf(view).find((row) => row.startsWith(mark));
      expect(marked("▌"), `${width}x${height}`).toContain("200");
      expect(marked("◆"), `${width}x${height}`).toContain("300");
    }
  });

  test("mark their efforts on the track with two shapes", () => {
    const picked = { cursor: "Alpha-medium", pinned: "Alpha-xhigh" };
    const view = barView(chart([alpha, beta], picked), 100, 3);
    const row = textOf(view)[1] ?? "";
    const track = row.slice(row.lastIndexOf("800") + 3);
    expect(track).toContain("✚");
    expect(track).toContain("◆");
    expect(track.indexOf("✚")).toBeLessThan(track.indexOf("◆"));
    const marked = view.lines[1]?.filter((part) => /[✚◆]/.test(part.text) && part.color === red);
    expect(marked?.every((part) => part.bold)).toBe(true);
  });

  test("on one bar show the pin", () => {
    for (const [width, height] of sizes) {
      const picked = { cursor: "Alpha-high", pinned: "Alpha-high" };
      const view = barView(chart([alpha, beta], picked), width, height);
      expect(textOf(view).join("")).toContain("◆");
      expect(textOf(view).join("")).not.toMatch(/[▌✚]/);
      // The row still has the background of the cursor.
      expect(view.lines.flat().some((part) => part.bg === "selected")).toBe(true);
    }
  });

  test("the cursor row has the selected background", () => {
    const view = barView(chart([alpha, beta], { cursor: "Beta-low" }), 100, 3);
    expect(view.lines[2]?.every((part) => part.bg === "selected")).toBe(true);
    expect(view.lines[1]?.some((part) => part.bg)).toBe(false);
  });
});

describe("scrolling", () => {
  test("keeps the cursor in view for every bar", () => {
    for (const [width, height] of [
      [36, 4],
      [36, 5],
      [100, 5],
    ] as const)
      for (const item of many)
        for (const bar of item.bars) {
          const view = barView(chart(many, { cursor: bar.id }), width, height);
          const chosen = textOf(view).filter((row) => row.startsWith("▌"));
          expect(chosen, bar.id).toHaveLength(1);
          expect(chosen[0]).toContain(item.name);
          expect(scrollbar(view)).toContain("┃");
          expect(view.hits.map((hit) => hit.action.type)).not.toContain("scroll");
        }
  });

  test("follows the pin without a cursor, else starts at the top", () => {
    const pinned = barView(chart(many, { pinned: "Model 5-low" }), 36, 4);
    expect(textOf(pinned).join("")).toContain("Model 5");
    expect(textOf(barView(chart(many), 36, 4))[1]).toContain("Model 0");
  });

  test("names a model again when its first rows are above the view", () => {
    // One model keeps one row per effort while the table would not be shorter.
    const tall = group("Tall", [1, 2, 3, 4, 5, 6, 7, 8]);
    const groups = tall.bars.map((bar) => ({ ...tall, id: bar.id, bars: [bar] }));
    const single = barView(chart(groups, { grouped: false, cursor: "Tall-persistent" }), 80, 4);
    expect(
      textOf(single)
        .slice(1)
        .every((row) => row.includes("Tall")),
    ).toBe(true);
  });

  test("takes its column widths from all models, not only the visible ones", () => {
    const wide = group("Much longer name", [999999]);
    const groups = [alpha, beta, gamma, wide];
    const first = textOf(barView(chart(groups, { cursor: "Alpha-low" }), 100, 3));
    const last = textOf(barView(chart(groups, { cursor: "Much longer name-low" }), 100, 3));
    expect(first[0]).toBe(last[0] ?? "");
  });
});

describe("names and header", () => {
  test("shows the unit in every form", () => {
    for (const [width, height] of [
      [30, 4],
      [36, 5],
      [50, 12],
      [100, 12],
      [140, 40],
    ] as const)
      for (const model of [chart([alpha, beta]), chart(many, { cursor: "Model 1-low" })])
        expect(textOf(barView(model, width, height))[0]).toStartWith(" output tokens");
    const long = chart([alpha, beta], { unit: "output tokens, full index run" });
    expect(textOf(barView(long, 120, 3))[0]).toContain("output tokens, full index run");
    expect(textOf(barView(long, 80, 3))[0]).toContain("output tokens, full index run");
  });

  test("keeps the end of names that would otherwise look alike", () => {
    const names = ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen", "Claude"];
    const groups = names.map((name) => group(name, [1, 2]));
    for (const height of [6, 20]) {
      const view = barView(chart(groups), 30, height);
      const shown = textOf(view)
        .slice(1)
        .flatMap((row) => row.match(/^.(\S.*?)\s{2,}/)?.[1] ?? [])
        .filter((name) => name.startsWith("Gem"));
      expect(shown).toHaveLength(3);
      expect(new Set(shown).size).toBe(3);
      expect(shown.every((name) => name.includes("…"))).toBe(true);
    }
  });

  test("fits CJK names by cell width", () => {
    const groups = [group("通义千问超大规模推理模型", [1, 2]), group("豆包大模型", [3])];
    for (const [width, height] of [
      [30, 4],
      [80, 12],
    ] as const) {
      const view = barView(chart(groups), width, height);
      expectBounds(view, width, height);
      expect(textOf(view).join("")).toContain("通义千问");
      // Ten cells: whole when the name column allows, else cut between characters.
      expect(textOf(view).join("")).toContain(width < 40 ? "豆包大模…" : "豆包大模型");
    }
  });
});
