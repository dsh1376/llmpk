import { afterAll, beforeAll, expect, test } from "bun:test";
import { col, type Row } from "../../src/model.ts";
import { detailLines } from "../../src/tui/details.ts";
import type { BoardState } from "../../src/tui/state.ts";
import { addLab, LAB, LAB_ROWS, labState } from "./lab.ts";

let remove: () => void;
beforeAll(() => {
  remove = addLab();
});
afterAll(() => remove());

const [MAX, , BRAVO, CEDAR] = LAB_ROWS as [Row, Row, Row, Row];
const text = (row: Row, state: BoardState = labState(), width = 60) =>
  detailLines(LAB, state, row, width).map((line) =>
    line
      .map((part) => part.text)
      .join("")
      .trimEnd(),
  );
/** The lines of a section: from its heading to the next empty line. */
function section(lines: string[], heading: string): string[] {
  const start = lines.findIndex((line) => line.startsWith(heading));
  if (start < 0) return [];
  const end = lines.indexOf("", start);
  return lines.slice(start, end < 0 ? undefined : end);
}

test("stack parts show with their share, and the total only when the table does not show it", () => {
  const cost = section(text(BRAVO), "COST PER TASK");
  expect(cost[0]).toMatch(/^COST PER TASK\s+\$4\.00$/);
  expect(cost[1]).toMatch(/^Input\s+\$3\.00\s+75%$/);
  expect(cost[2]).toMatch(/^Output\s+\$1\.00\s+25%$/);
  // A total in a column shows with the other metrics, and a part in one has no value here.
  const board = {
    ...LAB,
    stacks: [
      {
        key: "mix",
        label: "Mix",
        total: "speed",
        parts: [
          { key: "intelligence", label: "Intel part" },
          { key: "p5", label: "p5 part" },
        ],
      },
    ],
  };
  const lines = detailLines(board, labState(), BRAVO, 60).map((line) =>
    line
      .map((part) => part.text)
      .join("")
      .trimEnd(),
  );
  const mix = section(lines, "MIX");
  expect(mix[0]).toBe("MIX");
  // Shares are of the total of the row, here its speed of 150.
  expect(mix[1]).toMatch(/^Intel part\s+33%$/);
  expect(mix[2]).toMatch(/^p5 part\s+130\s+87%$/);
});

test("ranges show the median with the quartiles and the ends on one line", () => {
  const spread = section(text(BRAVO), "SPREAD");
  expect(spread).toEqual([
    "SPREAD",
    expect.stringMatching(/^Output speed\s+150 \(140–160\), 130–170$/),
    expect.stringMatching(/^Task cost\s+\$3\.00 \(\$1\.00–\$4\.00\), \$1\.00–\$4\.00$/),
  ]);
  const narrow = section(text(BRAVO, labState(), 24), "SPREAD");
  expect(narrow.join("\n")).toContain("150 (140–160)");
});

test("other extra metrics show in their own section, once", () => {
  const all = text(BRAVO).join("\n");
  // The cost parts and the percentiles have their sections.
  for (const label of ["Input cost", "Speed p25", "Cost per task"])
    expect(all.split(label).length).toBeLessThanOrEqual(1);
  const more = section(text(BRAVO), "MORE METRICS");
  expect(more).toEqual(["MORE METRICS", expect.stringMatching(/^First token\s+2\.0s$/)]);
  // The active extra metric is with the table metrics, with its position, and only there.
  const sorted = text(BRAVO, labState({ sort: "firstToken", ascending: true }));
  expect(section(sorted, "METRICS").join("\n")).toMatch(/First token\s+2\.0s\s+#2 \/ 5/);
  expect(section(sorted, "MORE METRICS")).toEqual([]);
});

test("traits show once, without what the details already say", () => {
  // Acme is the provider and the fields give the weights, so two traits are new.
  expect(section(text(MAX), "TRAITS")).toEqual([
    "TRAITS",
    expect.stringMatching(/^Size\s+Large$/),
    expect.stringMatching(/^Input\s+text, image$/),
  ]);
  expect(text(MAX).filter((line) => line.startsWith("Weights"))).toHaveLength(1);
  const bare = { ...BRAVO, provider: "Some Host", fields: {} };
  const traits = section(text(bare), "TRAITS").join("\n");
  expect(traits).toMatch(/Creator\s+Borealis/);
  expect(traits).toMatch(/Weights\s+Open/);
});

test("positions count the rows of the trait filters, and a mark shows", () => {
  const lines = text(CEDAR, labState({ traits: { weights: ["Open"] }, marked: ["cedar"] }));
  expect(section(lines, "METRICS").join("\n")).toMatch(/Intelligence\s+45\s+#2 \/ 2/);
  expect(lines.join("\n")).toContain("◆ marked");
  expect(text(CEDAR).join("\n")).not.toContain("◆");
});

test("details fit narrow and wide panes", () => {
  for (const width of [33, 39, 47, 77, 157])
    for (const row of LAB_ROWS) {
      const lines = text(row, labState(), width);
      expect(lines.every((line) => Bun.stringWidth(line) <= width)).toBe(true);
      expect(lines.join("\n")).not.toMatch(/undefined|NaN|null/);
    }
});

test("a metric without a better end has no position, and the release date shows once", () => {
  const board = {
    ...LAB,
    columns: [...LAB.columns, col("size", "Parameters", "number", null)],
    extra: [col("released", "Release date", "day", null, 10, { short: "Released" })],
  };
  const rows = LAB_ROWS.map((row, i) => ({
    ...row,
    metrics: { ...row.metrics, size: 10 + i, released: Date.UTC(2026, 8, 1) },
  }));
  const lines = detailLines(board, labState({ rows }), rows[2] as Row, 60).map((line) =>
    line.map((part) => part.text).join(""),
  );
  expect(lines.find((line) => line.startsWith("Parameters"))?.trimEnd()).toMatch(/ 12$/);
  expect(lines.find((line) => line.startsWith("Intelligence"))).toContain("#2 / 5");
  expect(lines.join("\n").match(/2026-09-01/g)).toHaveLength(1);
});
