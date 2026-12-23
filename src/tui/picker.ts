import {
  benchmarkDefaults,
  colorOf,
  effortChips,
  listedFamilies,
  modelActions,
  modelSections,
  toggle,
  toggleAll,
} from "../slop/benchmarks.ts";
import type { Shade, Tier, Variant } from "../slop/types.ts";
import { ALL_HARNESSES, HARNESS_NOTE, harnessList, usageDefaults } from "../slop/usage.ts";
import { benchmarkOf, type Explorer, setBenchmarks, setUsage } from "./explorer.ts";
import { ellipsis, filterTail, graphemes, widthOf, wrap } from "./layout.ts";
import { windowStart } from "./state.ts";
import { type Block, cell, type Hit, type Line, type Part, pad, scrollbar } from "./text.ts";

/** The list that chooses models, efforts or harnesses. */
export interface Picker {
  /** Item under the cursor. */
  cursor?: string;
  query: string;
  /** Typed text goes to the query. */
  editing: boolean;
  browse: { all?: boolean; open?: boolean; older?: boolean };
}
export interface Menu {
  title: string;
  cursor: number;
  items: { label: string; separator?: boolean; apply: (state: Explorer) => Explorer }[];
}

interface Item {
  id: string;
  label: string;
  /** A switch shows its state. A plain command has none. */
  on?: boolean;
  apply: (state: Explorer) => Explorer;
  /** A full-width row with its own color and a note at the right. */
  row?: { color: Shade; note: string; mark?: boolean; variant?: Variant };
}
/** Items of one row are reached with Left and Right, rows with Up and Down. */
interface Row {
  heading?: string;
  items: Item[];
}

const browseOf = ({ browse }: Picker) => ({
  all: Boolean(browse.all),
  open: Boolean(browse.open),
  older: Boolean(browse.older),
});
const EMPTY: Picker = { query: "", editing: false, browse: {} };
const patchPicker = (state: Explorer, change: Partial<Picker>): Explorer => ({
  ...state,
  picker: { ...(state.picker ?? EMPTY), ...change },
});
const select = (state: Explorer, selected: string[]) => setBenchmarks(state, { selected });

/** Families with a point on the Pareto line of the open chart. */
function frontierFamilies(state: Explorer): Set<string> {
  const model = benchmarkOf(state);
  if (model.kind !== "scatter" || !model.frontier.length) return new Set();
  return new Set(
    model.lines
      .filter((line) => line.points.some((point) => point.onFrontier))
      .map((line) => line.family),
  );
}
function modelRows(state: Explorer): Row[] {
  const { catalog, benchmarks: options } = state;
  const picker = state.picker ?? EMPTY;
  const { selected } = options;
  const onFrontier = frontierFamilies(state);
  const listed = listedFamilies(catalog, picker.query, options, browseOf(picker));
  const has = (families: string[]) => families.every((family) => selected.includes(family));
  const group = (id: string, label: string, families: string[]): Item => ({
    id,
    label,
    on: has(families),
    apply: (s) => select(s, toggleAll(s.benchmarks.selected, families)),
  });
  const rows: Row[] = [
    {
      heading: `Models ${selected.length}`,
      items: [
        {
          id: "reset",
          label: "Reset",
          // The site's reset also restores the efforts, the search and the highlights.
          apply: (s) => {
            const { selected: families, excluded } = benchmarkDefaults(s.catalog);
            return {
              ...setBenchmarks(s, { selected: families, excluded }),
              emphasis: { highlights: [] },
              picker: { ...EMPTY, cursor: "reset" },
            };
          },
        },
        { id: "clear", label: "Clear", apply: (s) => select(s, []) },
        { id: "listed", label: "All listed", apply: (s) => select(s, listed) },
      ],
    },
  ];
  const chips = effortChips(catalog, options);
  if (chips.length)
    rows.push({
      heading: "Reasoning",
      items: chips.map((chip) => ({
        id: `effort ${chip.effort}`,
        label: chip.label,
        on: chip.on,
        apply: (s) => setBenchmarks(s, { excluded: toggle(s.benchmarks.excluded, chip.effort) }),
      })),
    });
  for (const section of modelSections(catalog, picker.query, options, browseOf(picker))) {
    if (!section.items.length) continue;
    const tiers: Tier[] = ["Small", "Medium", "Large"];
    const groups =
      section.id === "frontier"
        ? tiers.map((tier) =>
            group(
              `tier ${tier}`,
              tier,
              catalog.frontier.filter((item) => item.tier === tier).map((item) => item.family),
            ),
          )
        : section.id === "notable"
          ? [
              group(
                "notable",
                "All",
                catalog.notable.map((item) => item.family),
              ),
            ]
          : [];
    rows.push({ heading: section.label, items: groups });
    for (const variant of section.items)
      rows.push({
        items: [
          {
            id: `family ${variant.family}`,
            label: variant.name.replace("Claude ", ""),
            on: selected.includes(variant.family),
            apply: (s) => select(s, toggle(s.benchmarks.selected, variant.family)),
            row: {
              color: colorOf(catalog, variant),
              note: variant.labName,
              mark: onFrontier.has(variant.family),
              variant,
            },
          },
        ],
      });
  }
  if (!picker.query.trim()) {
    const browse = (id: keyof Picker["browse"], label: string): Item => ({
      id: `browse ${id}`,
      label,
      on: Boolean(picker.browse[id]),
      apply: (s) =>
        patchPicker(s, { browse: { ...s.picker?.browse, [id]: !s.picker?.browse[id] } }),
    });
    rows.push({ heading: "Browse", items: [browse("all", "Show all models")] });
    if (picker.browse.all)
      rows.push({ items: [browse("open", "Open weights"), browse("older", "Older")] });
  }
  return rows;
}
function harnessRows(state: Explorer): Row[] {
  const { snapshot } = state.usageData ?? {};
  const choose = (selected: string[]) => (s: Explorer) => setUsage(s, { selected });
  return [
    {
      heading: `Harnesses ${state.usage.selected.length}`,
      items: [
        { id: "all", label: "Select all", apply: choose(ALL_HARNESSES) },
        { id: "clear", label: "Clear", apply: choose([]) },
        { id: "reset", label: "Reset", apply: choose(usageDefaults().selected) },
      ],
    },
    ...(snapshot ? harnessList(state.catalog, snapshot, state.usage) : []).map(
      (harness): Row => ({
        items: [
          {
            id: `harness ${harness.id}`,
            label: harness.name,
            on: harness.selected,
            apply: (s) => setUsage(s, { selected: toggle(s.usage.selected, harness.id) }),
            row: { color: harness.color, note: harness.share },
          },
        ],
      }),
    ),
  ];
}
const rowsOf = (state: Explorer) =>
  state.section === "usage" ? harnessRows(state) : modelRows(state);

/** Move the cursor and let the chart emphasize the model under it, like a hover on the site. */
function place(state: Explorer, item: Item | undefined): Explorer {
  if (!item) return state;
  return {
    ...patchPicker(state, { cursor: item.id, editing: false }),
    emphasis: { ...state.emphasis, focus: item.row?.variant?.family },
  };
}
const close = (state: Explorer): Explorer => ({
  ...state,
  picker: undefined,
  emphasis: { ...state.emphasis, focus: undefined },
});
/** Results of a search start at the first model, not at the buttons above it. */
const firstModel = (rows: Row[]) => rows.find((row) => row.items[0]?.row)?.items[0];

/** Apply a key to the open picker, or return undefined for a key that the chart handles. */
export function pickerKey(state: Explorer, key: string): Explorer | undefined {
  const picker = state.picker ?? EMPTY;
  const rows = rowsOf(state).filter((row) => row.items.length);
  if (picker.editing && state.section === "benchmarks") {
    if (key === "esc") return picker.query ? setQuery(state, "") : close(state);
    if (key === "enter" || key === "down") {
      const found = firstModel(rows);
      // Without a match the cursor would land on Reset, where Space discards the selection.
      if (!found && picker.query.trim()) return state;
      return place(state, found ?? rows[0]?.items[0]);
    }
    if (key === "backspace") {
      const { query } = picker;
      const last = graphemes.segment(query).containing(query.length - 1);
      return setQuery(state, query.slice(0, last?.index ?? 0));
    }
    return state;
  }
  if (key === "esc") return close(state);
  if (key === "/" && state.section === "benchmarks") return patchPicker(state, { editing: true });
  const at = rows.findIndex((row) => row.items.some((item) => item.id === picker.cursor));
  const row = rows[at];
  const item = row?.items.find((entry) => entry.id === picker.cursor);
  const steps: Record<string, number> = {
    up: -1,
    down: 1,
    pageup: -10,
    pagedown: 10,
    first: -rows.length,
    last: rows.length,
  };
  const step = steps[key];
  if (step !== undefined) {
    const next = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step));
    // Up from the first row returns to the search field.
    if (at === 0 && key === "up" && state.section === "benchmarks")
      return patchPicker(state, { editing: true });
    return place(state, at < 0 ? (firstModel(rows) ?? rows[0]?.items[0]) : rows[next]?.items[0]);
  }
  if (key === "left" || key === "right") {
    if (!row || !item) return state;
    const next = row.items.indexOf(item) + (key === "left" ? -1 : 1);
    return place(state, row.items[Math.max(0, Math.min(row.items.length - 1, next))]);
  }
  if (key === "space" || key === "enter") return item ? item.apply(state) : state;
  if (key === "f" && item?.row?.variant) {
    const { highlights } = state.emphasis;
    const { family } = item.row.variant;
    return { ...state, emphasis: { ...state.emphasis, highlights: toggle(highlights, family) } };
  }
  if (key === "a" && item?.row?.variant) return openMenu(state, item.row.variant);
}
export function setQuery(state: Explorer, query: string): Explorer {
  return patchPicker(state, { query, cursor: undefined });
}

/** The commands that the site puts in its context menu. */
export function openMenu(state: Explorer, variant?: Variant): Explorer {
  const picker = state.picker ?? EMPTY;
  const { catalog, benchmarks, emphasis } = state;
  const listed = listedFamilies(catalog, picker.query, benchmarks, browseOf(picker));
  const target = variant ? { family: variant.family, lab: variant.lab } : {};
  return {
    ...state,
    menu: {
      title: variant?.name ?? "Chart",
      cursor: 0,
      items: modelActions(catalog, benchmarks, emphasis, target, listed).map((action) => ({
        label: action.label,
        separator: action.separator,
        apply: (s) => ({
          ...setBenchmarks(s, action.options ?? {}),
          emphasis: { ...s.emphasis, highlights: action.highlights ?? s.emphasis.highlights },
        }),
      })),
    },
  };
}
export function menuKey(state: Explorer, key: string): Explorer {
  const { menu } = state;
  if (!menu) return state;
  const count = menu.items.length;
  const move = (cursor: number): Explorer => ({ ...state, menu: { ...menu, cursor } });
  if (key === "up") return move((menu.cursor + count - 1) % count);
  if (key === "down") return move((menu.cursor + 1) % count);
  if (key === "first") return move(0);
  if (key === "last") return move(count - 1);
  if (key === "enter" || key === "space") return runMenu(state, menu.cursor);
  if (key === "esc" || key === "a") return { ...state, menu: undefined };
  return state;
}
export function runMenu(state: Explorer, index: number): Explorer {
  return { ...(state.menu?.items[index]?.apply(state) ?? state), menu: undefined };
}

/** Cut lines to the height, keep `at` in view and add a scrollbar. */
function scrolled(lines: Line[], hits: Hit[], width: number, height: number, at: number): Block {
  const start = windowStart(at, lines.length, height);
  const bar = scrollbar(lines.length, height, height, start);
  return {
    lines: Array.from({ length: height }, (_, y) => [
      ...pad(lines[start + y] ?? [], width - 1),
      bar[y] ?? { text: " " },
    ]),
    hits: hits.flatMap((hit) =>
      hit.y >= start && hit.y < start + height ? [{ ...hit, y: hit.y - start }] : [],
    ),
  };
}
const box = (on: boolean) => (on ? "[x]" : "[ ]");

export function pickerView(state: Explorer, width: number, height: number): Block {
  const picker = state.picker;
  const lines: Line[] = [];
  const hits: Hit[] = [];
  let at = 0;
  const inner = width - 1;
  if (state.section === "benchmarks") {
    const query = picker?.query ?? "";
    lines.push([
      { text: " / ", color: "strong", bold: true },
      ...(query || picker?.editing
        ? [{ text: filterTail(query, inner - 5), color: "text" as const }]
        : [{ text: "Find models", color: "muted" as const }]),
      ...(picker?.editing ? [{ text: "▏", color: "strong" as const }] : []),
    ]);
    hits.push({
      x: 0,
      y: 0,
      width: inner,
      action: { type: "explorer", apply: (s) => patchPicker(s, { editing: true }) },
    });
  }
  const rows = rowsOf(state);
  for (const { heading, items } of rows) {
    const [first] = items;
    if (first?.row) {
      const { row } = first;
      const chosen = first.id === picker?.cursor;
      if (chosen) at = lines.length;
      const note = ellipsis(row.note, Math.max(0, Math.min(14, inner - 28)));
      const name = inner - 5 - (note ? widthOf(note) + 1 : 0) - 2;
      const highlighted = row.variant && state.emphasis.highlights.includes(row.variant.family);
      const line: Line = [
        { text: chosen ? "▌" : " ", color: "strong" },
        { text: `${box(Boolean(first.on))} `, color: first.on ? "strong" : "muted" },
        cell(first.label, name, {
          color: first.on ? row.color : "muted",
          bold: chosen || highlighted,
        }),
        { text: row.mark ? "P " : highlighted ? "* " : "  ", color: "strong" },
        { text: note, color: "muted" },
      ];
      hits.push({
        x: 0,
        y: lines.length,
        width: inner,
        action: { type: "explorer", apply: (s) => first.apply(place(s, first)) },
      });
      lines.push(pad(line, inner, chosen ? "selected" : undefined));
      continue;
    }
    // Headings and their buttons flow over as many lines as they need.
    if (heading && lines.length > 1 && height > 12) lines.push([]);
    let line: Line = heading ? [{ text: ` ${heading}`, color: "strong", bold: true }] : [];
    let x = heading ? widthOf(heading) + 1 : 0;
    for (const item of items) {
      const chosen = item.id === picker?.cursor;
      const label = item.on === undefined ? item.label : `${box(item.on)} ${item.label}`;
      if (x + 2 + widthOf(label) > inner && x) {
        lines.push(line);
        line = [];
        x = 0;
      }
      if (chosen) at = lines.length;
      const style: Omit<Part, "text"> = chosen
        ? { color: "strong", bold: true, bg: "selected" }
        : { color: item.on === false ? "muted" : "text" };
      line.push({ text: chosen ? " ▌" : "  ", color: "strong" }, { ...style, text: label });
      hits.push({
        x: x + 2,
        y: lines.length,
        width: Math.min(widthOf(label), inner - x - 2),
        action: { type: "explorer", apply: (s) => item.apply(place(s, item)) },
      });
      x += 2 + widthOf(label);
    }
    lines.push(line);
  }
  if (picker?.query.trim() && !firstModel(rows))
    lines.push([], [{ text: ` No models match “${picker.query.trim()}”.`, color: "muted" }]);
  if (state.section === "usage") {
    lines.push([]);
    for (const text of wrap(HARNESS_NOTE.replace("Sidebar", "List"), inner - 2))
      lines.push([{ text: ` ${text}`, color: "muted" }]);
  }
  return scrolled(lines, hits, width, height, at);
}
export function menuView(menu: Menu, width: number, height: number): Block {
  const lines: Line[] = [[{ text: ` ${menu.title}`, color: "strong", bold: true }]];
  const hits: Hit[] = [];
  let at = 0;
  for (const [index, item] of menu.items.entries()) {
    if (item.separator && height > menu.items.length + 4) lines.push([]);
    const chosen = index === menu.cursor;
    if (chosen) at = lines.length;
    hits.push({
      x: 0,
      y: lines.length,
      width: width - 1,
      action: { type: "explorer", apply: (s) => runMenu(s, index) },
    });
    lines.push(
      pad(
        [
          { text: chosen ? "▌ " : "  ", color: "strong" },
          { text: item.label, color: chosen ? "strong" : "text", bold: chosen },
        ],
        width - 1,
        chosen ? "selected" : undefined,
      ),
    );
  }
  return scrolled(lines, hits, width, height, at);
}
