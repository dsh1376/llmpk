/** The body of a ranking board: the line of options, then the table or a chart. */
import { type Board, metricOf } from "../model.ts";
import { type BoardChart, rangeChart, scatterChart, stackChart } from "./boardcharts.ts";
import { historyChart } from "./historychart.ts";
import { ellipsis, fitItems, widthOf } from "./layout.ts";
import { barChart, rankingTable } from "./ranking.ts";
import { type BoardState, openSlice } from "./state.ts";
import { type Action, type Block, type Hit, type Line, type Part, pad, shift } from "./text.ts";
import {
  canFrontier,
  canLog,
  canStepAxis,
  canStepBreakdown,
  chartState,
  flipScale,
  isLinear,
  openRange,
  openStack,
  stepAxis,
  stepBreakdown,
  stepSlice,
  viewOf,
  xAxisOf,
} from "./views.ts";

export type ChartFunction = (
  board: Board,
  state: BoardState,
  width: number,
  height: number,
) => BoardChart;
export type Charts = Record<"scatter" | "stack" | "range" | "history", ChartFunction>;
export const CHARTS: Charts = {
  scatter: scatterChart,
  stack: stackChart,
  range: rangeChart,
  history: historyChart,
};

/** A run of one option, with the target of a click on it. */
type Piece = Part & { action?: Action };
/** `long` names the option; `short` keeps its key and its open choice. */
interface Option {
  priority: number;
  long: Piece[];
  short: Piece[];
}
const change = (apply: (state: BoardState) => BoardState): Action => ({ type: "board", apply });
const space: Piece = { text: " " };
const keyName = (text: string): Piece => ({ text, color: "strong", bold: true });
const value = (text: string, action: Action): Piece => ({ text, color: "strong", action });

/** One of several, with arrows to the previous and the next one. */
function choice(
  key: string,
  label: string,
  name: string,
  priority: number,
  step: (delta: number) => Action,
  open: Action,
): Option {
  const arrow = (text: string, delta: number): Piece => ({
    text,
    color: "muted",
    action: step(delta),
  });
  return {
    priority,
    long: [
      keyName(key),
      space,
      { text: label, color: "muted" },
      space,
      arrow("‹", -1),
      space,
      value(ellipsis(name, 24), open),
      space,
      arrow("›", 1),
    ],
    short: [keyName(key), space, arrow("‹", -1), value(ellipsis(name, 16), open), arrow("›", 1)],
  };
}
/** An option with one choice: its name, without the key and the arrows. */
function only(label: string, name: string, priority: number): Option {
  const pieces = (width: number): Piece[] => [
    { text: label, color: "muted" },
    space,
    { text: ellipsis(name, width), color: "strong" },
  ];
  return { priority, long: pieces(24), short: pieces(16) };
}
function toggle(key: string, label: string, on: boolean, priority: number, action: Action) {
  const piece = { ...value(`${on ? "[x]" : "[ ]"} ${label}`, action), bold: false };
  const pieces = [keyName(key), space, piece];
  return { priority, long: pieces, short: pieces };
}

function scaleOption(board: Board, state: BoardState): Option {
  const now = isLinear(state, metricOf(board, xAxisOf(board, state) ?? ""));
  const scale = (label: string, linear: boolean): Piece => ({
    text: label,
    color: now === linear ? "strong" : "muted",
    underline: now === linear,
    action: change((s) => ({ ...s, linear })),
  });
  const flip = change((s) => flipScale(board, s));
  return {
    priority: 3,
    long: [keyName("L"), space, scale("Linear", true), space, scale("Log", false)],
    short: [keyName("L"), space, value(now ? "Linear" : "Log", flip)],
  };
}

function optionsOf(board: Board, state: BoardState): Option[] {
  const options: Option[] = [];
  if (state.slices?.length) {
    const name = openSlice(state)?.label ?? "Overall";
    const step = (delta: number) => change((s) => stepSlice(s, delta));
    options.push(choice("t", "Category", name, 0, step, { type: "list", kind: "categories" }));
  }
  const view = viewOf(board, state);
  if (view === "scatter") {
    const key = xAxisOf(board, state) ?? "";
    const axis = metricOf(board, key);
    const name = axis?.short ?? axis?.label ?? "-";
    const step = (delta: number) => change((s) => stepAxis(board, s, delta));
    const many = canStepAxis(board, state);
    options.push(many ? choice("a", "X", name, 1, step, step(1)) : only("X", name, 1));
    if (canLog(board, state)) options.push(scaleOption(board, state));
    if (canFrontier(board, state)) {
      const pareto = change((s) => ({ ...s, noFrontier: !s.noFrontier }));
      options.push(toggle("p", "Pareto", !state.noFrontier, 2, pareto));
    }
    const labels = change((s) => ({ ...s, noLabels: !s.noLabels }));
    options.push(toggle("n", "Labels", !state.noLabels, 4, labels));
  }
  if (view === "stack" || view === "range") {
    const open = view === "stack" ? openStack(board, state) : openRange(board, state);
    const step = (delta: number) => change((s) => stepBreakdown(board, s, delta));
    const label = view === "stack" ? "Breakdown" : "Measure";
    const name = open?.label ?? "-";
    const many = canStepBreakdown(board, state);
    options.push(many ? choice("b", label, name, 1, step, step(1)) : only(label, name, 1));
  }
  return options;
}

/** The category and the options of the view, or no line. */
export function optionLine(board: Board, state: BoardState, width: number): Block {
  const options = optionsOf(board, state);
  if (!options.length) return { lines: [], hits: [] };
  const fits = (short: boolean) =>
    fitItems(
      options.toSorted((a, b) => a.priority - b.priority),
      width - 1,
      3,
      (option) => widthOf((short ? option.short : option.long).map((piece) => piece.text).join("")),
    );
  const short = fits(false).length < options.length;
  const chosen = new Set(fits(short));
  const line: Line = [{ text: " " }];
  const hits: Hit[] = [];
  let x = 1;
  for (const option of options.filter((item) => chosen.has(item))) {
    if (x > 1) {
      line.push({ text: "   " });
      x += 3;
    }
    for (const { action, ...part } of short ? option.short : option.long) {
      if (action) hits.push({ x, y: 0, width: widthOf(part.text), action });
      line.push(part);
      x += widthOf(part.text);
    }
  }
  return { lines: [line], hits };
}

/** The title of an exported chart: the board, what the chart shows and the source. */
export function chartTitle(board: Board, state: BoardState): string {
  const view = viewOf(board, state);
  const name = (key: string) => {
    const column = metricOf(board, key);
    return column?.detail ?? column?.label ?? key;
  };
  const shown =
    view === "stack"
      ? openStack(board, state)?.label
      : view === "range"
        ? openRange(board, state)?.label
        : view === "scatter"
          ? `${name(state.sort)} vs ${name(xAxisOf(board, state) ?? "")}`
          : view === "history"
            ? `${name(board.history?.metric ?? "")} by day`
            : name(state.sort);
  return [board.label, openSlice(state)?.label, shown, board.source].filter(Boolean).join(" · ");
}

export interface BoardView extends Block {
  /** Lines of a chart, for an export. */
  chart?: Line[];
  /** What a chart says for the status line. */
  status?: string;
}
const SCROLLBAR = new Set(["│", "┃"]);
/** The edge takes the last cell of a line, unless the chart has its scrollbar there. */
function shareEdge(line: Line, width: number, edge: Part): Line {
  const scrolls = SCROLLBAR.has(line.at(-1)?.text ?? "");
  return scrolls ? pad(line, width) : [...pad(line, width - 1), edge];
}
const withoutScrollbar = (line: Line): Line =>
  SCROLLBAR.has(line.at(-1)?.text ?? "") ? line.slice(0, -1) : line;
/** `divider`: a side pane is at the right, so the last column separates it. */
export function boardView(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
  charts: Charts,
): BoardView {
  const view = viewOf(board, state);
  const options = optionLine(board, state, width - 1);
  const edge: Part = divider ? { text: "│", color: "rule" } : { text: " " };
  const head = options.lines.map((line) => [...pad(line, width - 1), edge]);
  const rest = height - head.length;
  let body: Block;
  let chart: Line[] | undefined;
  let status: string | undefined;
  if (view === "table") body = rankingTable(board, state, width, rest, divider);
  else if (view === "chart") {
    body = barChart(board, state, width, rest, divider);
    // The last part of each line is the scrollbar or the divider.
    chart = body.lines.map((line) => line.slice(0, -1));
  } else {
    // A chart of rows has its scrollbar in its last column, as the table does. A plot
    // uses every column, so it stops before the edge.
    const list = view !== "scatter" && view !== "history";
    const draw = charts[view as keyof Charts];
    const drawn = draw(board, chartState(board, state), list ? width : width - 1, rest);
    status = drawn.status;
    // A chart with nothing to draw only says why, which is not a chart to save.
    if (status !== undefined) chart = list ? drawn.lines.map(withoutScrollbar) : drawn.lines;
    body = {
      lines: Array.from({ length: rest }, (_, y) => {
        const line = drawn.lines[y] ?? [];
        return list ? shareEdge(line, width, edge) : [...pad(line, width - 1), edge];
      }),
      hits: drawn.hits,
    };
  }
  return {
    lines: [...head, ...body.lines],
    hits: [...options.hits, ...shift(body.hits, 0, head.length)],
    chart,
    status,
  };
}
