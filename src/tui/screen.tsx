// biome-ignore-all lint/suspicious/noArrayIndexKey: Lines and parts are stateless grid positions.
import { Box, Text } from "ink";
import { BOARDS, type Board, type BoardId, formatValue, type Row } from "../model.ts";
import { type BoardView, boardView, CHARTS, type Charts, optionLine } from "./boardview.ts";
import { calendarView } from "./calendar.ts";
import { comparedRows, compareView } from "./compare.ts";
import { detailLines, helpLines } from "./details.ts";
import { cursorEntry, type Directory, directoryMatches, directoryView } from "./directoryview.ts";
import { explorerFrame } from "./explorerview.ts";
import { traitSummary } from "./facets.ts";
import { feedHeight, feedList } from "./feed.ts";
import {
  compareHints,
  directoryHints,
  editLine,
  explorerHints,
  hintsFor,
  keyLine,
  listHints,
} from "./hints.ts";
import {
  BODY_TOP,
  bodyHeightFor,
  ellipsis,
  sidePaneWidth,
  tabBar,
  widthOf,
  wrap,
  wrapUrl,
} from "./layout.ts";
import { type ListPanel, listView } from "./listpanel.ts";
import {
  type BoardState,
  type BoardStates,
  canToggleDeprecated,
  currentBoard,
  DIRECTORY_TAB,
  hasTraits,
  hiddenCount,
  openRows,
  rowsFor,
  selectedIndex,
  stateOf,
} from "./state.ts";
import {
  type Block,
  type Hit,
  type Line,
  lineWidth,
  type Part,
  pad,
  scrollbar,
  scrollHits,
  shift,
  spread,
} from "./text.ts";
import { resolveInk, type Theme } from "./theme.ts";
import { viewOf } from "./views.ts";

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export type Panel = "help" | "details" | "compare";

export interface ScreenProps {
  width: number;
  height: number;
  active: number;
  /** The directory board that the AA tab shows. */
  choice?: BoardId;
  states: BoardStates;
  /** The board directory, when it is open in place of the body. */
  directory?: Directory;
  /** An address that did not open in the browser. */
  failedUrl?: string;
  theme?: Theme;
  editing?: boolean;
  panel?: Panel;
  panelOffset?: number;
  message?: string;
  demo?: boolean;
  frame?: number;
  now?: number;
  /** The list of filters, metrics or categories of the board, when it is open. */
  list?: ListPanel;
  /** The first of the other models that the comparison shows. */
  compareFrom?: number;
  /** Renderers of the chart views. */
  charts?: Charts;
}
/** A full frame with the geometry that the input handlers need. */
export interface ScreenView extends Block {
  /** Largest scroll offset of the panel or side pane. */
  panelMax: number;
  /** Lines of the chart on screen, for an export. */
  chart?: Line[];
  /** Largest `compareFrom` of the open comparison. */
  compareMax?: number;
  /** Item under the selection. */
  row?: Row;
  /** Entry lines of the open directory, which the page keys move by. */
  page?: number;
}

const rule = (width: number): Line => [{ text: "─".repeat(Math.max(0, width)), color: "rule" }];

function tabLine(props: ScreenProps): Block {
  const { width, active, states, choice, frame = 0 } = props;
  // The open tab names the board that it shows, when that is not its own.
  const open = currentBoard(active, choice);
  const title = open && open !== BOARDS[active] ? { index: active, text: open.label } : undefined;
  const items = tabBar(width, active, BOARDS, title);
  const line: Line = [];
  const hits: Hit[] = [];
  let x = 0;
  let loading = 0;
  let failed = 0;
  for (const item of items) {
    const tab = BOARDS[item.index];
    const board = currentBoard(item.index, choice);
    if (!tab || !board) continue;
    if (item.x > x) line.push({ text: "│", color: "rule" });
    // The health counts the sources of the tabs. The mark is for the board that a tab shows.
    const own = states[tab.id];
    if (own.loading) loading++;
    else if (own.error) failed++;
    const state = stateOf(states, board);
    // The leading space of a tab shows the state of its source.
    const mark = state.loading ? (SPINNER[frame] ?? " ") : state.error ? "!" : " ";
    const chosen = item.index === active;
    line.push({
      text: mark + item.text.slice(1),
      color: chosen ? "onTab" : state.error ? "error" : "muted",
      bg: chosen ? "tab" : undefined,
      bold: chosen,
    });
    x = item.x + widthOf(item.text);
    hits.push({
      x: item.x,
      y: 0,
      width: widthOf(item.text),
      action: { type: "tab", index: item.index },
    });
  }
  const health: Part = failed
    ? { text: `${failed} failed `, color: "error" }
    : {
        text: loading ? `Loading ${BOARDS.length - loading}/${BOARDS.length} ` : "",
        color: "muted",
      };
  const fits = lineWidth(line) + widthOf(health.text) < width;
  return { lines: [spread(line, fits ? [health] : [], width)], hits };
}

/** `lines` with the divider of the side pane in the last column. */
const divided = (lines: Line[], width: number, height: number): Line[] =>
  Array.from({ length: height }, (_, y) => [
    ...pad(lines[y] ?? [], width - 1),
    { text: "│", color: "rule" },
  ]);

/** The list or chart of a board, without details. */
function mainView(
  board: Board,
  state: BoardState,
  width: number,
  height: number,
  divider: boolean,
  { now = Date.now(), charts = CHARTS }: ScreenProps,
): BoardView {
  if (board.layout === "ranking") return boardView(board, state, width, height, divider, charts);
  if (board.layout === "feed") return feedList(board, state, width, height, divider);
  const inner = width - (divider ? 1 : 0);
  const rows = rowsFor(state);
  const block = calendarView({
    rows,
    all: state.rows,
    selected: selectedIndex(state, rows),
    width: inner,
    height,
    now,
    partial: Boolean(state.partial),
  });
  return divider ? { hits: block.hits, lines: divided(block.lines, width, height) } : block;
}

/** Lines of the list when its details show below it, or `height` when they do not. */
function listHeight(board: Board, state: BoardState, width: number, height: number): number {
  let list = height;
  if (board.reading) list = Math.min(feedHeight(board, state), Math.ceil(height / 2));
  // One month with its legend beside the events, or above them on a tall narrow screen.
  else if (board.layout === "calendar") list = width >= 79 ? 10 : 19;
  return height - list >= 7 ? list : height;
}

/** Scrollable text with its scrollbar in the last column. */
function textBlock(lines: Line[], width: number, height: number, offset: number): Block {
  const bar = scrollbar(lines.length, height, height, offset);
  return {
    lines: Array.from(
      { length: height },
      (_, y): Line => [
        ...pad([{ text: " " }, ...(lines[offset + y] ?? [])], width - 1),
        bar[y] ?? { text: " " },
      ],
    ),
    hits: bar.length ? scrollHits("panel", width - 1, 0, height) : [],
  };
}
/** The start of the details, with a mark when Enter shows more. */
function preview(lines: Line[], height: number): Line[] {
  const cut = lines.length > height;
  const shown: Line[] = lines.slice(0, cut ? height - 1 : height);
  if (cut) shown.push([{ text: "…", color: "muted" }]);
  return shown.map((line) => [{ text: "  " }, ...line]);
}
/** Text cells of a panel: a margin at the left, then a gap and the scrollbar. */
const textWidth = (width: number) => width - 3;

function emptyBody(board: Board, state: BoardState, props: ScreenProps, height: number): Line[] {
  const { width, frame = 0 } = props;
  const text = (value: string, style: Omit<Part, "text">): Line => [
    { text: "  " },
    { ...style, text: value },
  ];
  const lines: Line[] = height >= 8 ? [[]] : [];
  if (state.rows.length) {
    const hidden = hiddenCount(state);
    const more = `x shows ${hidden} deprecated ${hidden === 1 ? "row" : "rows"} that match`;
    const because = hasTraits(state)
      ? ["No rows match the filters", "f changes them, Esc clears them"]
      : !openRows(state).length
        ? ["No rows in this category", "t or S picks another one"]
        : [`No rows match “${ellipsis(state.filter, width - 22)}”`];
    return [
      ...lines,
      ...because.map((line, i) => text(line, { color: i ? "muted" : "text" })),
      ...(hidden ? [text(more, { color: "muted" })] : []),
    ];
  }
  lines.push(
    state.error
      ? text("✕ Cannot load this board", { color: "error", bold: true })
      : state.loading
        ? text(`${SPINNER[frame] ?? ""} Fetching ${board.source}`, { color: "strong", bold: true })
        : text("No data available", { color: "strong", bold: true }),
  );
  return [
    ...lines,
    ...wrap(state.error || board.description, width - 4).map((line) =>
      text(line, { color: "muted" }),
    ),
  ];
}

/** A ranking board without rows still shows its category. */
function emptyView(
  board: Board,
  state: BoardState,
  props: ScreenProps,
  width: number,
  height: number,
): Block {
  const options =
    board.layout === "ranking" ? optionLine(board, state, width - 1) : { lines: [], hits: [] };
  const rest = emptyBody(board, state, { ...props, width }, height - options.lines.length);
  return { lines: [...options.lines, ...rest], hits: options.hits };
}

/** What the list leaves out, or shows, because of deprecated rows. */
function deprecationNote(state: BoardState): string {
  if (!openRows(state).some((row) => row.deprecated)) return "";
  if (!canToggleDeprecated(state)) return "all deprecated, shown";
  if (state.showDeprecated) return "deprecated shown";
  const hidden = hiddenCount(state);
  return hidden ? `${hidden} deprecated hidden` : "";
}

/** The one message that matters most: feedback, then an error, then a warning. */
function noticeFor(state: BoardState, message: string | undefined): Part | undefined {
  if (message) return { text: message, color: "strong" };
  if (state.error && state.rows.length)
    return { text: `Reload failed: ${state.error}`, color: "error" };
  const { explorer } = state;
  if (explorer?.section === "usage" && explorer.usageData) {
    if (explorer.usageError)
      return { text: `Reload failed: ${explorer.usageError}`, color: "error" };
    const { warning } = explorer.usageData;
    if (warning) return { text: warning, color: "warn" };
  }
  if (state.view === "history" && state.history && state.historyError)
    return { text: `Reload failed: ${state.historyError}`, color: "error" };
  if (state.warning) return { text: state.warning, color: "warn" };
}

export function screenView(props: ScreenProps): ScreenView {
  const { width, height, active, states, choice, directory, editing, panel, demo } = props;
  const { message, failedUrl } = props;
  const board = currentBoard(active, choice);
  if (!board || width < 36 || height < 8)
    return {
      lines: [[{ text: "Terminal too small (36x8 minimum)", color: "text" }]],
      hits: [],
      panelMax: 0,
    };
  const state = stateOf(states, board);
  const { explorer } = state;
  const rows = rowsFor(state);
  // A link that did not open stays whole: on both footer lines when one is too short.
  const failure = failedUrl ? `Cannot open ${failedUrl}` : undefined;
  const wrapped =
    failure && widthOf(failure) > width - 2 ? wrapUrl(`✕ ${failedUrl}`, width - 2) : undefined;
  const note = explorer || panel || directory ? "" : deprecationNote(state);
  const ranking = board.layout === "ranking";
  const listOpen = ranking && !directory && !panel ? props.list : undefined;
  const comparing = ranking && !directory && panel === "compare";
  const chartView =
    ranking && ["scatter", "stack", "range", "history"].includes(viewOf(board, state));
  const reporting = Boolean(
    noticeFor(state, message) ||
      failure ||
      state.filter ||
      (ranking && hasTraits(state)) ||
      chartView ||
      editing ||
      demo ||
      explorer ||
      directory ||
      (note && !state.showDeprecated),
  );
  const bodyHeight = bodyHeightFor(height, reporting);
  const statusShown = height - BODY_TOP - bodyHeight === 2;

  const paneWidth =
    !explorer && !directory && !comparing && (listOpen || rows.length)
      ? sidePaneWidth(board, width, height)
      : 0;
  const mainWidth = width - paneWidth;
  const list = paneWidth ? bodyHeight : listHeight(board, state, width, bodyHeight);
  const index = selectedIndex(state, rows);
  // The directory covers the board, so only feedback can take the place of its description.
  const notice: Part | undefined = failure
    ? { text: failure, color: "error" }
    : directory
      ? message
        ? { text: message, color: "strong" }
        : undefined
      : noticeFor(state, message);
  const row = explorer ? undefined : rows[index];

  const tabs = tabLine(props);
  const hits = [...tabs.hits];
  let body: Line[];
  let chart: Line[] | undefined;
  let chartStatus = "";
  let compareMax: number | undefined;
  let compareNote = "";
  let panelMax = 0;
  let offset = 0;
  let page = bodyHeight;
  const scrolled = (
    content: Line[],
    paneCells: number,
    focused: boolean,
    size = bodyHeight,
  ): Block => {
    page = size;
    panelMax = Math.max(0, content.length - size);
    if (focused) offset = Math.min(props.panelOffset ?? 0, panelMax);
    return textBlock(content, paneCells, size, focused ? offset : 0);
  };
  if (directory) {
    const current = currentBoard(DIRECTORY_TAB, choice)?.id;
    const view = directoryView(directory, width, bodyHeight, {
      current,
      failed: (id) => Boolean(states[id as BoardId]?.error),
    });
    body = view.lines;
    hits.push(...shift(view.hits, 0, BODY_TOP));
  } else if (panel === "help") {
    const lines = helpLines(board, textWidth(width), state);
    const block = scrolled(lines, width, true);
    body = block.lines;
    hits.push(...shift(block.hits, 0, BODY_TOP));
  } else if (explorer) {
    const view = explorerFrame(explorer, {
      width,
      height: bodyHeight,
      spinner: SPINNER[props.frame ?? 0] ?? "",
      details: panel && ((content, cells, size) => scrolled(content, cells, true, size)),
    });
    body = view.lines;
    chart = view.chart;
    chartStatus = view.status;
    hits.push(...shift(view.hits, 0, BODY_TOP));
  } else if (comparing) {
    const compared = comparedRows(state);
    if (typeof compared === "string")
      body = [[], ...wrap(compared, width - 4).map((text): Line => [{ text: `  ${text}` }])];
    else {
      const view = compareView(
        board,
        compared.rows,
        textWidth(width),
        props.compareFrom ?? 0,
        bodyHeight,
      );
      const head = view.head.map((line): Line => [{ text: " " }, ...line]);
      const block = scrolled(view.body, width, true, bodyHeight - head.length);
      body = [...head, ...block.lines];
      hits.push(...shift(view.hits, 1, BODY_TOP));
      hits.push(...shift(block.hits, 0, BODY_TOP + head.length));
      compareMax = view.maxFrom;
      const { missing } = compared;
      if (missing) compareNote = `${missing} marked not in this category`;
    }
  } else if (listOpen && !paneWidth) {
    const block = listView(board, state, listOpen, width, bodyHeight);
    body = block.lines;
    hits.push(...shift(block.hits, 0, BODY_TOP));
  } else if (!row && !listOpen) {
    const empty = emptyView(board, state, props, width, bodyHeight);
    body = empty.lines;
    hits.push(...shift(empty.hits, 0, BODY_TOP));
  } else if (panel && !paneWidth && row) {
    const block = scrolled(detailLines(board, state, row, textWidth(width)), width, true);
    body = block.lines;
    hits.push(...shift(block.hits, 0, BODY_TOP));
  } else {
    let main: BoardView;
    if (row) main = mainView(board, state, mainWidth, list, paneWidth > 0, props);
    else {
      const empty = emptyView(board, state, props, mainWidth - 1, list);
      main = { hits: empty.hits, lines: divided(empty.lines, mainWidth, list) };
    }
    hits.push(...shift(main.hits, 0, BODY_TOP));
    body = main.lines;
    ({ chart, status: chartStatus = "" } = main);
    if (paneWidth) {
      const block = listOpen
        ? listView(board, state, listOpen, paneWidth, bodyHeight)
        : row
          ? scrolled(
              detailLines(board, state, row, textWidth(paneWidth)),
              paneWidth,
              panel === "details",
            )
          : { lines: [], hits: [] };
      hits.push(...shift(block.hits, mainWidth, BODY_TOP));
      // The divider brightens while the arrow keys act on the pane.
      body = Array.from({ length: bodyHeight }, (_, y): Line => {
        const left = pad(main.lines[y] ?? [], mainWidth);
        if (panel || listOpen) left.splice(-1, 1, { text: "┃", color: "strong" });
        return [...left, ...(block.lines[y] ?? [])];
      });
    } else if (list < bodyHeight && row)
      body = [
        ...Array.from({ length: list }, (_, y) => main.lines[y] ?? []),
        [{ text: " " }, ...rule(width - 2)],
        ...preview(detailLines(board, state, row, width - 4), bodyHeight - list - 1),
      ];
  }

  const entry = directory && cursorEntry(directory);
  const matches = directory ? directoryMatches(directory.query) : [];
  // Under filters, the position also says how many rows there are without any.
  const total =
    ranking && hasTraits(state)
      ? ` of ${rowsFor({ ...state, traits: undefined, filter: "" }).length}`
      : "";
  const position = directory
    ? `${entry ? matches.indexOf(entry) + 1 : 0}/${matches.length}`
    : panel && panelMax
      ? `${offset + 1}–${offset + page}/${panelMax + page}`
      : explorer || comparing
        ? ""
        : `${rows.length ? index + 1 : 0}/${rows.length}${total}`;
  const source: Part = demo
    ? { text: "demo data ", color: "warn" }
    : {
        text: directory
          ? `${position} `
          : state.cached
            ? "cached "
            : state.updated
              ? `updated ${formatValue(state.updated, "date").slice(11)} UTC `
              : "",
        color: "muted",
      };
  const facts = directory
    ? entry
      ? `${entry.web ? "↗ Opens the browser: " : ""}${entry.description}`
      : ""
    : [position, note, chartStatus, compareNote].filter(Boolean).join(" · ");
  // What narrows the list: traits, then the text filter.
  const filter = [
    ranking ? traitSummary(state) : "",
    !editing && state.filter ? `filter: ${state.filter}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const before = position ? `${position} · ` : "";
  // The count of hidden rows follows a lasting message, a filter or the position.
  const lead = notice?.text ?? (filter ? `${before}${filter}` : position);
  // The point of a chart, that count and feedback matter more than the update time.
  const counted = note ? `${lead} · ${note}` : explorer || chartStatus ? facts : "";
  const long = notice && (message || failure) ? notice.text : counted;
  // A failed address needs the whole line, also in place of the demo mark.
  if ((!demo || failure) && widthOf(long) > width - 2 - widthOf(source.text)) source.text = "";
  const room = width - 2 - widthOf(source.text);
  // The hidden count, then the point of a chart, show beside a filter or a lasting message
  // when they fit.
  const beside = (used: number): Line =>
    [note, chartStatus, compareNote].flatMap((text) => {
      if (!text || used + widthOf(text) + 3 > room) return [];
      used += widthOf(text) + 3;
      return [{ text: ` · ${text}`, color: "muted" as const }];
    });
  const filtered = ellipsis(filter, room - widthOf(before));
  const status: Line = notice
    ? [
        { ...notice, text: ` ${ellipsis(notice.text, room)}` },
        ...(message || failure ? [] : beside(widthOf(notice.text))),
      ]
    : filter && !directory
      ? [
          { text: ` ${before}`, color: "muted" },
          { text: filtered, color: "strong" },
          ...beside(widthOf(before) + widthOf(filtered)),
        ]
      : [{ text: ` ${ellipsis(facts, room)}`, color: "muted" }];
  const hintList = () => {
    if (directory) return directoryHints(directory, width);
    if (explorer && panel !== "help") return explorerHints(explorer, props, panelMax > 0);
    if (listOpen) return listHints(listOpen);
    if (comparing)
      return compareHints(state.marked?.length ?? 0, panelMax > 0, Boolean(compareMax));
    return hintsFor(board, state, props, rows.length, panelMax > 0);
  };
  const keys = editing ? editLine(state.filter, width) : keyLine(hintList(), width);
  const place: Line = position ? [{ text: `${position} `, color: "muted" }] : [];
  // The key hints stay under an address that takes one line.
  const footer = wrapped
    ? [...wrapped.map((text): Line => [{ text: ` ${text}`, color: "error" }]), keys].slice(0, 2)
    : statusShown
      ? [spread(status, [source], width), keys]
      : [lineWidth(keys) + lineWidth(place) < width ? spread(keys, place, width) : keys];
  return {
    lines: [
      ...tabs.lines,
      ...Array.from({ length: bodyHeight }, (_, y) => body[y] ?? []),
      ...footer,
    ],
    hits,
    panelMax,
    chart,
    compareMax,
    row,
    page: directory || listOpen ? bodyHeight - 1 : undefined,
  };
}

export function Frame({
  view,
  width,
  height,
  theme = "dark",
}: {
  view: Block;
  width: number;
  height: number;
  theme?: Theme;
}) {
  const color = (ink: Part["color"]) => ink && resolveInk(ink, theme);
  return (
    <Box width={width} height={height} flexDirection="column" overflow="hidden">
      {view.lines.map((line, y) => (
        <Text key={y}>
          {pad(line, width).map((part, i) => (
            <Text
              key={i}
              color={color(part.color)}
              backgroundColor={color(part.bg)}
              bold={part.bold}
              underline={part.underline}
            >
              {part.text}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  );
}
export function Screen(props: ScreenProps) {
  const { width, height, theme } = props;
  return <Frame view={screenView(props)} width={width} height={height} theme={theme} />;
}
