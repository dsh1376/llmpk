import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Box } from "ink";
import { cleanup, render } from "ink-testing-library";
import { loadUsage } from "../../src/data/client.ts";
import { demoStates } from "../../src/data/demo.ts";
import { parseSiteLink, siteLink } from "../../src/slop/link.ts";
import type { Catalog, Variant } from "../../src/slop/types.ts";
import { App } from "../../src/tui/app.tsx";
import {
  benchmarkOf,
  createExplorer,
  type Explorer,
  explorerKey,
  refreshExplorer,
} from "../../src/tui/explorer.ts";
import { explorerFrame } from "../../src/tui/explorerview.ts";
import { linesToSvg, saveImage } from "../../src/tui/export.ts";
import { screenView } from "../../src/tui/screen.tsx";

afterEach(cleanup);

const shade = (dark: string) => ({ dark, light: "#334455" });
const EFFORTS = [
  ["low", "Low", 20],
  ["high", "High", 40],
] as const;
function variants(family: string, name: string, score: number, extra: Partial<Variant> = {}) {
  return EFFORTS.map(([effort, effortLabel, effortOrder], i): Variant => {
    const scale = i + 1;
    return {
      id: `${family}-${effort}`,
      family,
      name,
      lab: "lab",
      labName: "Lab",
      released: "2026-10-01",
      open: false,
      deprecated: false,
      effort,
      effortLabel,
      effortOrder,
      intelligence: score + i * 5,
      cost: score * 0.02 * scale,
      costTotal: score * 2 * scale,
      tokens: score * 100 * scale,
      tokensTotal: score * 10_000 * scale,
      time: score * scale,
      speed: 80,
      inputPrice: 2,
      outputPrice: 10,
      context: 200_000,
      code: null,
      ...extra,
    };
  });
}
/** Two default models, one notable model and one that only "Show all models" lists. */
const catalog: Catalog = {
  variants: [
    ...variants("alpha", "Alpha One", 60),
    ...variants("beta", "Beta Two", 50),
    ...variants("gamma", "Gamma Three", 40),
    ...variants("delta", "Delta Four", 30, { open: true }),
  ],
  frontier: [
    { family: "alpha", tier: "Large", color: shade("#df9477") },
    { family: "beta", tier: "Small", color: shade("#a8cd79") },
  ],
  notable: [{ family: "gamma", color: shade("#77aadf") }],
  labs: [{ id: "lab", name: "Lab", color: shade("#cccccc") }],
};
const press = (state: Explorer, ...keys: string[]) => keys.reduce(explorerKey, state);
const type = (state: Explorer, query: string): Explorer => ({
  ...state,
  picker: { browse: {}, ...state.picker, query, editing: true, cursor: undefined },
});
const usageData = () => demoStates().slop.explorer?.usageData;
const text = (state: Explorer, width = 120, height = 30) =>
  explorerFrame(state, { width, height, spinner: "" })
    .lines.map((line) => line.map((part) => part.text).join(""))
    .join("\n");

test("arrows select a variant, Space pins it and Esc clears the emphasis", () => {
  const start = createExplorer(catalog);
  const moved = press(start, "down");
  expect(moved.emphasis.cursor).toStartWith("alpha-");
  const pinned = press(moved, "space");
  expect(pinned.emphasis.pinned).toBe(moved.emphasis.cursor);
  const compared = press(pinned, "down");
  expect(compared.emphasis.cursor).toStartWith("beta-");
  expect(compared.emphasis.pinned).toBe(moved.emphasis.cursor);
  expect(text(compared)).toMatch(/Selected\s+Hovered/);
  expect(text(compared)).toMatch(/Intelligence index\s+[\d.]+\s+[\d.]+\s+[\d.]+×/);
  expect(press(compared, "f").emphasis.highlights).toEqual(["beta"]);
  expect(press(compared, "f", "esc").emphasis).toEqual({ highlights: [] });
});

test("option keys change only the charts that have the option", () => {
  const start = createExplorer(catalog);
  expect(start.benchmarks.chart).toBe("cost-intelligence");
  expect(press(start, "p").benchmarks.frontier).toBe(!start.benchmarks.frontier);
  expect(press(start, "s").benchmarks.linear).toEqual(["cost-intelligence"]);
  expect(press(start, "o")).toBe(start);
  expect(press(start, "t")).toBe(start);
  const tokens = press(start, "m", "m");
  expect(tokens.benchmarks.chart).toBe("tokens-task");
  expect(benchmarkOf(tokens).kind).toBe("bars");
  expect(press(tokens, "p")).toBe(tokens);
  expect(benchmarkOf(press(tokens, "t")).kind).toBe("scatter");
  expect(press(tokens, "o").benchmarks.sort).toBe("desc");
  expect(press(tokens, "M", "M", "M").benchmarks.chart).toBe("cost-total");
});

test("the model list searches, toggles models and focuses the one under the cursor", () => {
  const open = press(createExplorer(catalog), "/");
  expect(open.picker?.editing).toBe(true);
  const found = press(type(open, "gamma"), "enter");
  expect(found.emphasis.focus).toBe("gamma");
  const added = press(found, "space");
  expect(added.benchmarks.selected).toContain("gamma");
  expect(press(added, "space").benchmarks.selected).not.toContain("gamma");
  // Closing the list keeps the models and ends the focus.
  const closed = press(added, "esc");
  expect(closed.picker).toBeUndefined();
  expect(closed.emphasis.focus).toBeUndefined();
  expect(closed.benchmarks.selected).toContain("gamma");
  const missing = type(open, "zzz");
  expect(text(missing)).toContain("No models match");
  // Enter stays in the search field instead of on Reset, where Space would discard the models.
  expect(press(missing, "enter")).toBe(missing);
});

test("the action menu isolates a model and keeps the others available", () => {
  const menu = press(createExplorer(catalog), "down", "a");
  expect(menu.menu?.items.length).toBeGreaterThan(3);
  const only = menu.menu?.items.findIndex((item) => /only/i.test(item.label)) ?? -1;
  expect(only).toBeGreaterThanOrEqual(0);
  const done = press(menu, ...Array<string>(only).fill("down"), "enter");
  expect(done.menu).toBeUndefined();
  expect(done.benchmarks.selected).toEqual(["alpha"]);
  expect(press(menu, "esc").benchmarks).toBe(menu.benchmarks);
});

test("a view survives its site link", () => {
  const view = press(createExplorer(catalog), "m", "m", "t", "s", "c", "n");
  const link = siteLink(catalog, view);
  expect(link).toStartWith("https://slopalytics.com/?chart=tokens-task&");
  expect(parseSiteLink(catalog, link).benchmarks).toEqual(view.benchmarks);
  expect(siteLink(catalog, createExplorer(catalog))).toBe("https://slopalytics.com/");
  const usage = press(createExplorer(catalog), "u", "b", "t");
  expect(parseSiteLink(catalog, siteLink(catalog, usage))).toMatchObject({
    section: "usage",
    usage: usage.usage,
  });
  expect(() => parseSiteLink(catalog, "https://example.com/?chart=cost-task")).toThrow();
});

test("a reload keeps the chosen models and follows new defaults only when unchanged", () => {
  const next = {
    ...catalog,
    variants: catalog.variants.filter((item) => item.family !== "beta"),
    frontier: catalog.frontier.filter((item) => item.family !== "beta"),
  };
  const start = createExplorer(catalog);
  expect(refreshExplorer(start, next).benchmarks.selected).toEqual(["alpha"]);
  const chosen = press(type(press(start, "/"), "gamma"), "enter", "space");
  expect(refreshExplorer(chosen, next).benchmarks.selected.toSorted()).toEqual(["alpha", "gamma"]);
});

test("usage keys change the measure, the window and the inspected day", () => {
  const start: Explorer = { ...press(createExplorer(catalog), "u"), usageData: usageData() };
  expect(start.section).toBe("usage");
  const day = press(start, "left").usageEmphasis.day;
  expect(day).toBeNumber();
  expect(press(start, "left", "left").usageEmphasis.day).toBe(Number(day) - 1);
  // The day index belongs to the old window.
  expect(press(start, "left", "w").usageEmphasis.day).toBeUndefined();
  expect(press(start, "t").usage.metric).not.toBe(start.usage.metric);
  expect(press(start, "m", "v").usage.allModels).toBe(true);
  expect(press(start, "b", "m", "b").usage.vs).toBe(press(start, "b").usage.vs);
});

test("every chart and layer fits every supported size and keeps its targets inside", () => {
  const start = { ...createExplorer(catalog), usageData: usageData() };
  const states: Explorer[] = [];
  for (const base of [start, press(start, "down", "space", "down"), press(start, "p", "c")]) {
    let state = base;
    for (let i = 0; i < 6; i++, state = press(state, "m")) states.push(state, press(state, "/"));
    states.push(press(base, "a"), press(base, "t"));
  }
  let usage = press(start, "u");
  for (let i = 0; i < 3; i++, usage = press(usage, "m"))
    states.push(usage, press(usage, "b", "left"), press(usage, "/"), press(usage, "t", "down"));
  states.push({ ...press(start, "u"), usageData: undefined });
  states.push({ ...press(start, "u"), usageData: undefined, usageError: "HTTP 503" });
  for (const width of [36, 47, 60, 80, 100, 116, 160, 220])
    for (const height of [5, 8, 9, 13, 21, 37])
      for (const state of states) {
        const { lines, hits } = explorerFrame(state, { width, height, spinner: "" });
        expect(lines).toHaveLength(height);
        for (const line of lines)
          expect(Bun.stringWidth(line.map((part) => part.text).join(""))).toBeLessThanOrEqual(
            width,
          );
        for (const hit of hits) {
          expect(hit.x).toBeGreaterThanOrEqual(0);
          expect(hit.x + hit.width).toBeLessThanOrEqual(width);
          expect(hit.y).toBeGreaterThanOrEqual(0);
          expect(hit.y).toBeLessThan(height);
        }
      }
});

test("an exported chart is well-formed and never replaces a file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lmboard-export-test-"));
  try {
    const svg = linesToSvg("Cost <&> score", [[{ text: " a<b ", color: "strong" }]], "dark");
    expect(svg).toContain("Cost &lt;&amp;&gt; score");
    expect(svg).toContain(">a&lt;b</text>");
    // Fonts leave gaps between block characters, so these are shapes that fill their cells.
    const blocks = linesToSvg("x", [[{ text: "█▄ a" }]], "dark");
    expect(blocks.match(/<rect x="\d+" y="[\d.]+" width="\d+" height="(18|9)"/g)).toHaveLength(2);
    expect(blocks).not.toMatch(/[█▄]/);
    expect(await saveImage("cost-task", svg, directory)).toBe("slopalytics-cost-task.svg");
    expect(await saveImage("cost-task", "second", directory)).toBe("slopalytics-cost-task-2.svg");
    expect(await Bun.file(join(directory, "slopalytics-cost-task.svg")).text()).toBe(svg);
    expect(await readdir(directory)).toHaveLength(2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("usage data survives a missing history but not a missing snapshot", async () => {
  const body = await Bun.file(
    new URL("../fixtures/slopalytics_usage.json", import.meta.url),
  ).text();
  const answer = (failing: string) => async (url: string) =>
    url.includes(failing) ? new Response(null, { status: 404 }) : new Response(body);
  const data = await loadUsage(undefined, { request: answer("history") });
  expect(data.history).toBeUndefined();
  expect(data.warning).toContain("404");
  await expect(loadUsage(undefined, { request: answer("t3-usage") })).rejects.toThrow("404");
});

function start(width: number, height: number, link?: string) {
  const app = render(<Box />);
  Object.defineProperties(app.stdout, {
    isTTY: { value: true },
    columns: { value: width },
    rows: { value: height },
  });
  const states = demoStates();
  states.slop.explorer = { ...createExplorer(catalog, link), usageData: usageData() };
  app.rerender(<App demo initialBoard={1} initialData={states} />);
  const frame = () => app.frames.findLast((text) => !text.startsWith("\x1b[?")) ?? "";
  return {
    frame,
    /** Texts that the app sent to the clipboard. */
    copied: () =>
      app.frames.flatMap((text) => {
        const [, data] = /\]52;c;([\w+/=]*)/.exec(text) ?? [];
        return data ? [Buffer.from(data, "base64").toString()] : [];
      }),
    async keys(...inputs: string[]) {
      for (const input of inputs) {
        await Bun.sleep(15);
        app.stdin.write(input);
      }
      await Bun.sleep(30);
    },
    async click(label: string) {
      const lines = frame().split("\n");
      const y = lines.findIndex((line, i) => i > 0 && line.includes(label));
      if (y < 0) throw new Error(`no ${label}: ${frame()}`);
      const x = Bun.stringWidth(lines[y]?.slice(0, lines[y]?.indexOf(label)) ?? "");
      app.stdin.write(`\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`);
      await Bun.sleep(30);
    },
  };
}

test("the board opens as a chart, and typed text goes to the model search", async () => {
  const app = start(80, 24);
  await app.keys();
  expect(app.frame()).toContain("Pareto line");
  await app.keys("/", "gamma");
  expect(app.frame()).toContain("gamma▏");
  // "q" and digits are text here, not commands.
  await app.keys("\x15", "q1");
  expect(app.frame()).toContain("/ q1▏");
  await app.keys("\x15", "gamma", "\r", " ");
  expect(app.frame()).toMatch(/\[x\] Gamma Three/);
  await app.keys("\x1b");
  expect(app.frame()).toContain("Gamma Three");
  expect(app.frame()).toContain("m chart");
});

test("Enter opens the details of the best variant and arrows change it there", async () => {
  const app = start(80, 24);
  await app.keys("\r");
  expect(app.frame()).toContain("Alpha One");
  expect(app.frame()).toMatch(/Provider\s+Lab/);
  await app.keys("\x1b");
  expect(app.frame()).toContain("Pareto line");
});

test("clicks change charts, options and sections", async () => {
  const app = start(160, 40);
  await app.keys();
  await app.click("[ ] Code only");
  expect(app.frame()).toContain("[x] Code only");
  await app.click("[x] Code only");
  await app.click("Total cost");
  expect(app.frame()).toContain("Group by model");
  await app.click("Usage");
  expect(app.frame()).toContain("Head to head");
});

test("keys that arrive together each count, and modifiers do nothing", async () => {
  const app = start(80, 24);
  await app.keys("\x1b[B\x1b[B");
  expect(app.frame()).toContain("Beta Two");
  const before = app.frame();
  await app.keys("\x0c", "\x1bm", "\x1bu");
  expect(app.frame()).toBe(before);
});

test("usage loads when its section opens, and a failure leaves the benchmarks usable", async () => {
  const blocked = Object.assign(async () => new Response("blocked", { status: 403 }), {
    preconnect: globalThis.fetch.preconnect,
  });
  const request = spyOn(globalThis, "fetch").mockImplementation(blocked);
  const originalCache = process.env.XDG_CACHE_HOME;
  const directory = await mkdtemp(join(tmpdir(), "lmboard-usage-test-"));
  process.env.XDG_CACHE_HOME = directory;
  try {
    const app = render(<Box />);
    const states = demoStates();
    states.slop.explorer = createExplorer(catalog);
    app.rerender(<App mouse={false} initialBoard={1} initialData={states} />);
    await Bun.sleep(60);
    const asked = () => request.mock.calls.filter(([url]) => String(url).includes("t3-")).length;
    expect(asked()).toBe(0);
    app.stdin.write("u");
    await Bun.sleep(60);
    expect(asked()).toBe(2);
    expect(app.lastFrame()).toContain("Cannot load usage data");
    app.stdin.write("u");
    await Bun.sleep(60);
    expect(app.lastFrame()).toContain("Pareto line");
  } finally {
    cleanup();
    request.mockRestore();
    if (originalCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = originalCache;
    await rm(directory, { recursive: true, force: true });
  }
});

test("the status line reports a missing history and a failed usage reload", () => {
  const states = demoStates();
  const { snapshot } = usageData() ?? {};
  if (!snapshot) throw new Error("missing usage data");
  const status = (change: Partial<Explorer>) => {
    states.slop.explorer = {
      ...press(createExplorer(catalog), "u"),
      usageData: { snapshot, warning: "Full usage history unavailable: HTTP 404" },
      ...change,
    };
    const { lines } = screenView({ width: 100, height: 24, active: 1, states });
    return lines.map((line) => line.map((part) => part.text).join("")).join("\n");
  };
  expect(status({})).toContain("Full usage history unavailable");
  expect(status({ usageError: "HTTP 503" })).toContain("Reload failed: HTTP 503");
  expect(status({ section: "benchmarks" })).not.toContain("unavailable");
});

test("a comparison shows every number in full at the smallest sizes", () => {
  const extreme: Catalog = {
    ...catalog,
    variants: [
      ...variants("alpha", "Alpha One", 60, { time: 1012, cost: 12.35, tokens: 199_400 }),
      ...variants("beta", "Beta Two", 50, { time: 28.8, cost: 0.00763, tokens: 52_600 }),
    ],
  };
  const state = press(createExplorer(extreme), "down", "space", "down");
  const render = (width: number, height: number, open: boolean) =>
    explorerFrame(state, {
      width,
      height,
      spinner: "",
      details: open ? (lines) => ({ lines: lines.slice(0, height - 1), hits: [] }) : undefined,
    })
      .lines.map((line) => line.map((part) => part.text).join(""))
      .join("\n");
  for (const output of [render(36, 24, true), render(116, 30, false)]) {
    expect(output).toMatch(/Selected +Hovered +Multi\./);
    expect(output).toMatch(/ 16m 52s +28\.8s +0\.0285×/);
    expect(output).toMatch(/ +0\.000618×/);
    expect(output).not.toContain("…");
  }
});

test("y in Usage copies the emphasized series, never the hidden variant", async () => {
  const app = start(100, 30);
  await app.keys("j", "u", "y");
  expect(app.frame()).toContain("No value to copy");
  await app.keys("j", "y");
  expect(app.copied()).toEqual(["Claude Code"]);
});
