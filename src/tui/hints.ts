/** The footer: key hints of what is on screen, and the line of the text search. */
import { type Board, metricOf } from "../model.ts";
import { columnCount, type Directory } from "./directoryview.ts";
import type { Explorer } from "./explorer.ts";
import { facetsOf } from "./facets.ts";
import { filterTail, fitItems, widthOf } from "./layout.ts";
import type { ListPanel } from "./listpanel.ts";
import {
  type Best,
  type BoardState,
  canToggleDeprecated,
  hasTraits,
  listedRows,
  nextBest,
  rowsFor,
  selectedIndex,
} from "./state.ts";
import type { Line } from "./text.ts";
import {
  availableViews,
  canFrontier,
  canLog,
  canStepAxis,
  canStepBreakdown,
  isLinear,
  metricsOf,
  nextViewOf,
  VIEW_NAMES,
  viewOf,
  xAxisOf,
} from "./views.ts";

/** Key, action, and priority when the line is too narrow for all hints. */
export type Hint = [key: string, action: string, priority: number];
interface Screen {
  width: number;
  panel?: "help" | "details" | "compare";
}
const BEST: Record<NonNullable<Best>, string> = {
  modes: "best modes",
  creators: "best creators",
};
const END: Hint[] = [
  ["?", "help", 2],
  ["q", "quit", 1],
];

/** Keys of marks, the web page, lists, charts and categories, which ranking boards have. */
function rankingHints(board: Board, state: BoardState): Hint[] {
  const view = viewOf(board, state);
  const rows = rowsFor(state);
  const row = rows[selectedIndex(state, rows)];
  const marks = state.marked?.length ?? 0;
  const marked = Boolean(row && state.marked?.includes(row.id));
  const hints: Hint[] = [
    ["Space", marked ? "unmark" : "mark", 6.4],
    ["c", "compare", marks ? 3.8 : 6.6],
    ["w", "web", 7.5],
  ];
  if (marks) hints.push(["C", "clear marks", 6.8]);
  if (metricsOf(board, listedRows(state)).length > 1) hints.push(["s", "sort", 6.2]);
  if (view !== "table") hints.push(["e", "export", 7.6]);
  if (view === "scatter") {
    if (canStepAxis(board, state)) hints.push(["a", "X axis", 3.5]);
    if (canLog(board, state))
      hints.push([
        "L",
        isLinear(state, metricOf(board, xAxisOf(board, state) ?? "")) ? "log" : "linear",
        9.5,
      ]);
    if (canFrontier(board, state)) hints.push(["p", "Pareto", 9.6]);
    hints.push(["n", "labels", 9.7]);
  }
  if (canStepBreakdown(board, state))
    hints.push(["b", view === "stack" ? "breakdown" : "measure", 3.5]);
  if (state.slices?.length) hints.push(["t", "category", 3.6], ["S", "categories", 9]);
  return hints;
}

export function hintsFor(
  board: Board,
  state: BoardState,
  { width, panel }: Screen,
  count: number,
  scrolls: boolean,
): Hint[] {
  // The tab with a directory says how to open it.
  const inDirectory = board.group !== undefined;
  const ranking = board.layout === "ranking";
  const boards = (priority: number): Hint[] => (inDirectory ? [["d", "boards", priority]] : []);
  const deprecated = (priority: number): Hint[] =>
    canToggleDeprecated(state)
      ? [["x", state.showDeprecated ? "hide deprecated" : "show deprecated", priority]]
      : [];
  const close: Hint[] = [
    ["Esc", "close", 0],
    ["?", panel === "help" ? "close" : "help", panel === "help" ? 9 : 3],
    ["q", "quit", 1],
  ];
  const scroll: Hint[] = scrolls ? [["↑↓", "scroll", 0]] : [];
  if (panel === "help") return [...scroll, ...close, ...boards(6)];
  if (panel)
    return [
      ...scroll,
      ["←→", board.item, 2],
      ...close,
      ["y", "copy", 4],
      ["Y", "URL", 5],
      ...boards(6),
      ...(ranking
        ? rankingHints(board, state).filter(([key]) => ["Space", "c", "w"].includes(key))
        : []),
    ];
  if (!state.rows.length)
    return [
      ...(state.loading ? [] : [["r", state.error ? "retry" : "reload", 0] as Hint]),
      ...boards(0),
      ["[ ]", "board", 3],
      ...END,
    ];
  const narrowed = Boolean(state.filter) || hasTraits(state);
  if (!count)
    return [
      ...(state.filter ? [["/", "edit", 0] as Hint] : []),
      ...(narrowed ? [["Esc", "clear", 0] as Hint] : []),
      ...(hasTraits(state) ? [["f", "filter", 0.5] as Hint] : []),
      ...(state.slices?.length ? [["t", "category", 0.7] as Hint] : []),
      ...deprecated(2),
      ...boards(2.5),
      ...END,
    ];
  const small = width < 54;
  const view = ranking ? viewOf(board, state) : state.view;
  const views = availableViews(board, state);
  const metrics = ranking && view !== "table" ? metricsOf(board, listedRows(state)) : board.columns;
  const horizontal =
    board.layout === "calendar"
      ? "month"
      : board.groupField
        ? "section"
        : view === "history"
          ? "day"
          : metrics.length > 1
            ? "metric"
            : "";
  const best = ranking ? nextBest(board, state) : undefined;
  // `v` has something to do while the rows can be grouped, or a grouping is on.
  const groups = ranking && Boolean(best || state.bestOnly || state.bestCreators);
  return [
    ["↑↓", board.item, 5],
    ...(horizontal ? [["←→", horizontal, 4] as Hint] : []),
    ...boards(0),
    ["/", small || ranking ? "find" : "filter", 0],
    ...(ranking && facetsOf(state).length ? [["f", "filter", 2.2] as Hint] : []),
    // On a narrow screen Enter gives way to d, ? and q.
    ["Enter", small ? "info" : board.reading ? "read" : "details", inDirectory ? 2.5 : 0],
    ...(narrowed ? [["Esc", "clear", 3] as Hint] : []),
    ...(views.length > 1 ? [["m", VIEW_NAMES[nextViewOf(board, state)], 2.7] as Hint] : []),
    ...END,
    ...(board.layout === "calendar" ? [] : [["o", "reverse", 7] as Hint]),
    ...(groups ? [["v", best ? BEST[best] : "all rows", 6] as Hint] : []),
    ...deprecated(6),
    ["r", "reload", 8],
    ["y", board.copyUrl ? "copy URL" : "copy", 9],
    ...(ranking ? rankingHints(board, state) : []),
  ];
}

const explorerEnd: Hint[] = END;
/** Keys of the open layer: menu, search field, list, usage chart or benchmark chart. */
export function explorerHints(state: Explorer, screen: Screen, scrolls: boolean): Hint[] {
  const small = screen.width < 54;
  if (screen.panel)
    return [
      ...(scrolls ? [["↑↓", "scroll", 0] as Hint] : []),
      ["←→", state.section === "usage" ? "day" : "effort", 3],
      ["Esc", "close", 0],
      ...explorerEnd,
    ];
  if (state.menu)
    return [["↑↓", "action", 0], ["Enter", "run", 0], ["Esc", "close", 0], ...explorerEnd];
  if (state.picker?.editing && state.section === "benchmarks")
    return [
      ["Type", "to search", 1],
      ["Enter", "list", 0],
      ["Esc", "close", 0],
    ];
  if (state.picker)
    return [
      ["↑↓←→", "move", 1],
      ["Space", "toggle", 0],
      ...(state.section === "usage"
        ? []
        : [["a", "actions", 3] as Hint, ["f", "highlight", 4] as Hint]),
      ["Esc", "close", 0],
      ...explorerEnd,
    ];
  const usage = state.section === "usage";
  return [
    ["↑↓", usage ? "series" : "model", 4],
    ["←→", usage ? "day" : "effort", 4],
    ["m", "chart", 0],
    ["u", usage ? "benchmarks" : "usage", 3],
    ["/", usage ? "harnesses" : small ? "find" : "models", 0],
    ["Enter", small ? "info" : "details", 3],
    ...explorerEnd,
    ...(usage
      ? []
      : ([
          ["Space", "pin", 5],
          ["f", "highlight", 6],
          ["a", "actions", 6],
        ] as Hint[])),
    ["e", "export", 8],
    ["Y", "link", 7],
    ["r", "reload", 9],
  ];
}

export function directoryHints(directory: Directory, width: number): Hint[] {
  return [
    ["↑↓", "move", 2],
    ...(columnCount(width) > 1 ? [["←→", "column", 3] as Hint] : []),
    ["Enter", "open", 0],
    ["Esc", directory.query ? "clear" : "close", 0],
    ["Ctrl-C", "quit", 1],
  ];
}

/** Keys of the list of filters, metrics or categories. Letters are text there. */
export function listHints(list: ListPanel): Hint[] {
  const choose: Hint =
    list.kind === "filters"
      ? ["Space", "toggle", 0]
      : ["Enter", list.kind === "metrics" ? "sort" : "open", 0];
  return [
    ["↑↓", "move", 2],
    choose,
    ["Esc", list.query ? "clear" : "close", 0],
    ["Type", "search", 3],
    ["Ctrl-C", "quit", 1],
  ];
}

export function compareHints(marks: number, scrolls: boolean, pages: boolean): Hint[] {
  return [
    ...(scrolls ? [["↑↓", "scroll", 0] as Hint] : []),
    ...(pages ? [["←→", "models", 0] as Hint] : []),
    ["Esc", "close", 0],
    ...(marks ? [["C", "clear marks", 3] as Hint] : []),
    ...END,
  ];
}

export function keyLine(hints: Hint[], width: number): Line {
  const chosen = new Set(
    fitItems(
      hints.toSorted((a, b) => a[2] - b[2]),
      width - 2,
      2,
      ([key, action]) => widthOf(`${key} ${action}`),
    ),
  );
  return hints
    .filter((hint) => chosen.has(hint))
    .flatMap(
      ([key, action], i): Line => [
        { text: i ? "  " : " " },
        { text: key, color: "strong", bold: true },
        { text: ` ${action}`, color: "muted" },
      ],
    );
}

export function editLine(filter: string, width: number): Line {
  const hint = width >= 56 ? "  Enter keep · Esc clear" : "  Esc clear";
  return [
    { text: " / ", color: "strong", bold: true },
    { text: filterTail(filter, width - 5 - widthOf(hint)), color: "text" },
    { text: "▏", color: "strong" },
    { text: hint, color: "muted" },
  ];
}
