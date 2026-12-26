/** The keys of a ranking board that change its views, filters, marks and lists. */
import type { Board } from "../model.ts";
import { comparedRows, toggleMark } from "./compare.ts";
import { facetsOf } from "./facets.ts";
import type { ListKind } from "./listpanel.ts";
import { type BoardState, listedRows, nextBest, rowsFor, selectedIndex, setBest } from "./state.ts";
import {
  canFrontier,
  canLog,
  flipScale,
  metricsOf,
  nextViewOf,
  openView,
  stepAxis,
  stepBreakdown,
  stepSlice,
  viewOf,
} from "./views.ts";

/** What a key asks for. An empty result is a key of the board that has nothing to do. */
export interface KeyResult {
  state?: BoardState;
  list?: ListKind;
  compare?: boolean;
  notice?: string;
  /** Web page to open. */
  url?: string;
  export?: boolean;
}

/** Apply a key, or return nothing for a key that the common list keys handle. */
export function rankingKey(board: Board, state: BoardState, key: string): KeyResult | undefined {
  const view = () => viewOf(board, state);
  const changed = (next: BoardState): KeyResult => (next === state ? {} : { state: next });
  const inScatter = (next: () => BoardState): KeyResult =>
    view() === "scatter" ? changed(next()) : {};
  switch (key) {
    case "m":
    case "M":
      return { state: openView(board, state, nextViewOf(board, state, key === "m" ? 1 : -1)) };
    case "v": {
      const best = nextBest(board, state);
      return best || state.bestOnly || state.bestCreators ? { state: setBest(state, best) } : {};
    }
    case "f":
      return facetsOf(state).length ? { list: "filters" } : {};
    case "s":
      return metricsOf(board, listedRows(state)).length > 1 ? { list: "metrics" } : {};
    case "S":
      return state.slices?.length ? { list: "categories" } : {};
    case "t":
    case "T":
      return changed(stepSlice(state, key === "t" ? 1 : -1));
    case "a":
    case "A":
      return inScatter(() => stepAxis(board, state, key === "a" ? 1 : -1));
    case "L":
      return inScatter(() => (canLog(board, state) ? flipScale(board, state) : state));
    case "p":
      return inScatter(() =>
        canFrontier(board, state) ? { ...state, noFrontier: !state.noFrontier } : state,
      );
    case "n":
      return inScatter(() => ({ ...state, noLabels: !state.noLabels }));
    case "b":
    case "B":
      return changed(stepBreakdown(board, state, key === "b" ? 1 : -1));
    case " ":
      return toggleMark(state);
    case "c": {
      const compared = comparedRows(state);
      return typeof compared === "string" ? { notice: compared } : { compare: true };
    }
    case "C": {
      const count = state.marked?.length;
      if (!count) return {};
      const notice = `${count} ${count === 1 ? "mark" : "marks"} cleared`;
      return { state: { ...state, marked: undefined }, notice };
    }
    case "w": {
      const rows = rowsFor(state);
      return { url: rows[selectedIndex(state, rows)]?.url ?? board.url };
    }
    case "e":
      return view() === "table" ? { notice: "No chart to export: press m" } : { export: true };
    default:
      return;
  }
}
