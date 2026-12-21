import { useApp, useInput, usePaste, useStdin, useStdout, useWindowSize } from "ink";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBoard } from "../data/client.ts";
import { BOARDS, type BoardId, nextView } from "../model.ts";
import { monthStep } from "./calendar.ts";
import { clean, graphemes } from "./layout.ts";
import { Frame, type Panel, SPINNER, screenView } from "./screen.tsx";
import {
  axisFor,
  type BoardState,
  type BoardStates,
  changeSort,
  groupStep,
  initialStates,
  type MouseEvent,
  mouseDecoder,
  rowsFor,
  selectedIndex,
  selectRow,
  seriesFor,
  toggleBestOnly,
} from "./state.ts";
import type { Action } from "./text.ts";
import type { Theme } from "./theme.ts";

interface AppProps {
  initialData?: BoardStates;
  initialBoard?: number;
  mouse?: boolean;
  demo?: boolean;
  theme?: Theme;
}
export function App({
  initialData,
  initialBoard = 0,
  mouse = true,
  demo = false,
  theme = "dark",
}: AppProps) {
  const [states, setStates] = useState(initialData ?? initialStates);
  const [active, setActive] = useState(initialBoard);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [panelOffset, setPanelOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [frame, setFrame] = useState(0);
  const board = BOARDS[active] ?? BOARDS[0];
  const { columns: width, rows: height } = useWindowSize();
  const { exit } = useApp();
  const { stdin } = useStdin();
  const { stdout } = useStdout();
  const requests = useRef(new Map<BoardId, AbortController>());
  const latest = useRef<BoardStates>(states);
  latest.current = states;
  const messageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const patch = useCallback(
    (id: BoardId, update: (state: BoardState) => BoardState) =>
      setStates((previous) => ({ ...previous, [id]: update(previous[id]) })),
    [],
  );
  const reload = useCallback(
    async (id: BoardId) => {
      if (demo || requests.current.has(id)) return;
      const controller = new AbortController();
      requests.current.set(id, controller);
      patch(id, (state) => ({
        ...state,
        loading: true,
        error: undefined,
        selectedId: state.selectedId ?? rowsFor(state)[0]?.id,
      }));
      try {
        const result = await loadBoard(id, controller.signal);
        if (!controller.signal.aborted)
          patch(id, (state) => ({
            ...state,
            ...result,
            warning: result.warning,
            loading: false,
            error: undefined,
            updated: Date.now(),
          }));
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
    [demo, patch],
  );
  useEffect(() => {
    for (const board of BOARDS) void reload(board.id);
    return () => {
      for (const controller of requests.current.values()) controller.abort();
      clearTimeout(messageTimer.current);
    };
  }, [reload]);
  const loading = Object.values(states).some((state) => state.loading);
  useEffect(() => {
    if (!loading || demo) return;
    const timer = setInterval(() => setFrame((frame) => (frame + 1) % SPINNER.length), 100);
    return () => clearInterval(timer);
  }, [loading, demo]);
  const notice = (value: string) => {
    setMessage(value);
    clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(""), 2200);
  };
  const switchBoard = (index: number) => {
    const next = (index + BOARDS.length) % BOARDS.length;
    setActive(next);
    setPanel(undefined);
    setPanelOffset(0);
    setEditing(false);
    const board = BOARDS[next];
    if (board && latest.current[board.id].error) void reload(board.id);
  };
  const state = board ? states[board.id] : states.aa;
  const rows = rowsFor(state);
  const view = screenView({
    width,
    height,
    active,
    states,
    editing,
    panel,
    panelOffset,
    message,
    demo,
    frame,
  });
  const { chart, panelMax } = view;
  const scrollPanel = (delta: number) =>
    setPanelOffset((offset) => Math.max(0, Math.min(panelMax, offset + delta)));
  useEffect(() => {
    setPanelOffset((offset) => Math.min(offset, panelMax));
  }, [panelMax]);
  const openPanel = (next: Panel | undefined) => {
    setPanel(next);
    setPanelOffset(0);
  };
  const move = (delta: number) => {
    if (!board) return;
    // Several keys can arrive before the next render, so read the position from the state.
    patch(board.id, (state) => {
      if (!chart) return selectRow(state, selectedIndex(state) + delta);
      const { series, selected } = seriesFor(board, state, chart.capacity);
      const next = series[Math.max(0, Math.min(series.length - 1, selected + delta))];
      return next ? { ...state, selectedId: next.row.id } : state;
    });
  };
  /** Move along the horizontal axis of the current view. */
  const moveAcross = (delta: number) => {
    if (!board) return;
    patch(board.id, (state) => {
      const rows = rowsFor(state);
      const at = selectedIndex(state, rows);
      if (state.view === "pareto") return selectRow(state, at + delta);
      if (state.view === "chart" && board.chart?.kind === "lines") {
        const { axes } = board.chart;
        const next = axes.indexOf(axisFor(board, state)) + delta + axes.length;
        return { ...state, axis: axes[next % axes.length] };
      }
      if (board.layout === "calendar") return selectRow(state, monthStep(rows, at, delta));
      if (board.groupField) return selectRow(state, groupStep(rows, at, board.groupField, delta));
      const { columns } = board;
      const next = columns.findIndex((column) => column.key === state.sort) + delta;
      const column = columns[(next + columns.length) % columns.length];
      return column && column.key !== state.sort
        ? changeSort(state, column.key, column.ascending ?? false)
        : state;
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
    const { row } = view;
    const value = url || board?.copyUrl ? row?.url : row?.name;
    if (!value) return notice("No value to copy");
    stdout.write(`\x1b]52;c;${Buffer.from(value).toString("base64")}\x07`);
    notice(url ? "URL copied via OSC 52" : "Copied via OSC 52");
  };
  usePaste(
    (value) => {
      if (editing) setFilter((filter) => filter + value);
    },
    { isActive: editing },
  );
  useInput((typed, key) => {
    // A slow connection can deliver a held key as one text.
    const repeated = !editing && /^([hjkl])\1+$/.test(typed);
    const input = repeated ? typed.slice(0, 1) : typed;
    const times = repeated ? typed.length : 1;
    if (key.ctrl && input === "c") {
      exit();
      return;
    }
    if (!board) return;
    if (!panel && key.ctrl && input === "u") {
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
    if (!key.escape && (key.ctrl || key.meta) && input) return;
    if (input === "q") {
      exit();
      return;
    }
    if (key.escape) {
      if (panel) openPanel(undefined);
      else if (state.filter) setFilter(() => "");
      return;
    }
    if (input === "?") {
      openPanel(panel === "help" ? undefined : "help");
      return;
    }
    const across = key.leftArrow || input === "h" ? -1 : key.rightArrow || input === "l" ? 1 : 0;
    if (/^[1-7]$/.test(input)) return switchBoard(Number(input) - 1);
    if (input === "]" || (key.tab && !key.shift)) return switchBoard(active + 1);
    if (input === "[" || (key.tab && key.shift)) return switchBoard(active - 1);
    if (input === "r") {
      if (demo) notice("Demo data: no network requests");
      else void reload(board.id);
      return;
    }
    if (panel) {
      if (key.return && panel === "details") openPanel(undefined);
      else if (panel === "details" && across) {
        move(across * times);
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
    if (input === "/") setEditing(true);
    else if (input === "v" && board.variants && !chart && state.view !== "pareto")
      patch(board.id, toggleBestOnly);
    else if (input === "m")
      patch(board.id, (s) => {
        const next = nextView(board, s.view);
        const selectedId = next === "pareto" ? (s.selectedId ?? view.row?.id) : s.selectedId;
        return { ...s, view: next, selectedId };
      });
    else if (key.return && rows.length) openPanel("details");
    else if (across) for (let i = 0; i < times; i++) moveAcross(across);
    else if (input === "j" || key.downArrow) move(times);
    else if (input === "k" || key.upArrow) move(-times);
    else if (key.pageDown) move(10);
    else if (key.pageUp) move(-10);
    else if (input === "g" || key.home) move(-Number.MAX_SAFE_INTEGER);
    else if (input === "G" || key.end) move(Number.MAX_SAFE_INTEGER);
    else if (input === "o" && !chart && state.view !== "pareto" && board.layout !== "calendar")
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
    if (action.type === "panel") {
      // The bar of the side pane also gives it the focus.
      if (!panel) setPanel("details");
      return setPanelOffset(Math.round(action.ratio * panelMax));
    }
    setPanelOffset(0);
    if (action.type === "series") {
      const id = chart?.series[action.index]?.row.id;
      if (id) patch(board.id, (s) => ({ ...s, selectedId: id }));
    } else if (action.type === "month") moveAcross(action.delta);
    else if (action.type === "row") patch(board.id, (s) => selectRow(s, action.index));
    else if (action.type === "scroll")
      patch(board.id, (s) => selectRow(s, Math.round(action.ratio * (rowsFor(s).length - 1))));
    else {
      const column = board.columns.find((column) => column.key === action.key);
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
      if (panel) scrollPanel(delta);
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
