// biome-ignore-all lint/suspicious/noArrayIndexKey: Lines and parts are stateless grid positions.
import { Box, Text } from "ink";
import { BOARDS, type Board, formatValue, matchingRows, nextView, type Row } from "../model.ts";
import { calendarView } from "./calendar.ts";
import { detailLines, helpLines } from "./details.ts";
import { feedHeight, feedList } from "./feed.ts";
import {
  BODY_TOP,
  bodyHeightFor,
  ellipsis,
  filterTail,
  fitItems,
  sidePaneWidth,
  tabBar,
  wholeItems,
  widthOf,
  wrap,
} from "./layout.ts";
import {
  barChart,
  chartSeries,
  paretoView,
  rankingTable,
  scoreChart,
  seriesSummary,
} from "./ranking.ts";
import {
  axisFor,
  type BoardState,
  type BoardStates,
  rowsFor,
  type SeriesList,
  selectedIndex,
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

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export type Panel = "help" | "details";

export interface ScreenProps {
  width: number;
  height: number;
  active: number;
  states: BoardStates;
  theme?: Theme;
  editing?: boolean;
  panel?: Panel;
  panelOffset?: number;
  message?: string;
  demo?: boolean;
  frame?: number;
  now?: number;
}
/** A full frame with the geometry that the input handlers need. */
export interface ScreenView extends Block {
  /** Largest scroll offset of the panel or side pane. */
  panelMax: number;
  /** Models of the open line chart. */
  chart?: SeriesList;
  /** Item under the selection. */
  row?: Row;
}

const rule = (width: number): Line => [{ text: "─".repeat(Math.max(0, width)), color: "rule" }];

function tabLine(props: ScreenProps): Block {
  const { width, active, states, frame = 0 } = props;
  const items = tabBar(width, active, BOARDS);
  const line: Line = [];
  const hits: Hit[] = [];
  let x = 0;
  let loading = 0;
  let failed = 0;
  for (const item of items) {
    const board = BOARDS[item.index];
    if (!board) continue;
    if (item.x > x) line.push({ text: "│", color: "rule" });
    const state = states[board.id];
    if (state.loading) loading++;
    else if (state.error) failed++;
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

/** The list or chart of a board, without details. */
function mainView(
  board: Board,
  state: BoardState,
  chart: SeriesList | undefined,
  width: number,
  height: number,
  divider: boolean,
  now: number,
): Block {
  if (state.view === "table")
    return board.layout === "feed"
      ? feedList(board, state, width, height, divider)
      : rankingTable(board, state, width, height, divider);
  if (state.view === "pareto") return paretoView(state, width, height, divider);
  if (state.view === "chart" && !chart) return barChart(board, state, width, height, divider);
  const inner = width - (divider ? 1 : 0);
  const rows = rowsFor(state);
  const block = chart
    ? scoreChart(board, state, chart, inner, height)
    : calendarView({
        rows,
        all: state.rows,
        selected: selectedIndex(state, rows),
        width: inner,
        height,
        now,
        partial: Boolean(state.partial),
      });
  if (!divider) return block;
  return {
    hits: block.hits,
    lines: Array.from({ length: height }, (_, y) => [
      ...pad(block.lines[y] ?? [], inner),
      { text: "│", color: "rule" },
    ]),
  };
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
  if (state.view === "pareto" && matchingRows(state.rows, state.filter).length)
    return [
      ...lines,
      ...wrap("No matching row has both cost and intelligence", width - 4).map((line) =>
        text(line, { color: "text" }),
      ),
    ];
  if (state.rows.length)
    return [
      ...lines,
      text(`No rows match “${ellipsis(state.filter, width - 22)}”`, { color: "text" }),
    ];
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

/** Key, action, and priority when the line is too narrow for all hints. */
type Hint = [key: string, action: string, priority: number];
function hintsFor(
  board: Board,
  state: BoardState,
  props: ScreenProps,
  count: number,
  scrolls: boolean,
): Hint[] {
  const { width, panel } = props;
  const close: Hint[] = [
    ["Esc", "close", 0],
    ["?", panel === "help" ? "close" : "help", panel === "help" ? 9 : 3],
    ["q", "quit", 1],
  ];
  const scroll: Hint[] = scrolls ? [["↑↓", "scroll", 0]] : [];
  if (panel === "help") return [...scroll, ...close];
  if (panel) return [...scroll, ["←→", board.item, 2], ...close, ["y", "copy", 4], ["Y", "URL", 5]];
  const end: Hint[] = [
    ["?", "help", 2],
    ["q", "quit", 1],
  ];
  if (!state.rows.length)
    return [
      ...(state.loading ? [] : [["r", state.error ? "retry" : "reload", 0] as Hint]),
      ["[ ]", "board", 3],
      ...end,
    ];
  const small = width < 54;
  const lines = state.view === "chart" && board.chart?.kind === "lines";
  const pareto = state.view === "pareto";
  const next = nextView(board, state.view);
  const preferView = small && board.views.includes("pareto");
  const switchView: Hint[] = next === state.view ? [] : [["m", next, preferView ? 1 : 3]];
  if (!count)
    return [
      ["/", "edit", 0],
      ...(state.filter ? [["Esc", "clear", 0] as Hint] : []),
      ...(pareto ? switchView : []),
      ...end,
    ];
  const horizontal = pareto
    ? "cost"
    : lines
      ? "x axis"
      : board.layout === "calendar"
        ? "month"
        : board.groupField
          ? "section"
          : board.columns.length > 1
            ? "metric"
            : "";
  return [
    ["↑↓", lines ? "model" : board.item, 5],
    ...(horizontal ? [["←→", horizontal, 4] as Hint] : []),
    ["/", small ? "find" : "filter", 0],
    ["Enter", small ? "info" : board.reading ? "read" : "details", preferView ? 2 : 0],
    ...(state.filter ? [["Esc", "clear", 3] as Hint] : []),
    ...switchView,
    ...end,
    ...(board.layout === "calendar" || lines || pareto ? [] : [["o", "reverse", 7] as Hint]),
    ...(board.variants && !lines && !pareto
      ? [["v", state.bestOnly ? "all modes" : "best modes", 6] as Hint]
      : []),
    ["r", "reload", 8],
    ["y", board.copyUrl ? "copy URL" : "copy", 9],
  ];
}
function keyLine(hints: Hint[], width: number): Line {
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
function editLine(filter: string, width: number): Line {
  const hint = width >= 56 ? "  Enter keep · Esc clear" : "  Esc clear";
  return [
    { text: " / ", color: "strong", bold: true },
    { text: filterTail(filter, width - 5 - widthOf(hint)), color: "text" },
    { text: "▏", color: "strong" },
    { text: hint, color: "muted" },
  ];
}

/** The one message that matters most: feedback, then an error, then a warning. */
function noticeFor(state: BoardState, message: string | undefined): Part | undefined {
  if (message) return { text: message, color: "strong" };
  if (state.error && state.rows.length)
    return { text: `Reload failed: ${state.error}`, color: "error" };
  if (state.warning) return { text: state.warning, color: "warn" };
}

/** The chart highlights another model when it cannot draw the selected one. */
function missingNotice(board: Board, state: BoardState, chart?: SeriesList): Part | undefined {
  const axis = board.columns.find((column) => column.key === axisFor(board, state));
  if (chart?.missing && chart.series.length && axis)
    return {
      text: `${chart.missing.model ?? chart.missing.name} has no ${axis.label.toLowerCase()} data`,
      color: "warn",
    };
}

export function screenView(props: ScreenProps): ScreenView {
  const { width, height, active, states, editing, panel, message, demo } = props;
  const board = BOARDS[active] ?? BOARDS[0];
  if (!board || width < 36 || height < 8)
    return {
      lines: [[{ text: "Terminal too small (36x8 minimum)", color: "text" }]],
      hits: [],
      panelMax: 0,
    };
  const state = states[board.id];
  const now = props.now ?? Date.now();
  const rows = rowsFor(state);
  const lines = state.view === "chart" && board.chart?.kind === "lines";
  // A small line chart has no labels, so the status line names its model.
  const reporting = Boolean(
    noticeFor(state, message) || state.filter || editing || demo || (lines && rows.length),
  );
  const bodyHeight = bodyHeightFor(height, reporting);
  const statusShown = height - BODY_TOP - bodyHeight === 2;

  const paneWidth = rows.length ? sidePaneWidth(board, width, height) : 0;
  const mainWidth = width - paneWidth;
  const list = paneWidth ? bodyHeight : listHeight(board, state, width, bodyHeight);
  const chart =
    lines && rows.length
      ? chartSeries(board, state, mainWidth - (paneWidth ? 1 : 0), list)
      : undefined;
  const index = selectedIndex(state, rows);
  const notice =
    noticeFor(state, message) ?? (state.filter ? undefined : missingNotice(board, state, chart));
  const row = chart?.series[chart.selected]?.row ?? rows[index];

  const tabs = tabLine(props);
  const hits = [...tabs.hits];
  let body: Line[];
  let panelMax = 0;
  let offset = 0;
  const scrolled = (content: Line[], paneCells: number, focused: boolean): Block => {
    panelMax = Math.max(0, content.length - bodyHeight);
    if (focused) offset = Math.min(props.panelOffset ?? 0, panelMax);
    return textBlock(content, paneCells, bodyHeight, focused ? offset : 0);
  };
  if (panel === "help") {
    const block = scrolled(helpLines(board, textWidth(width)), width, true);
    body = block.lines;
    hits.push(...shift(block.hits, 0, BODY_TOP));
  } else if (!row) body = emptyBody(board, state, props, bodyHeight);
  else if (panel && !paneWidth) {
    const block = scrolled(detailLines(board, state, row, textWidth(width)), width, true);
    body = block.lines;
    hits.push(...shift(block.hits, 0, BODY_TOP));
  } else {
    const main = mainView(board, state, chart, mainWidth, list, paneWidth > 0, now);
    hits.push(...shift(main.hits, 0, BODY_TOP));
    body = main.lines;
    if (paneWidth) {
      const block = scrolled(
        detailLines(board, state, row, textWidth(paneWidth)),
        paneWidth,
        panel === "details",
      );
      hits.push(...shift(block.hits, mainWidth, BODY_TOP));
      // The divider brightens while the arrow keys scroll the pane.
      body = block.lines.map((line, y): Line => {
        const left = pad(main.lines[y] ?? [], mainWidth);
        if (panel) left.splice(-1, 1, { text: "┃", color: "strong" });
        return [...left, ...line];
      });
    } else if (list < bodyHeight)
      body = [
        ...Array.from({ length: list }, (_, y) => main.lines[y] ?? []),
        [{ text: " " }, ...rule(width - 2)],
        ...preview(detailLines(board, state, row, width - 4), bodyHeight - list - 1),
      ];
  }

  const position =
    panel && panelMax
      ? `${offset + 1}–${offset + bodyHeight}/${panelMax + bodyHeight}`
      : chart?.series.length
        ? `${chart.selected + 1}/${chart.series.length}`
        : `${rows.length ? index + 1 : 0}/${rows.length}`;
  const source: Part = demo
    ? { text: "demo data ", color: "warn" }
    : {
        text: state.cached
          ? "cached "
          : state.updated
            ? `updated ${formatValue(state.updated, "date").slice(11)} UTC `
            : "",
        color: "muted",
      };
  const summary = chart ? seriesSummary(board, state, chart) : [];
  const full = [position, summary.join("  ")].filter(Boolean).join(" · ");
  // The model of a small chart matters more than the update time.
  if (chart && !demo && widthOf(full) > width - 2 - widthOf(source.text)) source.text = "";
  const room = width - 2 - widthOf(source.text);
  const filter = !editing && state.filter ? `filter: ${state.filter}` : "";
  const facts =
    widthOf(full) > room
      ? wholeItems(summary, room, "  ")
      : wholeItems([full, chart?.scope ?? ""], room);
  const status: Line = notice
    ? [{ ...notice, text: ` ${ellipsis(notice.text, room)}` }]
    : filter
      ? [
          { text: ` ${position} · `, color: "muted" },
          { text: ellipsis(filter, room - widthOf(position) - 3), color: "strong" },
        ]
      : [{ text: ` ${facts}`, color: "muted" }];
  const keys = editing
    ? editLine(state.filter, width)
    : keyLine(hintsFor(board, state, props, rows.length, panelMax > 0), width);
  const place: Line = [{ text: `${position} `, color: "muted" }];
  const footer = statusShown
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
    row,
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
