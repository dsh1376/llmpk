import { type Trait, visibleRows } from "../model.ts";
import {
  type BoardState,
  bestFirst,
  groupKey,
  listedRows,
  matchesTraits,
  rowsFor,
} from "./state.ts";

/** Names of the traits, in the order of the filter panel. */
export const TRAITS: Record<Trait, string> = {
  creator: "Creator",
  weights: "Weights",
  reasoning: "Reasoning",
  size: "Size",
  input: "Input",
  host: "Host",
  status: "Status",
};
const TRAIT_KEYS = Object.keys(TRAITS) as Trait[];

export interface Facet {
  trait: Trait;
  label: string;
  /** `count`: rows that the list shows with this value, under the other traits. */
  values: { value: string; count: number; selected: boolean }[];
}

/**
 * The traits of the listed rows with their values. A count follows the other traits, the text
 * search and `v`. Values keep the order of their number of rows, so a selection does not move them.
 */
export function facetsOf(state: BoardState): Facet[] {
  const listed = listedRows(state);
  const found = state.filter
    ? new Set(visibleRows(listed, state.filter, state.sort, state.ascending).map((row) => row.id))
    : undefined;
  const key = groupKey(state);
  // With `v`, the first row of a group is the one that the list shows.
  const ordered = key ? bestFirst(state, listed) : listed;
  return TRAIT_KEYS.flatMap((trait): Facet[] => {
    const chosen = state.traits?.[trait] ?? [];
    const totals = new Map<string, number>(chosen.map((value) => [value, 0]));
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    for (const row of ordered) {
      const values = row.traits?.[trait];
      if (!values) continue;
      for (const value of values) totals.set(value, (totals.get(value) ?? 0) + 1);
      if (!matchesTraits(row, state, trait)) continue;
      for (const value of values) {
        const group = `${value}\u0000${key ? key(row) : row.id}`;
        if (seen.has(group)) continue;
        seen.add(group);
        if (!found || found.has(row.id)) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    if (!totals.size) return [];
    const values = [...totals]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(([value]) => ({
        value,
        count: counts.get(value) ?? 0,
        selected: chosen.includes(value),
      }));
    return [{ trait, label: TRAITS[trait], values }];
  });
}

export function toggleTrait(state: BoardState, trait: Trait, value: string): BoardState {
  const chosen = state.traits?.[trait] ?? [];
  const next = chosen.includes(value)
    ? chosen.filter((other) => other !== value)
    : [...chosen, value];
  const traits = { ...state.traits, [trait]: next };
  if (!next.length) delete traits[trait];
  // A selected row that the filter hides returns with it.
  const selectedId = state.selectedId ?? rowsFor(state)[0]?.id;
  return { ...state, traits: Object.keys(traits).length ? traits : undefined, selectedId };
}

export const clearFilters = (state: BoardState): BoardState => ({
  ...state,
  traits: undefined,
  filter: "",
});

/** What the trait filters select, such as `creator: Acme · weights: Open`. */
export function traitSummary(state: BoardState): string {
  return TRAIT_KEYS.flatMap((trait) => {
    const chosen = state.traits?.[trait];
    if (!chosen?.length) return [];
    const values = chosen.length > 2 ? `${chosen.length} selected` : chosen.join(", ");
    return [`${TRAITS[trait].toLowerCase()}: ${values}`];
  }).join(" · ");
}
