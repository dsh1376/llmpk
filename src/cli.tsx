#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { render, renderToString } from "ink";
import { loadBoard, loadHistory, loadUsage } from "./data/client.ts";
import { demoHistory, demoRows, demoSlices, demoStates } from "./data/demo.ts";
import { boardById, DIRECTORY } from "./directory.ts";
import { BOARDS, type Board, VERSION } from "./model.ts";
import { siteAddress } from "./slop/link.ts";
import { App } from "./tui/app.tsx";
import { detectTheme } from "./tui/background.ts";
import { createExplorer } from "./tui/explorer.ts";
import { Screen } from "./tui/screen.tsx";
import {
  type BoardState,
  currentBoard,
  DIRECTORY_TAB,
  initialStates,
  stateOf,
} from "./tui/state.ts";
import { availableViews, loadsHistory, openView, VIEW_NAMES } from "./tui/views.ts";

const HELP = `lmboard ${VERSION} · LLM leaderboards in your terminal

Usage: lmboard [options]
  --board <1-6|id>      Initial board (aa, slop, tracker, hot, daily, resets, or aa/<slug>)
  --list-boards         Print the ID, group and label of every board and exit
  --link <url>          Open a slopalytics.com address with its charts and options
  --demo                Preview the committed, trimmed fixtures without network or cache writes
  --snapshot            Print one frame and exit (fetches only the selected board)
  --view <name>         View of the snapshot: table, bars, scatter, stack,
                        range or history
  --width <cells>       Snapshot width (default 120)
  --height <rows>       Snapshot height (default 30)
  --theme <dark|light>  Color palette (default: from the terminal background; snapshots use dark)
  --no-mouse            Keep normal terminal text selection
  --version             Print version
  --help                Print this help

In app: 1-6 boards · d AA boards · ↑↓ rows · ←→ metric · / find · f filter · m view or chart
        Space mark · c compare · Enter details · ? help · q quit
`;

/** Every board that `--board` takes. The first directory board is the AA tab. */
const listing = (): Board[] => [...BOARDS, ...DIRECTORY.filter((board) => board.feed)];

/** `state` with the view that `--view` names, if the board and its rows have it. */
function withView(board: Board, state: BoardState, name: string): BoardState {
  // A board that failed to load shows its error.
  if (state.error) return state;
  const views = availableViews(board, state);
  const view = views.find((item) => VIEW_NAMES[item] === name);
  if (view) return openView(board, state, view);
  const names = views.map((item) => VIEW_NAMES[item]).join(", ");
  throw new Error(`${board.id} has no ${name} view; available: ${names}`);
}

/** Edits that turn `a` into `b`. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + change));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}
/** Up to three directory IDs that look like `wanted`: they contain it, or few letters differ. */
function closeIds(wanted: string): string[] {
  const slug = wanted.slice("aa/".length).toLowerCase();
  if (!slug) return [];
  return DIRECTORY.filter((board) => board.feed)
    .map(({ id }) => {
      const other = id.slice("aa/".length);
      // A part of an ID is closer than any typing mistake, and less so when the ID is long.
      const score = other.includes(slug) ? other.length / 1000 : distance(slug, other);
      return { id, score };
    })
    .filter(({ score }) => score <= Math.max(2, slug.length / 3))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map(({ id }) => id);
}
function unknownBoard(wanted: string): string {
  if (!wanted.startsWith("aa/")) return "--board must be 1-6 or a board id; see --help";
  const close = closeIds(wanted);
  const hint = close.length ? `did you mean ${close.join(", ")}? See` : "see";
  return `unknown board ${wanted}; ${hint} --list-boards`;
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      board: { type: "string" },
      "list-boards": { type: "boolean" },
      link: { type: "string" },
      demo: { type: "boolean" },
      snapshot: { type: "boolean" },
      view: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      theme: { type: "string" },
      "no-mouse": { type: "boolean" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (values["list-boards"]) {
    const lines = listing().map((board) => `${board.id}\t${board.group ?? ""}\t${board.label}\n`);
    process.stdout.write(lines.join(""));
    return;
  }
  const { link } = values;
  if (link !== undefined) siteAddress(link);
  const wanted = values.board ?? (link === undefined ? "aa" : "slop");
  const tab = BOARDS.findIndex((board, index) => board.id === wanted || `${index + 1}` === wanted);
  // A directory board opens on its tab.
  const choice = tab < 0 ? boardById(wanted)?.id : undefined;
  if (tab < 0 && !choice) throw new Error(unknownBoard(wanted));
  const active = choice ? DIRECTORY_TAB : tab;
  const chosen = values.theme;
  if (chosen !== undefined && chosen !== "dark" && chosen !== "light")
    throw new Error("--theme must be dark or light; see --help");
  const { view } = values;
  if (view !== undefined) {
    if (!values.snapshot) throw new Error("--view needs --snapshot; see --help");
    const board = currentBoard(active, choice);
    if (board?.layout === "explorer")
      throw new Error(`--view does not apply to ${board.id}; --link opens its charts`);
  }
  const initialData = values.demo ? demoStates(link) : undefined;
  if (values.snapshot) {
    const width = Number(values.width ?? 120);
    const height = Number(values.height ?? 30);
    if (
      !Number.isInteger(width) ||
      width < 36 ||
      width > 500 ||
      !Number.isInteger(height) ||
      height < 8 ||
      height > 200
    )
      throw new Error("snapshot dimensions must be width 36-500 and height 8-200");
    const states = initialData ?? initialStates();
    const board = currentBoard(active, choice);
    if (!board) throw new Error("board unavailable");
    if (!values.demo) {
      // A snapshot loads one board, so the others are not pending.
      for (const { id } of BOARDS) states[id] = { ...states[id], loading: false };
      const { catalog, ...result } = await loadBoard(board.id);
      const explorer = catalog && createExplorer(catalog, link);
      if (explorer?.section === "usage") explorer.usageData = await loadUsage();
      states[board.id] = {
        ...stateOf(states, board),
        ...result,
        explorer,
        loading: false,
        updated: Date.now(),
      };
    } else if (board.feed) {
      // Demo data of the tabs is already there.
      let result: Partial<BoardState>;
      try {
        result = {
          rows: demoRows(board.id),
          slices: demoSlices(board.id),
          history: loadsHistory(board) ? undefined : demoHistory(board.id),
        };
      } catch (error) {
        result = { error: error instanceof Error ? error.message : String(error) };
      }
      states[board.id] = { ...stateOf(states, board), ...result, loading: false };
    }
    if (view !== undefined) {
      const state = withView(board, stateOf(states, board), view);
      if (state.view === "history" && !state.history && !state.error)
        state.history = values.demo ? demoHistory(board.id) : await loadHistory(board, state.rows);
      states[board.id] = state;
    }
    const screen = (
      <Screen
        width={width}
        height={height}
        active={active}
        choice={choice}
        states={states}
        demo={values.demo}
        theme={chosen ?? "dark"}
      />
    );
    process.stdout.write(`${renderToString(screen, { columns: width })}\n`);
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error("interactive terminal required; use --snapshot or --demo --snapshot");
  const theme = chosen ?? (await detectTheme(process.stdin, process.stdout));
  const app = render(
    <App
      initialData={initialData}
      initialBoard={active}
      initialChoice={choice}
      mouse={!values["no-mouse"]}
      demo={values.demo}
      theme={theme}
      link={link}
    />,
    // Full-frame redraws replace rows displaced by terminal resize.
    { alternateScreen: true, incrementalRendering: false, exitOnCtrlC: false, patchConsole: false },
  );
  const stop = () => app.unmount();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  process.once("SIGHUP", stop);
  try {
    await app.waitUntilExit();
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    process.off("SIGHUP", stop);
  }
}
try {
  await main();
} catch (error) {
  process.stderr.write(`lmboard: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
