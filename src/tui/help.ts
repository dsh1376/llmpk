import { BOARDS, type Board, type MetricFormat, type View } from "../model.ts";
import { MARK_LIMIT } from "./compare.ts";
import { facetsOf } from "./facets.ts";
import { type BoardState, bestSteps, canToggleDeprecated, listedRows } from "./state.ts";
import { availableViews, metricsOf, rangesOf, scatterKeys, stacksOf, VIEW_NAMES } from "./views.ts";

const OPEN_DIRECTORY: [string, string] = ["d", "Board directory of the AA tab"];
export interface HelpSection {
  title: string;
  /** Key and action pairs. */
  keys?: [string, string][];
  notes?: string[];
}

function horizontal(board: Board): string {
  if (board.layout === "calendar") return "Previous / next month with events";
  if (board.groupField) return "Previous / next section";
  return "Sort by the previous / next metric";
}
const BEST_NAMES = { modes: "best mode of each model", creators: "of each creator" };
/** What `v` cycles, as one line. */
function groupingKey(board: Board, state: BoardState): [string, string][] {
  const steps = bestSteps(board, state).flatMap((step) => (step ? [BEST_NAMES[step]] : []));
  if (!steps.length) return [];
  if (steps[0] === BEST_NAMES.creators) steps[0] = "best of each creator";
  const text = [...steps, "all rows"].join(" / ");
  return [["v", `${text[0]?.toUpperCase()}${text.slice(1)}`]];
}
/** Keys that only some boards have. */
function boardKeys(board: Board, state: BoardState): [string, string][] {
  const keys: [string, string][] = [];
  const ranking = board.layout === "ranking";
  if (board.columns.length > 1 || board.groupField || board.layout === "calendar")
    keys.push(["← →  h l", horizontal(board)]);
  if (board.layout !== "calendar") keys.push(["o", "Reverse the order"]);
  const views = availableViews(board, state);
  if (views.length > 1) {
    const names = views.map((view) => VIEW_NAMES[view]).join(", ");
    keys.push(["m  M", `Next / previous view: ${names}`]);
  }
  if (ranking && metricsOf(board, listedRows(state)).length > 1)
    keys.push(["s", "Choose the sort metric, also one that the table lacks"]);
  if (ranking) keys.push(...groupingKey(board, state));
  if (ranking && facetsOf(state).length)
    keys.push(["f", "Filter by traits. Type to find a value, Space toggles"]);
  if (ranking && state.slices?.length)
    keys.push(["t  T", "Next / previous category"], ["S", "Pick a category from a list"]);
  if (canToggleDeprecated(state)) keys.push(["x", "Show / hide deprecated models"]);
  return keys;
}
/** Keys of the chart views that the board can show. */
function chartKeys(board: Board, state: BoardState): [string, string][] {
  const views = availableViews(board, state);
  const keys: [string, string][] = [];
  if (views.includes("scatter")) {
    const can = scatterKeys(board, state);
    if (can.axis) keys.push(["a  A", "Next / previous X axis of the scatter chart"]);
    if (can.log) keys.push(["L", "Linear / logarithmic X axis"]);
    if (can.frontier) keys.push(["p", "Pareto line"]);
    keys.push(["n", "Point labels"]);
  }
  const rows = listedRows(state);
  if (stacksOf(board, rows).length > 1 || rangesOf(board, rows).length > 1)
    keys.push(["b  B", "Next / previous breakdown or measurement"]);
  if (views.includes("history")) keys.push(["← → in history", "Previous / next day"]);
  if (views.length > 1) keys.push(["e", "Save the chart as an SVG image in the working directory"]);
  return keys;
}
const VIEW_NOTES: [View, string][] = [
  [
    "scatter",
    "Scatter: names for the Pareto line, the 6 best and both ends of X, where they have a clear place. Select or mark a gray point to see its name.",
  ],
  ["stack", "Stack: each part as a share of the total, which is at the right."],
  ["range", "Range: opens in the order of its median. s changes the order."],
  [
    "history",
    "History: the selected row, with the marked rows or else the first 8. Its scale fits them.",
  ],
];
function viewNotes(board: Board, state: BoardState): string[] {
  const views = availableViews(board, state);
  return VIEW_NOTES.flatMap(([view, note]) => (views.includes(view) ? [note] : []));
}
const COMPARISON: HelpSection = {
  title: "Marks and comparison",
  keys: [
    ["Space", `Mark a row, up to ${MARK_LIMIT}`],
    ["c", "Compare the marked rows, or the selected row with another"],
    ["C", "Clear the marks"],
    ["← → in compare", "Show other models"],
  ],
  notes: ["◆ is a marked row. In a comparison, ★ is the best value of a line."],
};
/** What the registry says about a directory board. */
function directoryNotes({ source, columns }: Board): string[] {
  const has = (format: MetricFormat) => columns.some((column) => column.format === format);
  return [
    `Source: ${source}.`,
    ...(has("interval")
      ? ["95% interval: half the width of the confidence interval of the Elo."]
      : []),
    ...(columns.some((column) => column.key === "runCost")
      ? ["Run cost is the price of the whole evaluation run."]
      : []),
    ...columns
      .filter((column) => column.format === "ratio" && column.ascending)
      .map((column) => `${column.short ?? column.label}: lower is better.`),
  ];
}
const noteLines = (board: Board): string[] => [
  `${board.description}.`,
  ...(board.feed ? directoryNotes(board) : (NOTES[board.id] ?? [])),
];
/** Keys of the directory panel, which every board can open. */
const DIRECTORY_HELP: HelpSection = {
  title: "Directory",
  keys: [
    ["Type", "Find a board. All letters and digits are text"],
    ["↑ ↓", "Previous / next entry"],
    ["← →", "Previous / next column"],
    ["PgUp PgDn", "Move a page"],
    ["Home End", "First / last entry"],
    ["Enter", "Open the board. An ↗ entry opens in the browser"],
    ["Ctrl-U", "Clear the search"],
    ["Esc", "Clear the search, then close"],
    ["Mouse", "Click an entry. Wheel and scrollbar move"],
  ],
};

const NOTES: Record<string, string[]> = {
  aa: [
    "Price: USD per million tokens, blend 7:2:1 cache/input/output.",
    "No-cache blend: 3:1 input/output. Cache: 1 - hit/input.",
  ],
  slop: [
    "Cost, time and output tokens are per intelligence-index task. Totals are for a full run.",
    "Pareto line: no other visible variant is both better and cheaper or faster.",
    "Code only: Terminal-Bench and FrontierCode in place of the full index.",
    "Usage: turns of T3 Code users, not shares of the market.",
  ],
  tracker: ["Release and leak evidence, sorted by last sighting."],
  hot: ["Titles and summaries are in Chinese."],
  daily: ["Titles and summaries are in Chinese."],
  resets: [
    "● Usage reset   ◆ Reset credit   + Several events on a day",
    "Status: confirmed / likely / announced / unknown.",
    "The calendar uses the confirmation date, else the announcement date.",
    "The history cache lasts 10 minutes, including manual reloads.",
    "When the server limits requests, cached history stays until its retry time.",
    "Without full history, only recent events show and the 90-day statistics are hidden.",
  ],
};

/** An explorer has its own keys, because its charts have options in place of a sorted list. */
const EXPLORER: HelpSection[] = [
  {
    title: "Charts",
    keys: [
      ["m  M", "Next / previous chart"],
      ["u", "Benchmarks / Usage"],
      ["↑ ↓  j k", "Previous / next model or series"],
      ["← →  h l", "Previous / next effort of the model, or day in Usage"],
      ["g G  Home End", "First / last model or day"],
      ["PgUp PgDn", "Move 10 models or days"],
      ["Enter", "Details, notes and methodology"],
      ["Esc", "Close a panel, then clear the selection and highlights"],
      ["e", "Save the chart as an SVG image in the working directory"],
    ],
  },
  {
    title: "Benchmarks",
    keys: [
      ["Space", "Pin the variant. Move on to compare another one with it"],
      ["f", "Highlight the model"],
      ["a", "Actions: show, hide or isolate a model or provider"],
      ["c", "Code only"],
      ["p", "Pareto line in scatter charts"],
      ["s", "Linear / log axis in scatter charts"],
      ["n", "Labels in scatter charts"],
      ["t", "Bars / scatter for tokens per task"],
      ["v", "Group the bars by model"],
      ["o", "Highest bar last / first"],
    ],
    notes: [
      "✚ or ▌ is the selected variant, ◆ the pinned one.",
      "A bar of one model is solid up to its lowest value and lighter up to its highest.",
      "In the model list, P marks a model on the Pareto line and * a highlighted one.",
    ],
  },
  {
    title: "Usage",
    keys: [
      ["t", "Turns / tokens / estimated spend"],
      ["w", "7, 14 or 30 days, or the full history of turns"],
      ["b", "Compare all three harnesses or a pair"],
      ["v", "All models / the largest"],
    ],
  },
  {
    title: "Model and harness list",
    keys: [
      ["/", "Open the list. Type to find a model, Enter moves to the results"],
      ["↑ ↓ ← →", "Move"],
      ["Space Enter", "Turn the item on or off"],
    ],
  },
  {
    title: "Data",
    keys: [
      ["1-6 [ ] Tab", "Select board"],
      OPEN_DIRECTORY,
      ["r", "Reload this board"],
      ["y", "Copy the name of the variant"],
      ["Y", "Copy the slopalytics.com link of this view"],
      ["Mouse", "Every tab, option, point, label, bar, day and list item"],
      ["q  Ctrl-C", "Quit"],
    ],
  },
];
const sources = (): HelpSection => ({
  title: "Sources",
  keys: BOARDS.map((item, i): [string, string] => [`${i + 1} ${item.short}`, item.source]),
});

/** `state` says which keys the data of the board lets work. */
export function helpSections(board: Board, state: BoardState): HelpSection[] {
  if (board.layout === "explorer")
    return [
      { title: board.label, notes: noteLines(board) },
      ...EXPLORER,
      DIRECTORY_HELP,
      sources(),
    ];
  const ranking = board.layout === "ranking";
  const charts = ranking ? chartKeys(board, state) : [];
  const traits = ranking && facetsOf(state).length > 0;
  const notes = [
    ...noteLines(board),
    ...(ranking ? viewNotes(board, state) : []),
    ...(traits ? ["Trait filters rank the filtered rows anew. / keeps the ranks."] : []),
  ];
  return [
    { title: board.label, keys: boardKeys(board, state), notes },
    {
      title: "Navigation",
      keys: [
        ["1-6", "Select board"],
        ["[ ]  Tab", "Previous / next board"],
        OPEN_DIRECTORY,
        ["↑ ↓  j k", "Select an item or scroll a panel"],
        ["PgUp PgDn", "Move 10 items"],
        ["g G  Home End", "First / last item"],
        ["Enter", "Full details"],
        ["← → in details", "Previous / next item"],
        ["Esc", `Close a panel, then clear the ${traits ? "filters" : "filter"}`],
        ["q  Ctrl-C", "Quit"],
      ],
    },
    {
      title: "Search and data",
      keys: [
        ["/", "Filter this board. Enter keeps the filter, Esc clears it"],
        ["Ctrl-U", "Clear the filter"],
        ["r", "Reload this board"],
        ["y", board.copyUrl ? "Copy the post URL" : "Copy the name"],
        ["Y", "Copy the source URL"],
        ...(ranking
          ? ([["w", "Open the web page of the row in the browser"]] as [string, string][])
          : []),
        ["Mouse", "Tabs, headers, items, dates, wheel and scrollbar"],
      ],
      notes: [
        "A filter matches every word across names, providers and details.",
        "Missing values show as a dash and stay last. All times are UTC.",
      ],
    },
    ...(charts.length ? [{ title: "Charts", keys: charts }] : []),
    ...(ranking ? [COMPARISON] : []),
    DIRECTORY_HELP,
    sources(),
  ];
}
