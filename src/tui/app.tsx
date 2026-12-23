import { type Key, useApp, useInput, usePaste, useStdin, useStdout, useWindowSize } from "ink";
import { useCallback, useEffect, useRef, useState } from "react";
import { type LoadResult, loadBoard, loadHistory, loadUsage } from "../data/client.ts";
import { demoHistory, demoRows, demoSlices } from "../data/demo.ts";
import { boardById } from "../directory.ts";
import { BOARDS, type Board, type BoardId, type History, metricOf, type Row } from "../model.ts";
import { BENCHMARKS } from "../slop/benchmarks.ts";
import { siteLink } from "../slop/link.ts";
import { USAGE_CHARTS } from "../slop/usage.ts";
import { CHARTS, type Charts, chartTitle } from "./boardview.ts";
import { monthStep } from "./calendar.ts";
import {
  cursorEntry,
  type Directory,
  type Move,
  moveCursor,
  openDirectory,
  searchDirectory,
  seekCursor,
  wheelCursor,
} from "./directoryview.ts";
import {
  type Explorer,
  explorerKey,
  inspectDay,
  inspectedId,
  isTyping,
  moveFamily,
  refreshExplorer,
  selectionName,
  selectPoint,
  toggleFocus,
  toggleHighlight,
} from "./explorer.ts";
import { linesToSvg, saveImage } from "./export.ts";
import { clearFilters } from "./facets.ts";
import { clean, graphemes } from "./layout.ts";
import {
  type ListKind,
  type ListPanel,
  type ListResult,
  listItems,
  listKey,
  moveList,
  openList,
  pickEntry,
  searchList,
  seekList,
} from "./listpanel.ts";
import { openUrl } from "./open.ts";
import { setQuery } from "./picker.ts";
import { type KeyResult, rankingKey } from "./rankingkeys.ts";
import { Frame, type Panel, SPINNER, screenView } from "./screen.tsx";
import {
  type BoardState,
  type BoardStates,
  canToggleDeprecated,
  changeSort,
  currentBoard,
  DIRECTORY_TAB,
  groupStep,
  hasTraits,
  initialStates,
  type MouseEvent,
  mouseDecoder,
  rowsFor,
  selectedIndex,
  selectRow,
  stateOf,
  toggleDeprecated,
} from "./state.ts";
import type { Action } from "./text.ts";
import type { Theme } from "./theme.ts";
import { loadsHistory, stepDay, stepMetric, VIEW_NAMES, viewOf } from "./views.ts";

interface AppProps {
  initialData?: BoardStates;
  initialBoard?: number;
  /** Directory board that the AA tab opens with. */
  initialChoice?: BoardId;
  mouse?: boolean;
  demo?: boolean;
  theme?: Theme;
  /** Site address that an explorer board opens with. */
  link?: string;
  /** Source of the rows of a board. Demo mode reads fixtures. */
  load?: (id: BoardId, signal?: AbortSignal) => Promise<LoadResult>;
  /** Source of a history that is apart from the rows. */
  loadDays?: (board: Board, rows: Row[], signal?: AbortSignal) => Promise<History>;
  /** Opens an address in the system browser. */
  opener?: (url: string) => Promise<void>;
  /** Renderers of the chart views. */
  charts?: Charts;
  /** Where `e` saves images. */
  imageDirectory?: string;
}
/** How long a message stays. An address that did not open stays long enough to copy it. */
const MESSAGE_MS = 2200;
const ADDRESS_MS = 15_000;
/** Keys of marks and the web page that the panels of a ranking board take. */
const PANEL_KEYS: Record<Panel, string[]> = {
  details: [" ", "c", "C", "w"],
  compare: ["c", "C"],
  help: [],
};
const fixtureRows = async (id: BoardId): Promise<LoadResult> => ({
  rows: demoRows(id),
  slices: demoSlices(id),
  ...(boardById(id)?.history?.source === "page" ? { history: demoHistory(id) } : {}),
  cached: false,
});
const fixtureHistory = async (board: Board): Promise<History> => {
  const history = demoHistory(board.id);
  if (!history) throw new Error(`no history for ${board.id}`);
  return history;
};
/** The cursor move of a key, if it is one. */
function moveOf(key: Key): Move | undefined {
  if (key.upArrow) return "up";
  if (key.downArrow) return "down";
  if (key.leftArrow) return "left";
  if (key.rightArrow) return "right";
  if (key.pageUp) return "pageup";
  if (key.pageDown) return "pagedown";
  if (key.home) return "first";
  if (key.end) return "last";
}
export function App({
  initialData,
  initialBoard = 0,
  initialChoice,
  mouse = true,
  demo = false,
  theme = "dark",
  link,
  load = demo ? fixtureRows : loadBoard,
  loadDays = demo ? fixtureHistory : loadHistory,
  opener = openUrl,
  charts = CHARTS,
  imageDirectory,
}: AppProps) {
  const [states, setStates] = useState(initialData ?? initialStates);
  const [active, setActive] = useState(initialBoard);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [panelOffset, setPanelOffset] = useState(0);
  const [list, setList] = useState<ListPanel>();
  const [compareFrom, setCompareFrom] = useState(0);
  // As with the directory below, several keys can arrive before a render.
  const shownPanel = useRef<Panel>(undefined);
  const listing = useRef<ListPanel>(undefined);
  const showList = (next: ListPanel | undefined) => {
    listing.current = next;
    setList(next);
  };
  const [feedback, setFeedback] = useState<{ message?: string; failedUrl?: string }>({});
  const [frame, setFrame] = useState(0);
  const [choice, setChoice] = useState(initialChoice);
  const [directory, setDirectory] = useState<Directory>();
  // Several keys can arrive before a render, so input reads the directory from here.
  const browsing = useRef<Directory>(undefined);
  const browse = (next: Directory | undefined) => {
    browsing.current = next;
    setDirectory(next);
  };
  const usageRequest = useRef<AbortController | undefined>(undefined);
  const board = currentBoard(active, choice);
  const { columns: width, rows: height } = useWindowSize();
  const { exit } = useApp();
  const { stdin } = useStdin();
  const { stdout } = useStdout();
  const requests = useRef(new Map<BoardId, AbortController>());
  const historyRequests = useRef(new Map<BoardId, AbortController>());
  /** The states as the next render shows them. Keys read it before that render. */
  const latest = useRef<BoardStates>(states);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const patch = useCallback((id: BoardId, update: (state: BoardState) => BoardState) => {
    const board = boardById(id);
    if (!board) return;
    latest.current = { ...latest.current, [id]: update(stateOf(latest.current, board)) };
    setStates(latest.current);
  }, []);
  /** Load the history of a board that has it apart from its rows. */
  const reloadHistory = useCallback(
    async (id: BoardId) => {
      const board = boardById(id);
      if (!board || historyRequests.current.has(id)) return;
      const controller = new AbortController();
      historyRequests.current.set(id, controller);
      patch(id, (state) => ({ ...state, historyLoading: true, historyError: undefined }));
      const finish = (change: Partial<BoardState>) => {
        if (!controller.signal.aborted)
          patch(id, (state) => ({ ...state, ...change, historyLoading: false }));
      };
      try {
        const { rows } = stateOf(latest.current, board);
        finish({ history: await loadDays(board, rows, controller.signal) });
      } catch (error) {
        finish({ historyError: error instanceof Error ? error.message : String(error) });
      } finally {
        historyRequests.current.delete(id);
      }
    },
    [patch, loadDays],
  );
  const reload = useCallback(
    async (id: BoardId) => {
      // Demo data of the tabs comes with `initialData`. Only directory boards have a feed.
      if ((demo && !boardById(id)?.feed) || requests.current.has(id)) return;
      const controller = new AbortController();
      requests.current.set(id, controller);
      patch(id, (state) => ({
        ...state,
        loading: true,
        error: undefined,
        selectedId: state.selectedId ?? rowsFor(state)[0]?.id,
      }));
      try {
        const { catalog, ...result } = await load(id, controller.signal);
        if (!controller.signal.aborted)
          patch(id, (state) => ({
            ...state,
            ...result,
            // Both are absent when the source gives none, so set them anew.
            slices: result.slices,
            warning: result.warning,
            explorer: catalog ? refreshExplorer(state.explorer, catalog, link) : state.explorer,
            loading: false,
            error: undefined,
            updated: Date.now(),
          }));
        // A history that is on its own stays until the new one is there.
        const board = boardById(id);
        const state = board && loadsHistory(board) && latest.current[id];
        if (!controller.signal.aborted && state && (state.history || state.historyError))
          void reloadHistory(id);
      } catch (error) {
        if (!controller.signal.aborted)
          patch(id, (state) => ({
            ...state,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          }));
      } finally {
        requests.current.delete(id);
      }
    },
    [demo, patch, link, load, reloadHistory],
  );
  const mounted = useRef(true);
  /** The board that the app starts with. Only the tabs load without being opened. */
  const first = useRef(currentBoard(initialBoard, initialChoice));
  useEffect(() => {
    mounted.current = true;
    for (const board of BOARDS) void reload(board.id);
    const opened = first.current;
    if (opened && !latest.current[opened.id]) void reload(opened.id);
    return () => {
      mounted.current = false;
      for (const { current } of [requests, historyRequests])
        for (const controller of current.values()) controller.abort();
      usageRequest.current?.abort();
      clearTimeout(messageTimer.current);
    };
  }, [reload]);
  /** Change the explorer of a board. The update sees keys that arrived before this render. */
  const explore = useCallback(
    (id: BoardId, update: (state: Explorer) => Explorer) =>
      patch(id, (state) =>
        state.explorer ? { ...state, explorer: update(state.explorer) } : state,
      ),
    [patch],
  );
  const reloadUsage = useCallback(
    async (id: BoardId) => {
      if (demo || usageRequest.current) return;
      const controller = new AbortController();
      usageRequest.current = controller;
      explore(id, (s) => ({ ...s, usageLoading: true, usageError: undefined }));
      try {
        const usageData = await loadUsage(controller.signal);
        if (!controller.signal.aborted)
          explore(id, (s) => ({ ...s, usageData, usageLoading: false, usageEmphasis: {} }));
      } catch (error) {
        if (!controller.signal.aborted)
          explore(id, (s) => ({
            ...s,
            usageLoading: false,
            usageError: error instanceof Error ? error.message : String(error),
          }));
      } finally {
        usageRequest.current = undefined;
      }
    },
    [demo, explore],
  );
  const opened = board && stateOf(states, board).explorer;
  // Usage data is large, so it loads when its section opens, like on the site.
  const usageWanted =
    opened?.section === "usage" && !opened.usageData && !opened.usageLoading && !opened.usageError;
  useEffect(() => {
    if (usageWanted && board) void reloadUsage(board.id);
  }, [usageWanted, board, reloadUsage]);
  const shown = board && states[board.id];
  // A history that is not in the page of the board loads when its view opens.
  const historyWanted =
    board !== undefined &&
    shown !== undefined &&
    loadsHistory(board) &&
    viewOf(board, shown) === "history" &&
    !shown.loading &&
    !shown.history &&
    !shown.historyLoading &&
    !shown.historyError;
  useEffect(() => {
    if (historyWanted && board) void reloadHistory(board.id);
  }, [historyWanted, board, reloadHistory]);
  const loading =
    Object.values(states).some((state) => state?.loading || state?.historyLoading) ||
    Boolean(opened?.usageLoading);
  useEffect(() => {
    if (!loading || demo) return;
    const timer = setInterval(() => setFrame((frame) => (frame + 1) % SPINNER.length), 100);
    return () => clearInterval(timer);
  }, [loading, demo]);
  const tell = (next: typeof feedback, time = MESSAGE_MS) => {
    setFeedback(next);
    clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setFeedback({}), time);
  };
  const notice = (message: string) => tell({ message });
  /** A board loads when it first opens, and again when it opens after an error. */
  const openBoard = (next: Board | undefined) => {
    const state = next && latest.current[next.id];
    if (next && (!state || state.error)) void reload(next.id);
  };
  const openPanel = (next: Panel | undefined) => {
    shownPanel.current = next;
    setPanel(next);
    setPanelOffset(0);
    setCompareFrom(0);
  };
  const switchBoard = (index: number, chosen = choice) => {
    const next = (index + BOARDS.length) % BOARDS.length;
    setActive(next);
    openPanel(undefined);
    showList(undefined);
    setEditing(false);
    browse(undefined);
    openBoard(currentBoard(next, chosen));
  };
  const follow = async (url: string) => {
    try {
      await opener(url);
      if (mounted.current) notice(`Opened ${url.replace("https://", "")} in the browser`);
    } catch {
      if (mounted.current) tell({ failedUrl: url }, ADDRESS_MS);
    }
  };
  /** Open an entry of the directory: a board on its tab, or a page in the browser. */
  const choose = (id: string | undefined) => {
    if (!id) return;
    const chosen = boardById(id);
    if (!chosen) {
      browse(undefined);
      void follow(id);
      return;
    }
    setChoice(chosen.id);
    switchBoard(DIRECTORY_TAB, chosen.id);
  };
  const state = board ? stateOf(states, board) : states.aa;
  const rows = rowsFor(state);
  const screenProps = {
    width,
    height,
    active,
    choice,
    directory,
    editing,
    panel,
    panelOffset,
    list,
    compareFrom,
    charts,
    ...feedback,
    demo,
    frame,
  };
  const view = screenView({ ...screenProps, states });
  const { panelMax } = view;
  const { explorer } = state;
  const scrollPanel = (delta: number) =>
    setPanelOffset((offset) => Math.max(0, Math.min(panelMax, offset + delta)));
  useEffect(() => {
    setPanelOffset((offset) => Math.min(offset, panelMax));
  }, [panelMax]);
  const compareMax = view.compareMax ?? 0;
  const pageCompare = (delta: number) =>
    setCompareFrom((from) => Math.max(0, Math.min(compareMax, from + delta)));
  const move = (delta: number) => {
    if (!board) return;
    // Several keys can arrive before the next render, so read the position from the state.
    patch(board.id, (state) => selectRow(state, selectedIndex(state) + delta));
  };
  /** The horizontal axis of the view: metric, day, section or month. */
  const moveAcross = (delta: number) => {
    if (!board) return;
    patch(board.id, (state) => {
      const rows = rowsFor(state);
      const at = selectedIndex(state, rows);
      if (board.layout === "calendar") return selectRow(state, monthStep(rows, at, delta));
      if (board.groupField) return selectRow(state, groupStep(rows, at, board.groupField, delta));
      if (board.layout === "ranking" && viewOf(board, state) === "history")
        return stepDay(state, delta);
      return stepMetric(board, state, delta);
    });
  };
  const setFilter = (update: (filter: string) => string) => {
    if (board)
      patch(board.id, (state) => {
        const next = { ...state, filter: clean(update(state.filter)) };
        const matches = rowsFor(next);
        return {
          ...next,
          selectedId: matches[selectedIndex(next, matches)]?.id ?? state.selectedId,
        };
      });
  };
  const copy = (url: boolean) => {
    const row = explorer ? undefined : view.row;
    const link = explorer ? siteLink(explorer.catalog, explorer) : row?.url;
    const name = explorer ? selectionName(explorer) : row?.name;
    const value = url || board?.copyUrl ? link : name;
    if (!value) return notice("No value to copy");
    stdout.write(`\x1b]52;c;${Buffer.from(value).toString("base64")}\x07`);
    notice(url ? "URL copied via OSC 52" : "Copied via OSC 52");
  };
  /** File name, title and prefix of the exported image of the chart on screen. */
  const imageNames = (board: Board, state: BoardState) => {
    const { explorer } = state;
    if (!explorer) {
      const name = `${board.id.replace("/", "-")}-${VIEW_NAMES[viewOf(board, state)]}`;
      return { name, title: chartTitle(board, state), prefix: "lmboard" };
    }
    const usage = explorer.section === "usage";
    const id = usage ? explorer.usage.chart : explorer.benchmarks.chart;
    const { label = id } = [...BENCHMARKS, ...USAGE_CHARTS].find((item) => item.id === id) ?? {};
    const title = usage
      ? `${label} · Usage in T3 Code · t3.codes`
      : `${label}${explorer.benchmarks.code ? " · Code only" : ""}`;
    return { name: id, title, prefix: "slopalytics" };
  };
  const exportChart = async () => {
    if (!board) return;
    // A key just before may have changed the chart or closed a panel, so it is drawn anew.
    const { chart = [] } = screenView({
      ...screenProps,
      states: latest.current,
      directory: browsing.current,
      panel: shownPanel.current,
      list: listing.current,
    });
    if (!chart.length) return notice("No chart to export");
    const { name, title, prefix } = imageNames(board, stateOf(latest.current, board));
    try {
      const svg = linesToSvg(title, chart, theme);
      notice(`Saved ${await saveImage(name, svg, imageDirectory, prefix)}`);
    } catch (error) {
      notice(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  /** Apply what a key of a ranking board asks for. */
  const perform = (board: Board, result: KeyResult) => {
    const { state: next } = result;
    if (next) patch(board.id, () => next);
    if (result.notice) notice(result.notice);
    if (result.list) showLists(board, result.list);
    if (result.compare) openPanel("compare");
    if (result.url) void follow(result.url);
    if (result.export) void exportChart();
  };
  const showLists = (board: Board, kind: ListKind) => {
    openPanel(undefined);
    showList(openList(board, stateOf(latest.current, board), kind));
  };
  /** Show the list after a key or a click, and apply the entry that it chose. */
  const takeList = (board: Board, { list, item }: ListResult) => {
    showList(item?.closes ? undefined : list);
    if (item) patch(board.id, item.apply);
  };
  const typing = isTyping(explorer);
  const typeQuery = (text: string) => {
    if (board) explore(board.id, (s) => setQuery(s, clean((s.picker?.query ?? "") + text)));
  };
  usePaste(
    (value) => {
      const open = browsing.current;
      if (open) return browse(searchDirectory(open, open.query + clean(value)));
      const shown = listing.current;
      if (shown && board) {
        const state = stateOf(latest.current, board);
        return showList(searchList(board, state, shown, shown.query + clean(value)));
      }
      if (typing) typeQuery(value);
      if (editing) setFilter((filter) => filter + value);
    },
    { isActive: editing || typing || Boolean(directory) || Boolean(list) },
  );
  /** All letters and digits are text in the directory. */
  const directoryInput = (open: Directory, input: string, key: Key) => {
    const move = moveOf(key);
    if (key.escape) browse(open.query ? searchDirectory(open, "") : undefined);
    else if (key.return) choose(cursorEntry(open)?.id);
    else if (move) browse(moveCursor(open, move, width, view.page ?? 1));
    else if (key.backspace || key.delete) {
      const last = graphemes.segment(open.query).containing(open.query.length - 1);
      browse(searchDirectory(open, open.query.slice(0, last?.index ?? 0)));
    } else if (key.ctrl && input === "u") browse(searchDirectory(open, ""));
    else if (!key.ctrl && !key.meta && !key.tab && input) {
      // A slow connection can send Enter in the same text as the letters before it.
      const enter = input.endsWith("\r");
      const next = searchDirectory(open, open.query + clean(enter ? input.slice(0, -1) : input));
      browse(next);
      if (enter) choose(cursorEntry(next)?.id);
    }
  };
  useInput((typed, key) => {
    // The key hints come back with the next key.
    if (feedback.failedUrl) setFeedback({});
    const open = browsing.current;
    const shown = listing.current;
    const panel = shownPanel.current;
    // A slow connection can deliver a held key as one text.
    const repeated = !open && !shown && !editing && !typing && /^([hjkl])\1+$/.test(typed);
    const input = repeated ? typed.slice(0, 1) : typed;
    const times = repeated ? typed.length : 1;
    if (key.ctrl && input === "c") {
      exit();
      return;
    }
    if (open) return directoryInput(open, input, key);
    if (!board) return;
    if (shown) {
      const state = stateOf(latest.current, board);
      return takeList(board, listKey(board, state, shown, input, key, view.page ?? 1));
    }
    if (!panel && !explorer && key.ctrl && input === "u") {
      setFilter(() => "");
      return;
    }
    if (editing) {
      if (key.escape) setFilter(() => "");
      if (key.return || key.escape) setEditing(false);
      else if (key.backspace || key.delete)
        setFilter((filter) =>
          filter.slice(0, graphemes.segment(filter).containing(filter.length - 1)?.index),
        );
      else if (!key.ctrl && !key.meta && input) setFilter((filter) => filter + input);
      return;
    }
    const press = (name: string, count = 1) =>
      explore(board.id, (s) => {
        let next = s;
        for (let i = 0; i < count; i++) next = explorerKey(next, name);
        return next;
      });
    if (typing && !panel) {
      if (key.ctrl && input === "u") return explore(board.id, (s) => setQuery(s, ""));
      const name = key.escape
        ? "esc"
        : key.return
          ? "enter"
          : key.downArrow
            ? "down"
            : key.backspace || key.delete
              ? "backspace"
              : "";
      if (name) press(name);
      else if (!key.ctrl && !key.meta && !key.tab && input) typeQuery(input);
      return;
    }
    if (!key.escape && (key.ctrl || key.meta) && input) return;
    if (input === "q") {
      exit();
      return;
    }
    if (input === "d") {
      browse(openDirectory(currentBoard(DIRECTORY_TAB, choice)?.id));
      return;
    }
    if (key.escape) {
      const current = stateOf(latest.current, board);
      if (panel) openPanel(undefined);
      else if (explorer) press("esc");
      else if (current.filter) setFilter(() => "");
      else if (hasTraits(current)) patch(board.id, clearFilters);
      return;
    }
    if (input === "?") {
      openPanel(panel === "help" ? undefined : "help");
      return;
    }
    const across = key.leftArrow || input === "h" ? -1 : key.rightArrow || input === "l" ? 1 : 0;
    if (/^[1-6]$/.test(input)) return switchBoard(Number(input) - 1);
    if (input === "]" || (key.tab && !key.shift)) return switchBoard(active + 1);
    if (input === "[" || (key.tab && key.shift)) return switchBoard(active - 1);
    if (input === "r") {
      // A failed directory board reads its fixtures again.
      if (demo && !(board.feed && state.error)) notice("Demo data: no network requests");
      else if (explorer?.section === "usage") void reloadUsage(board.id);
      else void reload(board.id);
      return;
    }
    if (panel) {
      // Details and the comparison take the keys of marks and the web page too.
      if (board.layout === "ranking" && PANEL_KEYS[panel].includes(input)) {
        const current = stateOf(latest.current, board);
        if (panel === "compare") {
          if (input === "C") perform(board, rankingKey(board, current, input) ?? {});
          openPanel(undefined);
        } else perform(board, rankingKey(board, current, input) ?? {});
      } else if (panel === "compare" && across) pageCompare(across * times);
      else if (key.return && panel === "details") openPanel(undefined);
      else if (panel === "details" && across) {
        if (explorer) press(across < 0 ? "left" : "right", times);
        else move(across * times);
        setPanelOffset(0);
      } else if (input === "j" || key.downArrow) scrollPanel(times);
      else if (input === "k" || key.upArrow) scrollPanel(-times);
      else if (key.pageDown) scrollPanel(10);
      else if (key.pageUp) scrollPanel(-10);
      else if (input === "g" || key.home) setPanelOffset(0);
      else if (input === "G" || key.end) setPanelOffset(panelMax);
      else if (input === "y" || input === "Y") copy(input === "Y");
      return;
    }
    if (board.layout === "explorer") {
      if (!explorer) return;
      const layer = explorer.picker || explorer.menu;
      if (input === "e") void exportChart();
      else if (input === "y" || input === "Y") copy(input === "Y");
      else if (key.return && !layer) {
        // Details need a point, so Enter starts at the best one.
        explore(board.id, (s) =>
          s.section === "benchmarks" && !inspectedId(s) ? moveFamily(s, 0, 0) : s,
        );
        openPanel("details");
      } else {
        const name = across
          ? across < 0
            ? "left"
            : "right"
          : input === "j" || key.downArrow
            ? "down"
            : input === "k" || key.upArrow
              ? "up"
              : key.pageDown
                ? "pagedown"
                : key.pageUp
                  ? "pageup"
                  : input === "g" || key.home
                    ? "first"
                    : input === "G" || key.end
                      ? "last"
                      : key.return
                        ? "enter"
                        : input === " "
                          ? "space"
                          : input;
        if (name) press(name, times);
      }
      return;
    }
    if (board.layout === "ranking") {
      const result = rankingKey(board, stateOf(latest.current, board), input);
      if (result) return perform(board, result);
    }
    if (input === "/") setEditing(true);
    else if (input === "x" && canToggleDeprecated(state)) patch(board.id, toggleDeprecated);
    else if (key.return && rows.length) openPanel("details");
    else if (across) for (let i = 0; i < times; i++) moveAcross(across);
    else if (input === "j" || key.downArrow) move(times);
    else if (input === "k" || key.upArrow) move(-times);
    else if (key.pageDown) move(10);
    else if (key.pageUp) move(-10);
    else if (input === "g" || key.home) move(-Number.MAX_SAFE_INTEGER);
    else if (input === "G" || key.end) move(Number.MAX_SAFE_INTEGER);
    else if (input === "o" && board.layout !== "calendar")
      patch(board.id, (s) => ({
        ...s,
        ascending: !s.ascending,
        selectedId: s.selectedId ?? rowsFor(s)[0]?.id,
      }));
    else if (input === "y" || input === "Y") copy(input === "Y");
  });
  const act = (action: Action) => {
    if (!board) return;
    if (action.type === "tab") return switchBoard(action.index);
    if (action.type === "entry") return choose(action.id);
    const open = browsing.current;
    if (open) {
      if (action.type === "scroll") browse(seekCursor(open, action.ratio, width, view.page ?? 1));
      return;
    }
    const shown = listing.current;
    if (action.type === "pick") {
      if (shown)
        takeList(board, pickEntry(board, stateOf(latest.current, board), shown, action.id));
      return;
    }
    if (action.type === "list") return showLists(board, action.kind);
    if (action.type === "page") return pageCompare(action.delta);
    if (action.type === "panel") {
      if (shown)
        return showList(seekList(board, stateOf(latest.current, board), shown, action.ratio));
      // The bar of the side pane also gives it the focus.
      if (!shownPanel.current) openPanel("details");
      return setPanelOffset(Math.round(action.ratio * panelMax));
    }
    setPanelOffset(0);
    if (action.type === "point") explore(board.id, (s) => selectPoint(s, action.id));
    else if (action.type === "family") explore(board.id, (s) => toggleHighlight(s, action.family));
    else if (action.type === "day") explore(board.id, (s) => inspectDay(s, action.index));
    else if (action.type === "focus") explore(board.id, (s) => toggleFocus(s, action.id));
    else if (action.type === "explorer") explore(board.id, action.apply);
    else if (action.type === "month") moveAcross(action.delta);
    else if (action.type === "board") patch(board.id, action.apply);
    else if (action.type === "row") patch(board.id, (s) => selectRow(s, action.index));
    else if (action.type === "scroll")
      patch(board.id, (s) => selectRow(s, Math.round(action.ratio * (rowsFor(s).length - 1))));
    else if (action.type === "sort") {
      const column = metricOf(board, action.key);
      if (column) patch(board.id, (s) => changeSort(s, column.key, column.ascending ?? false));
    }
  };
  const mouseHandler = useRef<(event: MouseEvent) => void>(() => undefined);
  /** The scrollbar that the pressed button holds. */
  const grabbed = useRef<Action["type"]>(undefined);
  mouseHandler.current = (event) => {
    if (event.released) grabbed.current = undefined;
    if (editing || event.released) return;
    // Bits 4, 8 and 16 are Shift, Alt and Ctrl. Bit 32 reports motion.
    const button = event.button & ~(4 | 8 | 16);
    if (button === 64 || button === 65) {
      const delta = button === 64 ? -1 : 1;
      const open = browsing.current;
      const shown = listing.current;
      if (open) browse(wheelCursor(open, delta, width, view.page ?? 1));
      else if (shown && board) {
        const items = listItems(board, stateOf(latest.current, board), shown);
        showList(moveList(items, shown, delta));
      } else if (shownPanel.current) scrollPanel(delta);
      else if (explorer && board)
        explore(board.id, (s) =>
          // The wheel leaves the search field, because it moves through the results.
          explorerKey(s, delta < 0 ? "up" : "down"),
        );
      else move(delta);
      return;
    }
    if (button === 32) {
      // Only a scrollbar follows a drag. The list moves under the pointer after a click.
      const bar = view.hits.filter((hit) => hit.action.type === grabbed.current);
      const nearest = bar.reduce<(typeof bar)[number] | undefined>(
        (best, hit) =>
          best && Math.abs(best.y - event.y) <= Math.abs(hit.y - event.y) ? best : hit,
        undefined,
      );
      if (nearest) act(nearest.action);
      return;
    }
    if (button !== 0) return;
    const hit = view.hits.findLast(
      ({ x, y, width }) => event.y === y && event.x >= x && event.x < x + width,
    );
    const type = hit?.action.type;
    grabbed.current = type === "scroll" || type === "panel" ? type : undefined;
    if (hit) act(hit.action);
  };
  useEffect(() => {
    if (!mouse || !(stdout as NodeJS.WriteStream).isTTY) return;
    const decode = mouseDecoder();
    const onData = (data: Buffer | string) => {
      for (const event of decode(data.toString())) mouseHandler.current(event);
    };
    stdout.write("\x1b[?1000h\x1b[?1002h\x1b[?1006h");
    stdin.on("data", onData);
    return () => {
      stdin.off("data", onData);
      stdout.write("\x1b[?1006l\x1b[?1002l\x1b[?1000l");
    };
  }, [mouse, stdin, stdout]);
  return <Frame view={view} width={width} height={height} theme={theme} />;
}
