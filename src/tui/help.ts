import { BOARDS, type Board } from "../model.ts";

export interface HelpSection {
  title: string;
  /** Key and action pairs. */
  keys?: [string, string][];
  notes?: string[];
}

export function helpSections(board: Board): HelpSection[] {
  const bindings = board.columns.filter((c) => c.hotkey).map((c) => `${c.hotkey} ${c.label}`);
  return [
    {
      title: `${board.label} · Sort`,
      notes: [
        bindings.join("   "),
        "Repeat a key or press o to reverse. Click a metric header to sort.",
      ],
    },
    {
      title: "Navigation",
      keys: [
        ["1-7", "Select board"],
        ["[ ]  Tab", "Previous / next board"],
        ["j k  ↓ ↑", "Select a row or scroll a panel"],
        ["← →", "Previous / next row in full details"],
        ["PgUp PgDn", "Move 10 rows"],
        ["g G  Home End", "First / last row"],
        ["Esc", "Close help/details/search, otherwise quit"],
        ["q  Ctrl-C", "Quit"],
      ],
    },
    {
      title: "Search and display",
      keys: [
        ["/", "Edit this board's filter"],
        ["Enter  Esc", "Finish editing"],
        ["Ctrl-U", "Clear filter in search or on the board"],
        ["m", "Switch table and chart (Resets uses a calendar)"],
        ["z", "Compact columns"],
        ["Enter", "Full details, at every terminal size"],
        ["r", "Reload current board"],
        ["y", "Copy label (reset: post URL)"],
        ["Y", "Copy source URL"],
        ["Mouse", "Tabs, headers, rows, wheel and scrollbar drag"],
      ],
      notes: ["Search matches every word across names, providers and details."],
    },
    {
      title: "Metrics",
      notes: [
        "Missing values stay last. Cost, time and token counts sort lowest first.",
        "Sorting and refreshing keep the selected row.",
        "AA price: USD per million tokens, blend 7:2:1 cache/input/output.",
        "No-cache blend: 3:1 input/output. Cache: 1 - hit/input.",
        "Slopalytics: cost/time/output tokens per intelligence-index task.",
        "AA estimate (~) is identified in details.",
        "FrontierCode 2.0: main subset, best score effort.",
        "Tracker: release and leak evidence, sorted by last sighting.",
        "AIHOT: Chinese-only titles, summaries and daily sections.",
        "Resets: calendar uses confirmedAt, else createdAt, in UTC.",
        "● Usage reset   ◆ Reset credit   + Multiple events on a day",
        "Status: confirmed / likely_completed / announced / unknown.",
        "Resets history cache lasts 10 minutes, including manual reloads.",
        "On 429, retain cached history and respect the server retry time.",
        "Without full history, recent events are labeled; 90-day stats are hidden.",
        "All dates and times are UTC. A dash means unavailable data.",
      ],
    },
    {
      title: "Sources",
      keys: BOARDS.map((board, i): [string, string] => [`${i + 1} ${board.short}`, board.source]),
    },
  ];
}
