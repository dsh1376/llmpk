import { BOARDS, type Board } from "../model.ts";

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
/** Keys that only some boards have. */
function boardKeys(board: Board): [string, string][] {
  const keys: [string, string][] = [];
  if (board.columns.length > 1 || board.groupField || board.layout === "calendar")
    keys.push(["← →  h l", horizontal(board)]);
  if (board.layout !== "calendar")
    keys.push([
      "o",
      board.chart?.kind === "lines" ? "Reverse the table order" : "Reverse the order",
    ]);
  if (board.views.length > 1)
    keys.push([
      "m",
      board.views.includes("pareto") ? "Table → chart → Pareto frontier" : "Switch table and chart",
    ]);
  if (board.chart?.kind === "lines") keys.push(["← → in chart", "Change the X axis"]);
  if (board.views.includes("pareto"))
    keys.push(["← → in Pareto", "Previous / next option by cost"]);
  if (board.variants)
    keys.push([
      board.chart?.kind === "lines" ? "v in table" : "v",
      "Best mode of each model / all modes",
    ]);
  return keys;
}
const NOTES: Record<string, string[]> = {
  aa: [
    "Price: USD per million tokens, blend 7:2:1 cache/input/output.",
    "No-cache blend: 3:1 input/output. Cache: 1 - hit/input.",
  ],
  frontier: ["FrontierCode 2.0: main subset. The table shows the best mode of each model."],
  slop: [
    "Cost, time and output tokens are per intelligence-index task.",
    "Details mark an AA estimate with ~.",
    "The chart opens with the site's default models and the selected one. A filter replaces them.",
    "Pareto compares all matching modes by cost per task. Each step up in cost sets a new high score. Exact ties stay together.",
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

export function helpSections(board: Board): HelpSection[] {
  return [
    {
      title: board.label,
      keys: boardKeys(board),
      notes: [`${board.description}.`, ...(NOTES[board.id] ?? [])],
    },
    {
      title: "Navigation",
      keys: [
        ["1-7", "Select board"],
        ["[ ]  Tab", "Previous / next board"],
        ["↑ ↓  j k", "Select an item or scroll a panel"],
        ["PgUp PgDn", "Move 10 items"],
        ["g G  Home End", "First / last item"],
        ["Enter", "Full details"],
        ["← → in details", "Previous / next item"],
        ["Esc", "Close a panel, then clear the filter"],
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
        ["Mouse", "Tabs, headers, items, chart labels, dates, wheel and scrollbar"],
      ],
      notes: [
        "A filter matches every word across names, providers and details.",
        "Missing values show as a dash and stay last. All times are UTC.",
      ],
    },
    {
      title: "Sources",
      keys: BOARDS.map((item, i): [string, string] => [`${i + 1} ${item.short}`, item.source]),
    },
  ];
}
