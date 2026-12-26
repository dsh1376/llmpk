import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type {
  BalanceModel,
  RankRow,
  ShareModel,
  ShareSeries,
  UsageModel,
} from "../../src/slop/types.ts";
import { type Action, type Block, type Line, lineWidth } from "../../src/tui/text.ts";
import type { Ink } from "../../src/tui/theme.ts";
import { usageView } from "../../src/tui/usageview.ts";

// The size sweep renders large charts, which can take over 5 seconds on a slow machine.
setDefaultTimeout(30_000);

const RED = "#ff0000";
const GREEN = "#00ff00";
const BLUE = "#0000ff";
const COLORS = [RED, GREEN, BLUE, "#ffff00", "#ff00ff", "#00ffff"];
const NAMES = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];

/** One series per list of daily shares, in stacking order. */
const seriesOf = (shares: number[][], colors = COLORS): ShareSeries[] =>
  shares.map((list, i) => ({
    id: (NAMES[i] ?? `series ${i}`).toLowerCase(),
    name: NAMES[i] ?? `series ${i}`,
    color: { dark: colors[i % colors.length] ?? RED, light: colors[i % colors.length] ?? RED },
    shares: list,
  }));
/** The same shares on every day. */
const flat = (days: number, ...shares: number[]) =>
  shares.map((share) => Array<number>(days).fill(share));
const dayNames = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  );
const label = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function base(series: ShareSeries[]) {
  const days = dayNames(series[0]?.shares.length ?? 0);
  return {
    title: "Usage",
    days,
    dayLabels: days.map(label),
    observed: days.map(() => true),
    series,
    notes: [],
  };
}
const rank = (series: ShareSeries[]): RankRow[] =>
  series.map((item, i) => ({
    id: item.id,
    rank: `${i + 1}`,
    name: item.name,
    color: item.color,
    ratio: (item.shares[0] ?? 0) / 100,
    share: `${item.shares[0] ?? 0}.0%`,
    change: `+${i}.5pp`,
    perTurn: "",
  }));
function shareModel(series: ShareSeries[], change: Partial<ShareModel> = {}): ShareModel {
  return {
    ...base(series),
    kind: "share",
    chart: "models",
    caption: "Daily share of turns",
    range: "Jan 1 – Jan 30 · UTC",
    rankingTitle: "30-day averages",
    ranking: rank(series),
    stats: {
      title: "Selected harnesses",
      coverage: "Priced 88.4%",
      items: [
        ["Input / turn", "1.2M"],
        ["Completed", "92.3%"],
      ],
    },
    ...change,
  };
}
function balanceModel(series: ShareSeries[], change: Partial<BalanceModel> = {}): BalanceModel {
  const shown = change.day ?? (series[0]?.shares.length ?? 0) - 1;
  return {
    ...base(series),
    kind: "balance",
    chart: "balance",
    pair: series.length === 2,
    shown,
    scores: series.map((item) => ({
      id: item.id,
      name: item.name,
      color: item.color,
      share: `${(item.shares[shown] ?? 0).toFixed(1)}%`,
    })),
    lead: series.length === 2 ? { day: "Jan 3", value: "+60.0", leader: "Alpha leads" } : undefined,
    caption: "Jan 3 · UTC",
    ...change,
  };
}

const textOf = (block: Block) => block.lines.map((line) => line.map((part) => part.text).join(""));
const screen = (block: Block) => textOf(block).join("\n");
const inkOf = (ink?: Ink) => (ink === undefined ? "" : typeof ink === "string" ? ink : ink.dark);
/** One entry per character. Every glyph of a chart is one cell wide. */
const cellsOf = (line: Line = []) =>
  line.flatMap((part) =>
    [...part.text].map((char) => ({
      char,
      fg: inkOf(part.color),
      bg: inkOf(part.bg),
      bold: Boolean(part.bold),
    })),
  );
type Cell = ReturnType<typeof cellsOf>[number];
/** The app resolves a click with the last hit that covers the cell. */
const click = (block: Block, x: number, y: number): Action | undefined =>
  block.hits.findLast((hit) => hit.y === y && x >= hit.x && x < hit.x + hit.width)?.action;
const dayHits = (block: Block) =>
  block.hits.flatMap((hit) =>
    hit.action.type === "day" ? [{ ...hit, day: hit.action.index }] : [],
  );
const focusHits = (block: Block) =>
  block.hits.flatMap((hit) => (hit.action.type === "focus" ? [{ ...hit, id: hit.action.id }] : []));

/** The cells of the plot, found by its day targets. Columns count from its left edge. */
function plot(block: Block) {
  const hits = dayHits(block);
  const rows = [...new Set(hits.map((hit) => hit.y))];
  const left = Math.min(...hits.map((hit) => hit.x));
  const width = Math.max(...hits.map((hit) => hit.x + hit.width)) - left;
  const lines = rows.map((y) => cellsOf(block.lines[y]).slice(left, left + width));
  const column = (x: number) => lines.map((line) => line[x] as Cell);
  /** Columns that select a day. */
  const span = (day: number) => [
    ...new Set(
      hits
        .filter((hit) => hit.day === day)
        .flatMap((hit) => Array.from({ length: hit.width }, (_, i) => hit.x - left + i)),
    ),
  ];
  const guide = () =>
    Array.from({ length: width }, (_, x) => x).filter((x) =>
      column(x).some((cell) => cell.char === "┊" || cell.char === "┼"),
    );
  return { rows, left, width, lines, column, span, guide };
}
const BLOCKS = "▁▂▃▄▅▆▇█";
/** Eighths of a row that a color fills in one column of an area chart. */
const eighths = (column: Cell[], color: string) =>
  column.reduce((sum, cell) => {
    const lower = BLOCKS.indexOf(cell.char) + 1;
    if (lower) return sum + (cell.fg === color ? lower : 0) + (cell.bg === color ? 8 - lower : 0);
    // Letters and the guide stand on a full cell of their band.
    return sum + (cell.bg === color ? 8 : 0);
  }, 0);
const isBlank = (column: Cell[]) => column.every((cell) => cell.char === " " && !cell.bg);
const isBraille = (char: string) => char > "\u2800" && char <= "\u28ff";

describe("stacked area", () => {
  test.each([
    [40, 9],
    [60, 16],
    [80, 30],
  ])("fills each series by its share, in order from the bottom, at %ix%i", (width, height) => {
    const block = usageView(balanceModel(seriesOf(flat(3, 30, 50, 20))), width, height);
    const chart = plot(block);
    const full = chart.rows.length * 8;
    for (let x = 0; x < chart.width; x++) {
      const column = chart.column(x);
      for (const [color, share] of [
        [RED, 30],
        [GREEN, 50],
        [BLUE, 20],
      ] as const)
        expect(Math.abs(eighths(column, color) - (share / 100) * full)).toBeLessThanOrEqual(1);
      expect(eighths(column, RED) + eighths(column, GREEN) + eighths(column, BLUE)).toBe(full);
      // The first series is at the bottom, the last one at the top.
      expect(eighths(column.slice(-1), RED)).toBeGreaterThan(0);
      expect(eighths(column.slice(0, 1), BLUE)).toBeGreaterThan(0);
    }
    const labels = textOf(block).map((line) => line.slice(0, chart.left).trim());
    expect(labels).toContain("100%");
    expect(labels).toContain("0%");
  });

  test("labels quarters where the height permits", () => {
    const block = usageView(balanceModel(seriesOf(flat(3, 30, 50, 20))), 80, 24);
    for (const tick of ["100%", " 75%", " 50%", " 25%", "  0%"])
      expect(textOf(block).some((line) => line.startsWith(tick))).toBe(true);
  });

  // The heights give every remainder of the row count by four.
  test.each([20, 21, 22, 23])("puts each quarter label beside its share at %i lines", (height) => {
    const block = usageView(balanceModel(seriesOf(flat(3, 25, 25, 25, 25))), 80, height);
    const chart = plot(block);
    const labeled = chart.rows.flatMap((row, y) =>
      /^(25|50|75)%/.test((textOf(block)[row] ?? "").trim()) ? [y] : [],
    );
    const edges = chart.lines.flatMap((line, y) =>
      line.some((cell) => "▁▂▃▄▅▆▇".includes(cell.char)) ? [y] : [],
    );
    expect(labeled).toEqual(edges);
    expect(edges).toHaveLength(3);
  });

  test("leaves a gap blank and fills the column when one share is zero", () => {
    const series = seriesOf([
      [40, 100, 40, 40, 40],
      [30, 0, 30, 30, 30],
      [30, 0, 30, 30, 30],
    ]);
    const model = balanceModel(series, { observed: [true, true, false, true, true] });
    const chart = plot(usageView(model, 60, 12));
    for (const x of chart.span(2)) expect(isBlank(chart.column(x))).toBe(true);
    for (const x of chart.span(1))
      expect(eighths(chart.column(x), RED)).toBe(chart.rows.length * 8);
    expect(chart.span(2).length).toBeGreaterThan(0);
  });

  test("marks an observed day without any share, unlike a gap", () => {
    const series = seriesOf([
      [60, 0, 0],
      [40, 0, 0],
      [0, 0, 0],
    ]);
    const chart = plot(usageView(balanceModel(series, { observed: [true, true, false] }), 60, 12));
    for (const x of chart.span(1)) expect(chart.column(x).at(-1)?.char).toBe("▁");
    for (const x of chart.span(2)) expect(isBlank(chart.column(x))).toBe(true);
  });

  test("gives each day an equal span when the days are fewer than the columns", () => {
    const block = usageView(balanceModel(seriesOf(flat(7, 50, 30, 20))), 80, 20);
    const chart = plot(block);
    const widths = Array.from({ length: 7 }, (_, day) => chart.span(day).length);
    expect(widths.reduce((a, b) => a + b)).toBe(chart.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  });

  test("fills the plot with one day of data", () => {
    const block = usageView(balanceModel(seriesOf(flat(1, 50, 30, 20))), 40, 10);
    const chart = plot(block);
    expect(chart.span(0)).toHaveLength(chart.width);
    for (let x = 0; x < chart.width; x++) expect(eighths(chart.column(x), RED)).toBeGreaterThan(0);
    expect(screen(block)).toContain("Jan 1");
  });

  test("never averages away the inspected day", () => {
    const spike = Array.from({ length: 200 }, (_, day) => (day === 101 ? 100 : 40));
    const series = seriesOf([spike, spike.map((share) => 100 - share), Array(200).fill(0)]);
    const inspected = usageView(balanceModel(series, { day: 101 }), 45, 20);
    const chart = plot(inspected);
    const [x] = chart.span(101);
    expect(x).toBeDefined();
    const full = chart.rows.length * 8;
    expect(eighths(chart.column(x ?? 0), RED)).toBe(full);
    expect(chart.guide()).toEqual([x ?? -1]);
    expect(textOf(inspected).some((line) => line.includes(label(dayNames(200)[101] ?? "")))).toBe(
      true,
    );
    // Without the inspection the column shows the mean of its days.
    const mean = plot(usageView(balanceModel(series), 45, 20));
    expect(eighths(mean.column(x ?? 0), RED)).toBeLessThan(full);
  });

  test("shows the inspected gap as a guide without bands", () => {
    const series = seriesOf(flat(5, 50, 30, 20));
    const model = balanceModel(series, {
      day: 2,
      observed: [true, true, false, true, true],
    });
    const chart = plot(usageView(model, 60, 12));
    const [x] = chart.guide();
    expect(chart.span(2)).toContain(x ?? -1);
    expect(chart.column(x ?? 0).every((cell) => cell.char === "┊" && !cell.bg)).toBe(true);
  });

  test("marks each band at the inspected day with its key", () => {
    const block = usageView(balanceModel(seriesOf(flat(30, 40, 35, 25)), { day: 12 }), 80, 20);
    const chart = plot(block);
    const [x] = chart.guide();
    const marks = chart.column(x ?? 0).filter((cell) => cell.char !== "┊");
    expect(
      marks.map((cell) => `${cell.char} ${cell.bg}`).filter((mark) => /^[ABC] /.test(mark)),
    ).toEqual([`C ${BLUE}`, `B ${GREEN}`, `A ${RED}`]);
  });

  test("writes a name in each band that has room for it, and the key letter in the others", () => {
    // Gamma is wide enough for a letter on three days only.
    const short = (day: number) => day >= 10 && day < 13;
    const days = Array.from({ length: 30 }, (_, day) => day);
    const shares = [
      days.map(() => 60),
      days.map((day) => (short(day) ? 20 : 36)),
      days.map((day) => (short(day) ? 20 : 4)),
    ];
    const block = usageView(balanceModel(seriesOf(shares)), 80, 24);
    const lines = screen(block).split("\n").slice(3);
    const inBand = (name: string, color: string) =>
      plot(block).lines.some((line) =>
        line
          .map((cell) => (cell.bg === color ? cell.char : " "))
          .join("")
          .includes(name),
      );
    expect([inBand("Alpha", RED), inBand("Beta", GREEN), inBand("Gamma", BLUE)]).toEqual([
      true,
      true,
      false,
    ]);
    const letters = plot(block)
      .lines.flat()
      .filter((cell) => cell.char === "C");
    expect(letters.map((cell) => cell.bg)).toEqual([BLUE]);
    expect(screen(block)).toContain("C ");
    // The end of each band says its share of the last day. A band under 5% says nothing.
    expect(lines.filter((line) => /60% Alpha *$/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => /36% Beta *$/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => /4% Gamma *$/.test(line))).toHaveLength(0);
  });

  // An even split falls on the edge of two rows when the row count is even.
  test("shows the edge between two bands without color, at every height", () => {
    for (const height of [18, 19, 20, 21]) {
      const chart = plot(usageView(shareModel(seriesOf(flat(10, 50, 50))), 60, height));
      for (let x = 0; x < chart.width; x++)
        expect(chart.column(x).some((cell) => "▁▂▃▄▅▆▇".includes(cell.char))).toBe(true);
    }
  });

  test("separates bands of the same color with a line, at every height", () => {
    for (const height of [18, 19, 20, 21]) {
      const series = seriesOf(flat(10, 50, 50), [RED, RED]);
      const chart = plot(usageView(shareModel(series), 60, height));
      for (let x = 0; x < chart.width; x++)
        expect(chart.column(x).some((cell) => "▁─▔".includes(cell.char) && cell.bg === RED)).toBe(
          true,
        );
    }
  });

  test("dims the other series of a focus and keeps them visible", () => {
    const series = seriesOf(flat(10, 40, 35, 25));
    const chart = plot(usageView(balanceModel(series, { focus: "beta" }), 60, 16));
    const inks = new Set(chart.lines.flat().flatMap((cell) => [cell.fg, cell.bg]));
    expect(inks).toContain(GREEN);
    expect(inks).toContain("rule");
    expect(inks).not.toContain(RED);
    expect(inks).not.toContain(BLUE);
    const stale = plot(usageView(balanceModel(series, { focus: "gone" }), 60, 16));
    expect(stale.lines.flat().some((cell) => cell.fg === RED)).toBe(true);
  });

  test("keeps a thin focused series visible", () => {
    const series = seriesOf(flat(10, 60, 0.3, 39.7));
    const chart = plot(usageView(balanceModel(series, { focus: "beta" }), 60, 9));
    for (let x = 0; x < chart.width; x++)
      expect(eighths(chart.column(x), GREEN)).toBeGreaterThan(0);
  });

  test("puts the first and the last day on the axis", () => {
    const block = usageView(balanceModel(seriesOf(flat(90, 40, 35, 25))), 80, 16);
    const axis = textOf(block)[(plot(block).rows.at(-1) ?? 0) + 1] ?? "";
    expect(axis.trim().startsWith("Jan 1")).toBe(true);
    expect(axis.trim().endsWith("Mar 31")).toBe(true);
    expect(axis.trim().split(/\s{2,}/).length).toBeGreaterThan(2);
  });
});

describe("pair lines", () => {
  const series = seriesOf(flat(20, 80, 20));

  test.each([12, 13, 24, 25])("draws a line on each side of Even at %i lines", (height) => {
    const block = usageView(balanceModel(series), 80, height);
    const chart = plot(block);
    const even = chart.rows.findIndex((y) => (textOf(block)[y] ?? "").startsWith("Even"));
    // The middle of the middle row is exactly one half.
    expect(even).toBe((chart.rows.length - 1) / 2);
    expect(chart.lines[even]?.some((cell) => cell.char === "─" && cell.fg === "muted")).toBe(true);
    const rowsOf = (color: string) =>
      chart.lines.flatMap((line, y) =>
        line.some((cell) => isBraille(cell.char) && cell.fg === color) ? [y] : [],
      );
    expect(rowsOf(RED).every((y) => y < even)).toBe(true);
    expect(rowsOf(GREEN).every((y) => y > even)).toBe(true);
    expect(rowsOf(RED).length).toBeGreaterThan(0);
    expect(rowsOf(GREEN).length).toBeGreaterThan(0);
  });

  test("marks the shown day of both series with their keys", () => {
    for (const day of [undefined, 3]) {
      const block = usageView(balanceModel(series, { day }), 80, 24);
      const chart = plot(block);
      const markers = chart.lines.flatMap((line, y) =>
        line.flatMap((cell, x) => (cell.bg ? [{ x, y, key: cell.char, color: cell.bg }] : [])),
      );
      expect(markers.map(({ key, color }) => [key, color])).toEqual([
        ["A", RED],
        ["B", GREEN],
      ]);
      for (const marker of markers) expect(chart.span(day ?? 19)).toContain(marker.x);
    }
  });

  test("puts two markers of the same row side by side", () => {
    const chart = plot(usageView(balanceModel(seriesOf(flat(20, 50, 50))), 60, 16));
    const markers = chart.lines.flat().filter((cell) => cell.bg);
    expect(markers.map((cell) => cell.char).sort()).toEqual(["A", "B"]);
  });

  test("breaks the lines at gaps", () => {
    const observed = Array.from({ length: 12 }, (_, day) => day !== 5 && day !== 6);
    const block = usageView(balanceModel(seriesOf(flat(12, 70, 30)), { observed }), 80, 20);
    const chart = plot(block);
    for (const x of [...chart.span(5), ...chart.span(6)])
      expect(chart.column(x).some((cell) => isBraille(cell.char))).toBe(false);
    for (const x of chart.span(4))
      expect(chart.column(x).some((cell) => isBraille(cell.char))).toBe(true);
  });

  test("draws one observed day between gaps", () => {
    const observed = Array.from({ length: 9 }, (_, day) => day === 4);
    const model = balanceModel(seriesOf(flat(9, 70, 30)), { observed, shown: -1 });
    const chart = plot(usageView(model, 60, 16));
    expect(chart.lines.flat().some((cell) => isBraille(cell.char) && cell.fg === RED)).toBe(true);
  });

  test("dims the other line of a focus", () => {
    const chart = plot(usageView(balanceModel(series, { focus: "alpha" }), 60, 16));
    const lines = chart.lines.flat().filter((cell) => isBraille(cell.char));
    expect(new Set(lines.map((cell) => cell.fg))).toEqual(new Set([RED, "rule"]));
  });
});

describe("day targets", () => {
  test.each([
    ["a day spans columns", 7],
    ["a column holds days", 300],
  ])("select the day whose guide they hit when %s", (_, days) => {
    const series = seriesOf(flat(days, 40, 35, 25));
    const block = usageView(balanceModel(series), 70, 14);
    const chart = plot(block);
    const indexes = [...new Set(dayHits(block).map((hit) => hit.day))];
    expect(indexes.length).toBe(Math.min(days, chart.width));
    for (const day of indexes) {
      const [x] = plot(usageView(balanceModel(series, { day }), 70, 14)).guide();
      expect(chart.span(day)).toContain(x ?? -1);
    }
    // Every column of every plot row has a target.
    for (const y of chart.rows)
      for (let x = chart.left; x < chart.left + chart.width; x++)
        expect(click(block, x, y)?.type).toBe("day");
  });
});

describe("head to head", () => {
  test("shows each share in its color, and the lead of a pair between them", () => {
    const block = usageView(balanceModel(seriesOf(flat(3, 80, 20))), 80, 24);
    const scores = textOf(block).slice(0, 2);
    expect(scores[0]).toMatch(/^A Alpha +Jan 3 +B Beta$/);
    expect(scores[1]).toMatch(/^80\.0% +\+60\.0pp Alpha leads +20\.0%$/);
    for (const [share, color] of [
      ["80.0%", RED],
      ["20.0%", GREEN],
    ] as const) {
      const part = block.lines[1]?.find((item) => item.text === share);
      expect(inkOf(part?.color)).toBe(color);
      expect(part?.bold).toBe(true);
    }
    expect(screen(block)).toContain("Jan 3 · UTC");
  });

  test("toggles the focus of a series from its score", () => {
    const block = usageView(balanceModel(seriesOf(flat(3, 40, 35, 25))), 80, 24);
    for (const hit of focusHits(block)) {
      const text = (textOf(block)[hit.y] ?? "").slice(hit.x, hit.x + hit.width);
      const expected = { alpha: /Alpha|40\.0%/, beta: /Beta|35\.0%/, gamma: /Gamma|25\.0%/ };
      expect(text).toMatch(expected[hit.id as keyof typeof expected]);
    }
    expect(new Set(focusHits(block).map((hit) => hit.id))).toEqual(
      new Set(["alpha", "beta", "gamma"]),
    );
  });

  test.each([30, 36, 44, 58, 80, 140])("never cuts a share at %i cells", (width) => {
    for (const height of [4, 5, 8, 17, 33])
      for (const shares of [
        [48, 32, 20],
        [60, 40],
      ]) {
        const series = seriesOf(flat(30, ...shares));
        const long = balanceModel(
          series.map((item) => ({ ...item, name: `${item.name} Code Editor` })),
        );
        for (const share of long.scores)
          expect(screen(usageView(long, width, height))).toContain(share.share);
      }
  });

  test("keeps names on small screens", () => {
    const three = screen(usageView(balanceModel(seriesOf(flat(30, 48, 32, 20))), 36, 5));
    for (const name of ["A Alpha", "B Beta", "C Gamma"]) expect(three).toContain(name);
    const pair = screen(usageView(balanceModel(seriesOf(flat(30, 60, 40))), 36, 5));
    for (const name of ["A Alpha", "B Beta"]) expect(pair).toContain(name);
  });
});

describe("models and harnesses", () => {
  const series = seriesOf(flat(30, 50, 30, 20));

  test("lists the ranking below the chart with its columns", () => {
    const model = shareModel(series, {
      ranking: rank(series).map((row, i) => ({ ...row, perTurn: `${i + 1}.0K` })),
    });
    const block = usageView(model, 80, 30);
    const lines = textOf(block);
    expect(screen(block)).toContain("Daily share of turns");
    expect(screen(block)).toContain("Jan 1 – Jan 30 · UTC");
    const header = lines.findIndex((line) => line.includes("30-day averages"));
    expect(lines[header]).toMatch(/Per turn +Share +Change/);
    expect(lines[header + 1]).toMatch(/^ 1 A Alpha +█+ +1\.0K +50\.0% +\+0\.5pp$/);
    expect(lines[header + 2]).toMatch(/^ 2 B Beta +█+ +2\.0K +30\.0% +\+1\.5pp$/);
    expect(header).toBeGreaterThan(plot(block).rows.at(-1) ?? lines.length);
    const filled = (line = "") => [...line].filter((char) => char === "█").length;
    expect(filled(lines[header + 1])).toBeGreaterThan(filled(lines[header + 3]));
  });

  test("toggles the focus of a series from its ranking row", () => {
    const block = usageView(shareModel(series), 80, 30);
    const lines = textOf(block);
    for (const item of series) {
      const y = lines.findIndex((line) => line.includes(` ${item.name} `) && /\+\d/.test(line));
      expect(click(block, 1, y)).toEqual({ type: "focus", id: item.id });
      expect(click(block, (lines[y] ?? "").length - 1, y)).toEqual({ type: "focus", id: item.id });
    }
  });

  test("highlights the focused row and dims the others", () => {
    const block = usageView(shareModel(series, { focus: "beta" }), 80, 30);
    const row = (name: string) =>
      block.lines.findLast((line) => line.some((part) => part.text.startsWith(name))) ?? [];
    expect(row("Beta").every((part) => part.bg === "selected")).toBe(true);
    expect(row("Beta")[0]?.text).toBe("▌");
    expect(inkOf(row("Alpha").find((part) => part.text.startsWith("Alpha"))?.color)).toBe("muted");
    expect(row("Alpha").some((part) => inkOf(part.color) === RED)).toBe(false);
  });

  test("shows the stats as label and value pairs", () => {
    const text = screen(usageView(shareModel(series), 80, 30));
    for (const value of ["Selected harnesses", "Priced 88.4%", "Input / turn", "1.2M", "92.3%"])
      expect(text).toContain(value);
  });

  test("puts the ranking beside the chart from 100 cells", () => {
    const beside = (width: number) => {
      const block = usageView(shareModel(series), width, 30);
      const y = textOf(block).findIndex((line) => line.includes("A Alpha "));
      return plot(block).rows.includes(y);
    };
    expect(beside(100)).toBe(true);
    expect(beside(140)).toBe(true);
    expect(beside(99)).toBe(false);
  });

  test("drops the stats first, then ranking rows, and never the chart", () => {
    const six = shareModel(seriesOf(flat(30, 30, 25, 20, 12, 8, 5)));
    const tall = screen(usageView(six, 80, 40));
    expect(tall).toContain("Input / turn");
    expect(tall).toContain("Zeta");
    const middle = screen(usageView(six, 80, 18));
    expect(middle).not.toContain("Input / turn");
    expect(middle).toContain("Zeta");
    for (const [width, height] of [
      [80, 10],
      [36, 5],
      [30, 4],
    ] as const) {
      const block = usageView(six, width, height);
      expect(plot(block).rows.length).toBeGreaterThanOrEqual(2);
      expect(screen(block)).toContain("A Alpha");
      expect(screen(block)).not.toContain("Zeta");
    }
  });

  test("always shows the focused row, also when the list does not fit", () => {
    const six = seriesOf(flat(30, 30, 25, 20, 12, 8, 5));
    for (const [width, height] of [
      [36, 5],
      [30, 4],
      [80, 10],
      [120, 6],
    ] as const) {
      const block = usageView(shareModel(six, { focus: "zeta" }), width, height);
      expect(screen(block)).toContain("F Zeta");
      expect(focusHits(block).map((hit) => hit.id)).toContain("zeta");
    }
    expect(screen(usageView(shareModel(six), 80, 10))).toMatch(/\d of 6/);
  });
});

test("replaces the chart of an empty selection with its message", () => {
  const empty = "No reported usage for this selection.";
  const share = shareModel([], { empty, ranking: [] });
  const balance = balanceModel(seriesOf(flat(3, 0, 0)), {
    empty,
    observed: [false, false, false],
    shown: -1,
    scores: [
      { id: "alpha", name: "Alpha", color: { dark: RED, light: RED }, share: "—" },
      { id: "beta", name: "Beta", color: { dark: GREEN, light: GREEN }, share: "—" },
    ],
  });
  for (const model of [share, balance]) {
    const block = usageView(model, 60, 12);
    expect(screen(block)).toContain(empty);
    expect(dayHits(block)).toEqual([]);
    expect(screen(block)).not.toContain("100%");
  }
  expect(screen(usageView(balance, 60, 12))).toContain("Alpha");
});

test("keeps its size and its targets inside it, at every size", () => {
  const three = seriesOf(flat(290, 48, 32, 20));
  const pair = seriesOf(flat(40, 60, 40));
  const many = seriesOf(
    Array.from({ length: 40 }, () => Array<number>(30).fill(2.5)),
    COLORS,
  ).map((item, i) => ({ ...item, id: `id ${i}`, name: `模型 ${i} — a rather long model name` }));
  const gaps = Array.from({ length: 40 }, (_, day) => day % 7 > 1);
  const models: UsageModel[] = [
    balanceModel(three),
    balanceModel(three, { day: 144, focus: "gamma" }),
    balanceModel(pair, { day: 8, observed: gaps }),
    balanceModel(pair, {
      observed: Array<boolean>(40).fill(false),
      shown: -1,
      lead: { day: "No reports", value: "—", leader: "No reports from both" },
    }),
    shareModel(many, { focus: "id 33" }),
    shareModel(seriesOf(flat(1, 100)), { day: 0 }),
    shareModel([], { empty: "No reported usage.", ranking: [] }),
  ];
  const broken: string[] = [];
  for (const width of [30, 31, 36, 45, 58, 80, 99, 100, 140, 201, 300])
    for (const height of [4, 5, 6, 8, 12, 15, 17, 24, 33, 57, 100])
      for (const [i, model] of models.entries()) {
        const block = usageView(model, width, height);
        const at = `model ${i} at ${width}x${height}`;
        if (block.lines.length !== height) broken.push(`${at}: ${block.lines.length} lines`);
        if (block.lines.some((line) => lineWidth(line) > width)) broken.push(`${at}: too wide`);
        const outside = block.hits.some(
          (hit) =>
            hit.x < 0 || hit.y < 0 || hit.y >= height || hit.width < 1 || hit.x + hit.width > width,
        );
        if (outside) broken.push(`${at}: hit outside`);
      }
  expect(broken).toEqual([]);
});
