import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { parseSource } from "../../src/data/sources.ts";
import type { Row } from "../../src/model.ts";
import {
  type CalendarOptions,
  calendarView,
  monthStep,
  statusLabel,
  statusTone,
} from "../../src/tui/calendar.ts";
import { type Action, type Block, type Hit, lineWidth, type Part } from "../../src/tui/text.ts";

// The size sweep renders about 12,000 layouts, which can take over 5 seconds on a slow machine.
setDefaultTimeout(30_000);

const DAY = 86_400_000;
const NOW = Date.parse("2026-10-24T07:10:00Z");
const fixture = parseSource(
  "resets",
  await Bun.file(new URL("../fixtures/aihot_codex_resets.json", import.meta.url)).text(),
);

function event(
  id: string,
  time: string | number | null,
  kind = "direct_reset",
  status = "confirmed",
): Row {
  const timestamp = typeof time === "string" ? Date.parse(time) : time;
  return {
    id,
    name: kind === "reset_credit" ? "Reset credit" : "Usage reset",
    provider: status,
    metrics: { published: timestamp },
    fields: { Status: status },
    event: {
      day: timestamp === null ? "" : new Date(timestamp).toISOString().slice(0, 10),
      kind,
      status,
      timestamp,
    },
  };
}
/** One event every two days, newest first. */
const history = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    event(`e${i}`, NOW - i * 2 * DAY, i % 3 ? "direct_reset" : "reset_credit"),
  );
const undated = (count: number) => Array.from({ length: count }, (_, i) => event(`u${i}`, null));

function view(options: Partial<CalendarOptions> = {}): Block {
  const rows = options.rows ?? fixture;
  return calendarView({
    rows,
    all: rows,
    selected: 0,
    width: 79,
    height: 10,
    now: NOW,
    partial: false,
    ...options,
  });
}
const texts = (block: Block) => block.lines.map((line) => line.map((part) => part.text).join(""));
const screen = (block: Block) => texts(block).join("\n");
const parts = (block: Block) => block.lines.flat();
const partWith = (block: Block, text: string): Part | undefined =>
  parts(block).find((part) => part.text.includes(text));
const at = (block: Block, y: number, x: number, width: number) =>
  (texts(block)[y] ?? "").slice(x, x + width);
const hitsOf = <T extends Action["type"]>(block: Block, type: T) =>
  block.hits.filter(
    (hit): hit is Hit & { action: Extract<Action, { type: T }> } => hit.action.type === type,
  );
/** Row hits inside the wide layout's calendar column. */
const dayHits = (block: Block) => hitsOf(block, "row").filter((hit) => hit.x < 42);
const listHits = (block: Block) => hitsOf(block, "row").filter((hit) => hit.x >= 43);
const dayHit = (block: Block, day: number) =>
  dayHits(block).find((hit) => at(block, hit.y, hit.x, hit.width).trim().startsWith(`${day}`));
/** The part that covers a cell. */
function partAt(block: Block, x: number, y: number): Part | undefined {
  let left = 0;
  for (const part of block.lines[y] ?? []) {
    left += part.text.length;
    if (x < left) return part;
  }
  return undefined;
}

describe("status text", () => {
  test.each([
    ["confirmed", "good"],
    ["release", "good"],
    ["likely_completed", "warn"],
    ["leak", "warn"],
    ["announced", "info"],
    ["rumor", "muted"],
    ["", "muted"],
  ] as const)("%s has tone %s", (status, tone) => {
    expect(statusTone(status)).toBe(tone);
  });

  test("labels shorten likely_completed and replace underscores", () => {
    expect(statusLabel("likely_completed")).toBe("likely");
    expect(statusLabel("confirmed")).toBe("confirmed");
    expect(statusLabel("rolled_back_twice")).toBe("rolled back twice");
  });
});

describe("month steps", () => {
  const rows = [
    event("oct-early", "2026-10-02T00:00:00Z"),
    event("aug-early", "2026-08-02T00:00:00Z"),
    event("aug-late", "2026-08-30T09:00:00Z"),
    event("aug-late-morning", "2026-08-30T08:00:00Z"),
    event("may", "2026-05-01T00:00:00Z"),
    event("none", null),
  ];
  test("moves to the latest event of the nearest month with events, in any list order", () => {
    expect(monthStep(rows, 0, -1)).toBe(2);
    expect(monthStep(rows, 1, -1)).toBe(4);
    expect(monthStep(rows, 4, 1)).toBe(2);
    expect(monthStep(rows, 3, 1)).toBe(0);
  });
  test("stays when there is no such month", () => {
    expect(monthStep(rows, 0, 1)).toBe(0);
    expect(monthStep(rows, 4, -1)).toBe(4);
    expect(monthStep(rows, 5, -1)).toBe(5);
  });
});

describe("event list", () => {
  test("a full event row fits 36 cells", () => {
    const rows = [event("a", "2026-10-23T00:00:00Z"), event("b", "2026-10-20T00:00:00Z")];
    const [, selected, other] = texts(view({ rows, width: 36, height: 6 }));
    expect(selected).toBe("▌2026-10-23 ● Usage reset  confirmed");
    expect(other).toBe(" 2026-10-20 ● Usage reset  confirmed");
  });

  test("symbols and tones name the kind and the status", () => {
    const rows = [
      event("a", "2026-10-23T00:00:00Z", "direct_reset", "likely_completed"),
      event("b", "2026-10-20T00:00:00Z", "reset_credit", "announced"),
      event("c", "2026-10-19T00:00:00Z", "policy"),
    ];
    const block = view({ rows, width: 36, height: 6 });
    const [, a, b, c] = texts(block);
    expect(a).toContain("2026-10-23 ● Usage reset  likely");
    expect(b).toContain("2026-10-20 ◆ Reset credit announced");
    expect(c).toContain("2026-10-19 · ");
    expect(partWith(block, "likely")?.color).toBe("warn");
    expect(partWith(block, "announced")?.color).toBe("info");
  });

  test("narrow rows cut the name and keep the date and status", () => {
    const rows = [event("b", "2026-10-20T00:00:00Z", "reset_credit")];
    const line = texts(view({ rows, width: 34, height: 3 }))[0];
    expect(line).toContain("2026-10-20 ◆ Reset");
    expect(line).toContain("… confirmed");
  });

  test("the selected row is highlighted over its full width", () => {
    const block = view({ rows: fixture.slice(0, 3), selected: 1, width: 60, height: 3 });
    const line = block.lines[1] ?? [];
    expect(line.every((part) => part.bg === "selected")).toBe(true);
    expect(lineWidth(line)).toBe(60);
    const name = line.find((part) => part.text.includes("Usage reset"));
    expect(name).toMatchObject({ color: "strong", bold: true });
    expect(block.lines[0]?.some((part) => part.bg)).toBe(false);
  });

  test("an event without a day shows a dash and never appears on the calendar", () => {
    const rows = [...fixture, event("u", null)];
    const block = view({ rows, selected: 4 });
    expect(screen(block)).toContain("▌-          ● Usage reset");
    // The month of `now` stands in for the missing day.
    expect(screen(block)).toContain("October 2026");
    expect(dayHits(block).some((hit) => hit.action.index === 4)).toBe(false);
  });

  test("a long list keeps the selection visible and shows where the window is", () => {
    const rows = history(100);
    for (const selected of [0, 50, 99]) {
      const block = view({ rows, selected });
      const scroll = hitsOf(block, "scroll");
      expect(listHits(block).some((hit) => hit.action.index === selected)).toBe(true);
      expect(scroll[0]?.action.ratio).toBe(0);
      expect(scroll.at(-1)?.action.ratio).toBe(1);
      const bar = scroll.map((hit) => at(block, hit.y, hit.x, 1));
      const thumb = selected === 0 ? 0 : selected === 99 ? bar.length - 1 : -1;
      if (thumb >= 0) expect(bar[thumb]).toBe("┃");
      expect(bar).toContain("│");
    }
    expect(hitsOf(view(), "scroll")).toEqual([]);
  });

  test("each visible row is a click target of its own index", () => {
    const block = view({ rows: history(100), selected: 50 });
    for (const hit of listHits(block))
      expect(at(block, hit.y, hit.x, hit.width)).toContain(
        new Date(NOW - hit.action.index * 2 * DAY).toISOString().slice(0, 10),
      );
    expect(listHits(block).length).toBeGreaterThan(3);
  });
});

describe("month block", () => {
  test("draws the selected month in Monday-first weeks", () => {
    const lines = texts(view()).map((line) => line.slice(0, 42).trimEnd());
    expect(lines.slice(0, 7)).toEqual([
      "‹ October 2026",
      "  Mo    Tu    We    Th    Fr    Sa    Su",
      "                     1     2     3     4",
      "   5     6     7     8◆    9    10    11",
      "  12    13    14    15    16    17    18",
      "  19    20●   21    22    23●   24    25",
      "  26    27    28    29    30    31",
    ]);
  });

  test("handles months of four and six weeks", () => {
    const weeks = (day: string) => {
      const block = view({ rows: [event("a", `${day}T00:00:00Z`)] });
      const week = /^ +\d+[ ●](?! *days)/;
      return texts(block).filter((line) => week.test(line.slice(0, 42))).length;
    };
    expect(weeks("2027-02-10")).toBe(4);
    expect(weeks("2026-08-31")).toBe(6);
  });

  test("days take the status tone; today is underlined", () => {
    const block = view();
    const selected = dayHit(block, 23);
    const confirmed = dayHit(block, 20);
    expect(partAt(block, (selected?.x ?? 0) + 2, selected?.y ?? 0)).toMatchObject({
      color: "warn",
      bg: "selected",
    });
    const other = partAt(block, (confirmed?.x ?? 0) + 2, confirmed?.y ?? 0);
    expect(other?.color).toBe("good");
    expect(other?.bg).toBeUndefined();
    const underlined = parts(block).filter((part) => part.underline);
    expect(underlined.map((part) => part.text.trim())).toEqual(["24"]);
    expect(underlined[0]?.color).toBe("strong");
  });

  test("clicking a day with several events goes through them", () => {
    const rows = [
      event("a", "2026-10-20T09:00:00Z", "direct_reset", "announced"),
      event("b", "2026-10-20T08:00:00Z", "reset_credit"),
      event("c", "2026-10-20T07:00:00Z"),
      event("d", "2026-10-05T07:00:00Z"),
    ];
    const cell = (selected: number) => {
      const block = view({ rows, selected });
      const hit = dayHit(block, 20);
      if (!hit) throw new Error("no hit on the day");
      return { next: hit.action.index, text: at(block, hit.y, hit.x, hit.width).trim() };
    };
    expect(cell(3)).toEqual({ next: 0, text: "20●+" });
    expect(cell(0)).toEqual({ next: 1, text: "20●+" });
    expect(cell(1)).toEqual({ next: 2, text: "20◆+" });
    expect(cell(2)).toEqual({ next: 0, text: "20●+" });
  });

  test("arrows show only where a month step moves, and are click targets", () => {
    const arrows = (selected: number) => {
      const block = view({ selected });
      return hitsOf(block, "month").map((hit) => [
        at(block, hit.y, hit.x, hit.width).trim(),
        hit.action.delta,
      ]);
    };
    expect(arrows(0)).toEqual([["‹", -1]]);
    expect(arrows(3)).toEqual([["›", 1]]);
    const three = history(40);
    const block = view({ rows: three, selected: 15 });
    expect(texts(block)[0]).toStartWith("‹ September 2026 ›");
    expect(hitsOf(block, "month")).toHaveLength(2);
  });

  test("a narrow calendar keeps all seven days", () => {
    const rows = [event("sunday", "2026-10-25T00:00:00Z")];
    for (const width of [34, 36, 41]) {
      const block = view({ rows, width, height: 20 });
      expect(screen(block)).toContain("Su");
      const hit = hitsOf(block, "row").find((candidate) => candidate.width < 10);
      expect(at(block, hit?.y ?? 0, hit?.x ?? 0, hit?.width ?? 0).trim()).toBe("25●");
    }
  });
});

describe("legend and statistics", () => {
  test("a full line has the legend, the counts and the last reset", () => {
    const text = screen(view());
    expect(text).toContain("● reset  ◆ credit  + several  UTC");
    expect(text).toContain("confirmed likely announced");
    expect(text).toContain("90 days  2 resets · 2 credits · median gap 2.9d");
    expect(text).toContain("last reset 2026-10-23");
  });

  test("statistics cover all events, not the filtered ones", () => {
    expect(screen(view({ rows: fixture.slice(0, 1), all: fixture }))).toContain(
      "2 resets · 2 credits",
    );
  });

  test("a partial history shows no statistics at any size", () => {
    for (const width of [36, 60, 79, 120])
      for (const height of [4, 10, 12, 20, 40]) {
        const text = screen(view({ partial: true, width, height }));
        expect(text).toContain("Recent events only");
        expect(text).not.toMatch(/\d+ (resets?|credits?)\b|median gap|last reset/);
        if (height >= 10 && width >= 60) expect(text).toContain("90-day statistics unavailable");
      }
    expect(partWith(view({ partial: true }), "Recent events only")?.color).toBe("warn");
  });
});

describe("layouts", () => {
  test("wide: calendar and list side by side", () => {
    const line = texts(view())[1];
    expect(line?.slice(0, 42)).toContain("Mo    Tu");
    expect(line?.[42]).toBe("│");
    expect(line?.slice(43)).toStartWith("▌2026-10-23");
    expect(texts(view())[0]?.slice(43).trim()).toBe("Events");
  });

  test("wide and tall: earlier months down to the oldest event", () => {
    const months = (rows: Row[], height: number) =>
      [...screen(view({ rows, width: 95, height })).matchAll(/[A-Z][a-z]+ 2026/g)].map(String);
    expect(months(fixture, 33)).toEqual(["October 2026", "September 2026"]);
    expect(months(history(150), 33)).toEqual(["October 2026", "September 2026", "August 2026"]);
    expect(months(history(150), 11)).toEqual(["October 2026"]);
    const tall = screen(view({ rows: history(150), width: 95, height: 33 }));
    expect(tall).toContain("confirmed likely announced");
    expect(tall).toContain("median gap");
  });

  test("a six-week month keeps its legend and statistics in 10 lines", () => {
    const rows = [event("a", "2026-08-31T00:00:00Z")];
    const lines = texts(view({ rows, now: Date.parse("2026-08-31T12:00:00Z") }));
    expect(lines).toHaveLength(10);
    expect(lines[7]).toContain("31●");
    expect(lines[8]).toContain("◆ credit");
    expect(lines[9]).toContain("1 reset · 0 credits");
  });

  test("narrow and tall: calendar above at least three events", () => {
    for (const width of [34, 60, 78]) {
      const block = view({ rows: history(100), width, height: 17 });
      const lines = texts(block);
      expect(lines[0]).toContain("October 2026");
      expect(lines.filter((line) => /^[▌ ]\d{4}-/.test(line)).length).toBeGreaterThanOrEqual(3);
      expect(lines).toHaveLength(17);
    }
  });

  test("short: one statistics line above the list, or only the list", () => {
    const six = texts(view({ width: 36, height: 6 }));
    expect(six[0]).toContain("90 days  2 resets · 2 credits");
    expect(six).toHaveLength(5);
    const three = texts(view({ width: 36, height: 3 }));
    expect(three).toHaveLength(3);
    expect(three[0]).toStartWith("▌2026-10-23");
  });

  test("every size stays inside its box with valid click targets", () => {
    const cases = [history(1), history(7), history(300), undated(1), undated(300), fixture];
    const widths = [34, 35, 36, 41, 42, 43, 60, 78, 79, 80, 81, 95, 140, 200];
    const problems: string[] = [];
    for (const rows of cases)
      for (const selected of new Set([0, rows.length >> 1, rows.length - 1]))
        for (const width of widths)
          for (let height = 1; height <= 60; height++) {
            const block = view({ rows, selected, width, height });
            const inside = (hit: Hit) =>
              hit.x >= 0 && hit.y >= 0 && hit.x + hit.width <= width && hit.y < block.lines.length;
            const listed = texts(block).filter((line) => line.includes("▌")).length === 1;
            if (
              block.lines.length > height ||
              block.lines.some((line) => lineWidth(line) > width) ||
              !block.hits.every(inside) ||
              !listed
            )
              problems.push(`${rows.length} events, ${selected}, ${width}x${height}`);
          }
    expect(problems).toEqual([]);
  });
});
