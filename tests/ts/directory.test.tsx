import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "ink";
import { cleanup, render } from "ink-testing-library";
import type { LoadResult } from "../../src/data/client.ts";
import { demoStates } from "../../src/data/demo.ts";
import { boardById, DIRECTORY, WEB_PAGES } from "../../src/directory.ts";
import {
  BOARDS,
  type Board,
  type BoardId,
  type MetricFormat,
  type Row,
  type TabId,
} from "../../src/model.ts";
import { App } from "../../src/tui/app.tsx";
import { directoryMatches, moveCursor, openDirectory } from "../../src/tui/directoryview.ts";
import { openUrl } from "../../src/tui/open.ts";
import { type ScreenProps, screenView } from "../../src/tui/screen.tsx";
import { initialState } from "../../src/tui/state.ts";
import type { Line } from "../../src/tui/text.ts";

afterEach(cleanup);
const LEFT = "\x1b[D";
const RIGHT = "\x1b[C";
const DOWN = "\x1b[B";
const ESC = "\x1b";

const board = (id: string): Board => boardById(id) as Board;
const VALUES: Record<MetricFormat, (i: number) => number> = {
  number: (i) => 50 - i,
  money: (i) => 1 + i,
  percent: (i) => 0.9 - i / 100,
  tokens: (i) => 1000 * (i + 1),
  duration: (i) => 5 + i,
  date: (i) => Date.UTC(2026, 9, 1) + i * 1000,
  day: (i) => Date.UTC(2026, 9, 1 + i),
  elo: (i) => 1500 - 10 * i,
  interval: (i) => 10 + i,
  ratio: (i) => 0.1 + i / 100,
};
/** Rows with a value in every column of a board. Their names carry the board's slug. */
function rowsOf(id: BoardId, count = 3): Row[] {
  const { columns } = board(id);
  return Array.from({ length: count }, (_, i) => {
    const name = `M${i} ${id.replace("aa/", "").slice(0, 12)}`;
    const metrics = Object.fromEntries(columns.map((c) => [c.key, VALUES[c.format](i)]));
    return { id: `${id} ${i}`, name, provider: "Lab", metrics, fields: {} };
  });
}
/** A loader that records the boards that it loads. */
function loader(respond: (id: BoardId) => Row[] | Error | undefined = () => undefined) {
  const calls: BoardId[] = [];
  const load = async (id: BoardId): Promise<LoadResult> => {
    calls.push(id);
    const result = respond(id) ?? rowsOf(id);
    if (result instanceof Error) throw result;
    return { rows: result, cached: false };
  };
  return { calls, load };
}

async function frameUntil(app: Pick<ReturnType<typeof render>, "lastFrame">, text: string) {
  for (let i = 0; i < 100; i++) {
    if (app.lastFrame()?.includes(text)) return;
    await Bun.sleep(10);
  }
  throw new Error(`frame did not contain ${text}: ${app.lastFrame()}`);
}
/** An app on a terminal of a fixed size, with mouse reports. */
function start(width: number, height: number, props: Partial<Parameters<typeof App>[0]> = {}) {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: width },
    rows: { value: height },
  });
  app.rerender(<App demo initialData={demoStates()} {...props} />);
  // Terminal mode changes are written as frames of their own.
  const lastFrame = () => app.frames.findLast((frame) => !frame.startsWith("\x1b["));
  const lines = () => lastFrame()?.split("\n") ?? [];
  const line = (y: number) => lines()[y] ?? "";
  return {
    ...app,
    lastFrame,
    lines,
    line,
    /** The screen cell of the directory or list cursor. */
    cursor() {
      const y = lines().findIndex((text) => text.includes("▌"));
      return { y, x: Bun.stringWidth(line(y).slice(0, line(y).indexOf("▌"))), text: line(y) };
    },
    /** Type keys one by one, slower than the 20 ms that Ink waits after an Esc. */
    async keys(...inputs: string[]) {
      for (const input of inputs) {
        await Bun.sleep(30);
        app.stdin.write(input);
      }
      await Bun.sleep(30);
    },
    /** Click the first cell of `text` in line `y`. */
    click(y: number, text: string, button = 0) {
      const at = line(y).indexOf(text);
      if (at < 0) throw new Error(`line ${y} has no ${text}: ${line(y)}`);
      const x = Bun.stringWidth(line(y).slice(0, at));
      app.stdin.write(`\x1b[<${button};${x + 1};${y + 1}M`);
    },
  };
}

const textOf = (line: Line) => line.map((part) => part.text).join("");
/** Text of the cells that a click target covers. */
function hitText(lines: string[], hit: { x: number; y: number; width: number }): string {
  let x = 0;
  let text = "";
  for (const { segment } of new Intl.Segmenter().segment(lines[hit.y] ?? "")) {
    if (x >= hit.x && x < hit.x + hit.width) text += segment;
    x += Bun.stringWidth(segment);
  }
  return text;
}
function screen(width: number, height: number, props: Partial<ScreenProps> = {}) {
  const view = screenView({ width, height, active: 0, states: demoStates(), ...props });
  return { ...view, text: view.lines.map(textOf) };
}

test("d, a query and Enter open a board and load only that board, once", async () => {
  const source = loader();
  const app = start(80, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys("d");
  expect(app.lastFrame()).toContain("Type to find a board");
  await app.keys("frontiercode-2", "\r");
  await frameUntil(app, "M0 frontiercode");
  expect(app.line(0)).toContain("AA › FrontierCode-AA 2.0");
  expect(source.calls).toEqual(["aa/frontiercode-2-0"]);
  // Another tab keeps the choice, and neither a return nor the same choice loads again.
  await app.keys("3");
  expect(app.line(0)).not.toContain("FrontierCode");
  await app.keys("1");
  expect(app.line(0)).toContain("AA › FrontierCode-AA 2.0");
  expect(app.lastFrame()).toContain("M0 frontiercode");
  await app.keys("d");
  expect(app.cursor().text).toContain("● ");
  expect(app.cursor().text).toContain("FrontierCode-AA 2.0");
  await app.keys("\r");
  expect(app.lastFrame()).toContain("M0 frontiercode");
  expect(source.calls).toEqual(["aa/frontiercode-2-0"]);
});

test("the directory opens a board from any tab, help and details", async () => {
  const source = loader();
  const app = start(80, 24, { load: source.load, initialBoard: 3 });
  await frameUntil(app, "▌  1");
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "M0 tau3");
  expect(app.line(0)).toContain("1 AA › τ³-Banking");
  await app.keys("?", "d", "tau2", "\r");
  await frameUntil(app, "M0 tau2");
  expect(app.lastFrame()).not.toContain("Ctrl-U");
  await app.keys("\r", "d", "scicode", "\r");
  await frameUntil(app, "M0 scicode");
  expect(source.calls).toEqual(["aa/tau3-banking", "aa/tau2-bench", "aa/scicode"]);
});

test("an initial directory board loads at start", async () => {
  const source = loader();
  const app = start(80, 24, { load: source.load, initialChoice: "aa/tau3-banking" });
  await frameUntil(app, "M0 tau3");
  expect(source.calls).toEqual(["aa/tau3-banking"]);
  expect(app.line(0)).toContain("1 AA › τ³-Banking");
});

test("demo mode opens a board from its fixture, without the network", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("d", "tau3", "\r");
  expect(app.line(0)).toContain("AA › τ³-Banking");
  expect(app.lastFrame()).toContain("demo data");
});

test("a failed board shows its error alone, and opening it again retries", async () => {
  let failing = true;
  const source = loader((id) =>
    id === "aa/tau3-banking" && failing ? new Error("HTTP 503 from test") : undefined,
  );
  const app = start(80, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "HTTP 503 from test");
  expect(app.lastFrame()).toContain("Cannot load this board");
  expect(app.line(0)).toContain("!1 AA");
  await app.keys("d", "scicode", "\r");
  await frameUntil(app, "M0 scicode");
  expect(app.line(0)).not.toContain("!1");
  await app.keys("d", "tau3");
  expect(app.cursor().text).toMatch(/! τ³-Banking/);
  failing = false;
  await app.keys("\r");
  await frameUntil(app, "M0 tau3");
  expect(source.calls).toEqual(["aa/tau3-banking", "aa/scicode", "aa/tau3-banking"]);
});

test("only the six tabs load at start, and the health counts only them", async () => {
  const states = demoStates();
  const source = loader((id) =>
    id.startsWith("aa/") ? new Error("boom") : states[id as TabId].rows,
  );
  const app = start(80, 24, { demo: false, load: source.load });
  await frameUntil(app, " 1/4");
  expect(source.calls).toEqual(BOARDS.map((item) => item.id));
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "boom");
  expect(app.line(0)).not.toContain("failed");
  expect(source.calls).toEqual([...BOARDS.map((item) => item.id), "aa/tau3-banking"]);
  // Reopening the tab retries the board that it shows.
  await app.keys("3", "1");
  expect(source.calls.slice(6)).toEqual(["aa/tau3-banking", "aa/tau3-banking"]);
  await app.keys("r");
  expect(source.calls.slice(6)).toEqual(Array(3).fill("aa/tau3-banking"));
});

test("the spinner moves while a directory board loads, and quitting aborts it", async () => {
  const states = demoStates();
  let signal: AbortSignal | undefined;
  const load = (id: BoardId, requested?: AbortSignal): Promise<LoadResult> => {
    if (!id.startsWith("aa/"))
      return Promise.resolve({ rows: states[id as TabId].rows, cached: false });
    signal = requested;
    return new Promise(() => undefined);
  };
  const app = start(80, 24, { demo: false, load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "tau3", "\r");
  const first = app.line(0);
  expect(app.lastFrame()).toContain("Fetching artificialanalysis.ai");
  await Bun.sleep(150);
  expect(app.line(0)).not.toBe(first);
  expect(app.line(0)).not.toContain("Loading");
  expect(signal?.aborted).toBe(false);
  await app.keys("q");
  expect(signal?.aborted).toBe(true);
});

test("each directory board keeps its own filter, sort, row and view", async () => {
  const app = start(80, 24, { load: loader().load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "frontiercode-2", "\r");
  await frameUntil(app, "M0 frontiercode");
  await app.keys("j", RIGHT, "m", "/", "M1", "\r");
  expect(app.lastFrame()).toContain("filter: M1");
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "M0 tau3");
  expect(app.lastFrame()).not.toContain("filter:");
  expect(app.line(1)).toContain("Score ↓");
  expect(app.lastFrame()).toContain(" 1/3");
  await app.keys("d", "frontiercode-2", "\r");
  expect(app.lastFrame()).toContain("filter: M1");
  expect(app.line(1)).toContain("Run cost ↑   lower is better");
  await app.keys("d", "tau3", "\r", "j", "j", "d", "frontiercode-2", "\r", "d", "tau3", "\r");
  expect(app.lastFrame()).toContain(" 3/3");
});

test("letters and digits are text in the directory", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("d", "q", "d", "r", "1", "2", "j", "x", "?");
  expect(app.lastFrame()).toContain("/ qdr12jx?▏");
  expect(app.lastFrame()).toContain("No boards match “qdr12jx?”");
  expect(app.line(0)).toContain("1 AA");
  await app.keys("\x15");
  expect(app.lastFrame()).toContain("Type to find a board");
  await app.keys("ab", "\x7f");
  expect(app.lastFrame()).toContain("/ a▏");
  // A paste edits the query too.
  await app.keys("\x15", "\x1b[200~tau3\x1b[201~");
  expect(app.lastFrame()).toContain("/ tau3▏");
});

test("Esc clears the query, then closes the directory and then the panel below it", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("?", "d", "tau", ESC);
  expect(app.lastFrame()).toContain("Type to find a board");
  await app.keys(ESC);
  expect(app.lastFrame()).not.toContain("Type to find a board");
  expect(app.lastFrame()).toContain("Navigation");
  await app.keys(ESC);
  expect(app.lastFrame()).toContain(" 1/4");
});

test("keys that arrive together act on the directory that they opened", async () => {
  const source = loader();
  const app = start(80, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys(`d${DOWN}\r`);
  await frameUntil(app, "M0 providers");
  await app.keys("d", "tau3\r");
  await frameUntil(app, "M0 tau3");
  expect(source.calls).toEqual(["aa/providers", "aa/tau3-banking"]);
});

test("arrows move by entry, by column and by page", async () => {
  const app = start(80, 24);
  await frameUntil(app, " 1/4");
  await app.keys("d");
  const first = app.cursor();
  expect(first.x).toBe(0);
  expect(first.text).toMatch(/▌● {2}AA /);
  await app.keys(DOWN);
  expect(app.cursor().text).toContain("API Providers");
  await app.keys(DOWN);
  expect(app.cursor().text).toMatch(/▌ +Releases/);
  // Down passes the blank line and the heading of the next group.
  await app.keys(DOWN);
  expect(app.cursor().text).toMatch(/▌ +Intelligence Index/);
  const third = app.cursor();
  await app.keys(RIGHT);
  expect(app.cursor().x).toBeGreaterThan(30);
  expect(app.cursor().y).toBe(third.y);
  await app.keys(LEFT);
  expect(app.cursor().x).toBe(0);
  expect(app.cursor().text).toMatch(/▌ +Intelligence Index/);
  await app.keys("\x1b[F");
  expect(app.cursor().text).toContain("Changelog ↗");
  expect(app.lastFrame()).toContain("Opens the browser");
  await app.keys("\x1b[H");
  expect(app.cursor().text).toMatch(/▌● {2}AA /);
  await app.keys("\x1b[6~");
  expect(app.cursor().text).not.toMatch(/▌● {2}AA /);
  await app.keys("\x1b[5~");
  expect(app.cursor().text).toMatch(/▌● {2}AA /);
});

test("a click opens an entry, the wheel moves and the scrollbar follows the pointer", async () => {
  const source = loader();
  const app = start(80, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "\x1b[<65;9;9M");
  expect(app.cursor().text).toContain("API Providers");
  await app.keys("\x1b[<64;9;9M");
  expect(app.cursor().text).toMatch(/▌● {2}AA /);
  // The scrollbar is the last column below the search line.
  await app.keys("\x1b[<0;80;3M", "\x1b[<32;40;22M");
  expect(app.lastFrame()).toContain("Changelog ↗");
  await app.keys("\x1b[<32;40;3M", "\x1b[<0;80;3m");
  expect(app.lastFrame()).toContain("API Providers");
  const y = app.lines().findIndex((line) => line.includes("Intelligence Index"));
  app.click(y, "Intelligence Index");
  await frameUntil(app, "M0 artificial-a");
  expect(source.calls).toEqual(["aa/artificial-analysis-intelligence-index"]);
  await app.keys("d");
  app.click(0, "3 Tracker");
  await frameUntil(app, "Last seen");
  expect(app.lastFrame()).not.toContain("Type to find a board");
});

test("a web entry opens its page in the browser and closes the directory", async () => {
  const opened: string[] = [];
  const app = start(80, 24, { opener: async (url) => void opened.push(url) });
  await frameUntil(app, " 1/4");
  await app.keys("d", "image arena");
  expect(app.lastFrame()).toContain("Image Arena ↗");
  expect(app.lastFrame()).toContain("↗ Opens the browser: Vote on image pairs");
  await app.keys("\r");
  await frameUntil(app, "Opened artificialanalysis.ai/image/arena in the browser");
  expect(opened).toEqual(["https://artificialanalysis.ai/image/arena"]);
  expect(app.lastFrame()).not.toContain("Type to find a board");
  expect(app.lines()[1]).toContain("Intel ↓");
});

test("a browser that does not open leaves the whole address on screen", async () => {
  const url = "https://artificialanalysis.ai/text-to-speech/voice-playground";
  const failing = async () => {
    throw new Error("spawn xdg-open ENOENT");
  };
  for (const [width, height] of [
    [80, 24],
    [36, 8],
  ] as const) {
    const app = start(width, height, { opener: failing });
    await frameUntil(app, "1/4");
    await app.keys("d", "voice playground", "\r");
    await frameUntil(app, "https://");
    expect(
      app
        .lines()
        .slice(-2)
        .map((line) => line.trim())
        .join(""),
    ).toContain(url);
    // The next key brings the hints back.
    await app.keys("j");
    expect(app.lastFrame()).toContain("? help");
    cleanup();
  }
});

test("an address that did not open stays whole at every width", () => {
  const url = "https://artificialanalysis.ai/text-to-speech/voice-playground";
  for (let width = 36; width <= 90; width++) {
    const { text } = screen(width, 24, { failedUrl: url, demo: true });
    expect(text).toHaveLength(24);
    const footer = text.slice(-2).map((line) => line.trim());
    expect(footer.join("")).toContain(url);
    // The hints stay when the address takes one line.
    if (width >= url.length + 4) expect(text.at(-1)).toContain("? help");
  }
});

test("r retries a failed directory board also in demo mode", async () => {
  let failing = true;
  const source = loader(() => (failing ? new Error("broken fixture") : undefined));
  const app = start(80, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "r retry");
  failing = false;
  await app.keys("r");
  await frameUntil(app, "M0 tau3");
  expect(app.lastFrame()).not.toContain("no network requests");
});

test("help, details and copy use the directory board", async () => {
  const app = start(100, 60, { load: loader().load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "text to image", "\r");
  await frameUntil(app, "M0 text-to-imag");
  await app.keys("?");
  expect(app.lastFrame()).toContain("Source: artificialanalysis.ai");
  expect(app.lastFrame()).toContain("95% interval");
  expect(app.lastFrame()).not.toContain("blend 7:2:1");
  expect(app.lastFrame()).not.toContain("Run cost");
  expect(app.lastFrame()).not.toContain("Brier");
  await app.keys(ESC, "\r");
  expect(app.lastFrame()).toContain("95% interval");
  expect(app.lastFrame()).toContain("±10");
  await app.keys("y");
  const copied = Buffer.from("M0 text-to-imag").toString("base64");
  expect(app.frames.join("")).toContain(`\x1b]52;c;${copied}\x07`);
  await app.keys(ESC, "d", "decision index", "\r", "?");
  expect(app.lastFrame()).toContain("Brier: lower is better");
  expect(app.lastFrame()).not.toContain("95% interval");
  await app.keys(ESC, "d", "scicode", "\r", "?");
  expect(app.lastFrame()).toContain("whole evaluation run");
  await app.keys(ESC, "d", "aa", "\x15", "\x1b[H", "\r", "?");
  expect(app.lastFrame()).toContain("blend 7:2:1");
});

test("x shows the deprecated rows of the open board only", async () => {
  const source = loader((id) =>
    id === "aa/tau3-banking"
      ? rowsOf(id).map((row, i) => ({ ...row, deprecated: i === 0 }))
      : undefined,
  );
  const app = start(120, 24, { load: source.load });
  await frameUntil(app, " 1/4");
  await app.keys("d", "tau3", "\r");
  await frameUntil(app, "M1 tau3");
  expect(app.lastFrame()).not.toContain("M0 tau3");
  expect(app.lastFrame()).toContain("1/2 · 1 deprecated hidden");
  expect(app.lastFrame()).toContain("x show deprecated");
  await app.keys("j", "x");
  expect(app.lastFrame()).toContain("M0 tau3");
  expect(app.lastFrame()).toContain("3/3 · deprecated shown");
  expect(app.lastFrame()).toContain("x hide deprecated");
  await app.keys("d", "scicode", "\r");
  await frameUntil(app, "M0 scicode");
  expect(app.lastFrame()).not.toContain("deprecated");
  await app.keys("d", "tau3", "\r");
  expect(app.lastFrame()).toContain("deprecated shown");
});

const WIDTHS = [36, 47, 72, 80, 120, 160, 220];
const HEIGHTS = [8, 12, 24, 40];
const ALL = [...DIRECTORY.map((item) => item.id), ...WEB_PAGES.map((page) => page.url)];
const LABELS = new Map<string, string>([
  ...DIRECTORY.map((item) => [item.id, item.label] as const),
  ...WEB_PAGES.map((page) => [page.url, page.label] as const),
]);

test("the cursor reaches every entry, and each click target covers its own text", () => {
  const states = demoStates();
  for (const width of WIDTHS)
    for (const height of HEIGHTS) {
      let directory = openDirectory(DIRECTORY[0]?.id);
      const seen: (string | undefined)[] = [];
      for (;;) {
        const { text, hits, page = 0 } = screen(width, height, { states, directory, demo: true });
        expect(text).toHaveLength(height);
        expect(text.filter((line) => Bun.stringWidth(line) > width)).toEqual([]);
        const entries = hits.flatMap((hit) =>
          hit.action.type === "entry" ? [{ hit, id: hit.action.id }] : [],
        );
        // Each entry has the cursor once, so the other targets need a check in one frame only.
        const checked = seen.length ? entries.filter(({ id }) => id === directory.cursor) : entries;
        for (const { hit, id } of checked) {
          expect(hit.x + hit.width).toBeLessThanOrEqual(width);
          expect(hitText(text, hit)).toContain(LABELS.get(id) ?? "?");
        }
        const cursor = entries.find((entry) => entry.id === directory.cursor);
        expect(cursor && hitText(text, cursor.hit)).toContain("▌");
        seen.push(directory.cursor);
        const next = moveCursor(directory, "down", width, page);
        if (next.cursor === directory.cursor) break;
        directory = next;
      }
      expect(seen).toEqual(ALL);
    }
}, 60_000);

test("columns follow the width, and each heading stays with its entries", () => {
  for (const [width, columns] of [
    [71, 1],
    [72, 2],
    [119, 2],
    [120, 3],
  ] as const) {
    const directory = openDirectory(DIRECTORY[0]?.id);
    const { text, hits } = screen(width, 200, { directory });
    const entries = hits.filter((hit) => hit.action.type === "entry");
    expect(entries).toHaveLength(ALL.length);
    expect(new Set(entries.map((hit) => hit.x)).size).toBe(columns);
    for (const x of new Set(entries.map((hit) => hit.x))) {
      const column = entries.filter((hit) => hit.x === x);
      const rows = new Set(column.map((hit) => hit.y));
      // A heading is the only other text of a column, and an entry is right below it.
      const headings = text.flatMap((_, y) =>
        y > 1 && y < 190 && !rows.has(y) && hitText(text, { x, y, width: 20 }).trim() ? [y] : [],
      );
      expect(headings.length).toBeGreaterThan(0);
      for (const y of headings) expect(rows.has(y + 1)).toBe(true);
      expect(rows.has(Math.min(...rows) - 1)).toBe(false);
      expect(hitText(text, { x, y: Math.min(...rows) - 1, width: 20 }).trim()).not.toBe("");
    }
  }
});

test("the whole list shows at once when it fits without the blank lines", () => {
  const { text, hits } = screen(160, 42, { directory: openDirectory("aa") });
  expect(hits.filter((hit) => hit.action.type === "entry")).toHaveLength(ALL.length);
  expect(hits.filter((hit) => hit.action.type === "scroll")).toEqual([]);
  expect(text[text.findIndex((line) => line.startsWith(" Indexes")) - 1]?.trim()).not.toBe("");
  // A taller screen keeps a blank line between the groups.
  const tall = screen(160, 60, { directory: openDirectory("aa") }).text;
  expect(tall[tall.findIndex((line) => line.startsWith(" Indexes")) - 1]?.slice(0, 40).trim()).toBe(
    "",
  );
});

test("the search matches labels, groups, descriptions and IDs, and Greek letters by name", () => {
  const ids = (query: string) => directoryMatches(query).map((entry) => entry.id);
  expect(ids("tau")).toEqual(["aa/tau3-banking", "aa/tau2-bench"]);
  expect(ids("TAU3")).toEqual(["aa/tau3-banking"]);
  expect(ids("aa/tau2")).toEqual(["aa/tau2-bench"]);
  expect(ids("terminal  science")).toEqual(["aa/terminal-bench-science"]);
  expect(ids("blind music")).toEqual(["aa/music-instrumental", "aa/music-vocals"]);
  expect(ids("web microevals")).toEqual(["https://artificialanalysis.ai/microevals"]);
  expect(ids("older scicode")).toEqual(["aa/scicode"]);
  // Every ID starts with aa/, so that prefix is not a match on its own.
  expect(ids("aa").length).toBeLessThan(ALL.length / 2);
  expect(ids("")).toEqual(ALL);
});

test("a search keeps only the groups with matches and says when nothing matches", () => {
  const found = screen(80, 24, {
    directory: { query: "terminal", cursor: "aa/terminalbench-4-1" },
  });
  const text = found.text.join("\n");
  expect(text).toContain("Evaluations");
  expect(text).toContain("Older evaluations");
  for (const gone of ["Models", "Speech", "Image", "Web only"]) expect(text).not.toContain(gone);
  const none = screen(80, 24, { directory: { query: "zzz" } });
  expect(none.text.join("\n")).toContain("No boards match “zzz”");
  expect(none.hits.filter((hit) => hit.action.type === "entry")).toEqual([]);
});

test("the AA tab names its open board, and the other tabs stay usable", () => {
  for (const width of [36, 40, 47, 48, 60, 72, 80, 100, 120, 160, 220]) {
    const titles = DIRECTORY.slice(1).map((item) => {
      const { text, hits } = screen(width, 24, { choice: item.id });
      const tabs = hits.filter((hit) => hit.action.type === "tab");
      expect(tabs.map((hit) => hitText(text, hit).trim().match(/\d/)?.[0])).toEqual([..."123456"]);
      expect(Bun.stringWidth(text[0] ?? "")).toBeLessThanOrEqual(width);
      const [first] = tabs;
      const name = first ? hitText(text, first) : "";
      expect(name).toContain("AA › ");
      // The name is whole where there is room. Else it keeps its start and its end.
      const shown = name.split("› ")[1]?.trim() ?? "";
      const [start = "", end] = shown.split("…");
      expect(item.label).toStartWith(start);
      if (end === undefined) expect(start).toBe(item.label);
      else expect(item.label).toEndWith(end);
      if (width >= 80) expect(shown).toBe(item.label);
      return name.slice(1);
    });
    // Names that differ only at the end stay apart.
    expect(new Set(titles).size).toBe(titles.length);
  }
  const { text } = screen(80, 24, { choice: "aa/frontiercode-2-0" });
  expect(text[0]).toContain("1 AA › FrontierCode-AA 2.0");
  expect(screen(80, 24).text[0]).not.toContain("›");
  expect(screen(80, 24, { choice: "aa/tau3-banking", active: 2 }).text[0]).not.toContain("›");
}, 60_000);

test("the mark of the AA tab follows its board, and the health counts the six tabs", () => {
  const states = demoStates();
  states["aa/scicode"] = {
    ...initialState(board("aa/scicode")),
    loading: false,
    error: "HTTP 500",
  };
  const open = screen(100, 24, { states, choice: "aa/scicode" }).text[0];
  expect(open).toContain("!1 AA");
  expect(open).not.toContain("failed");
  states.aa.error = "HTTP 503";
  delete states["aa/scicode"].error;
  const fine = screen(100, 24, { states, choice: "aa/scicode" }).text[0];
  expect(fine).not.toContain("!1");
  expect(fine).toContain("1 failed");
});

test("the opener runs its command with the address as one argument", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-open-test-"));
  try {
    const script = async (name: string, body: string) => {
      const path = join(directory, name);
      await writeFile(path, `#!/bin/sh\n${body}\n`);
      await chmod(path, 0o700);
      return path;
    };
    const out = join(directory, "address");
    const record = await script("record", `printf '%s|%s' "$#" "$1" > "${out}"`);
    const url = "https://example.test/a?b=$(echo injected)&c=;d e";
    await openUrl(url, record);
    expect(await readFile(out, "utf8")).toBe(`1|${url}`);
    await rm(out);
    for (const refused of ["http://example.test/", "file:///etc/hosts", "not a url"])
      await expect(openUrl(refused, record)).rejects.toThrow();
    expect(await Bun.file(out).exists()).toBe(false);
    await expect(openUrl("https://example.test/", "false")).rejects.toThrow("false");
    await expect(openUrl("https://example.test/", join(directory, "missing"))).rejects.toThrow();
    // A command that stays in the foreground, as xdg-open can, counts as opened.
    const slow = await script("slow", "sleep 2");
    const started = performance.now();
    await openUrl("https://example.test/", slow, 50);
    expect(performance.now() - started).toBeLessThan(1500);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
