/** Marks, and the comparison of the marked rows: metrics as lines and models as columns. */
import { type Board, type Column, formatValue, type Row, type Trait } from "../model.ts";
import { TRAITS } from "./facets.ts";
import { ellipsis, modeLabel, widthOf, wrap } from "./layout.ts";
import { type BoardState, openRows, rowsFor, selectedIndex } from "./state.ts";
import { cell, type Hit, type Line, type Part, pad, swatch } from "./text.ts";
import { metricsOf } from "./views.ts";

export const MARK_LIMIT = 6;
/** Mark the selected row, or take its mark away. */
export function toggleMark(state: BoardState): { state?: BoardState; notice?: string } {
  const rows = rowsFor(state);
  const row = rows[selectedIndex(state, rows)];
  if (!row) return {};
  const marks = state.marked ?? [];
  const next = marks.includes(row.id) ? marks.filter((id) => id !== row.id) : [...marks, row.id];
  if (next.length > MARK_LIMIT)
    return { notice: `Only ${MARK_LIMIT} rows can be compared. C clears the marks` };
  return { state: { ...state, marked: next.length ? next : undefined, selectedId: row.id } };
}

export interface Comparison {
  /** In the order of the columns. The first is the one that the differences start from. */
  rows: Row[];
  /** Marked rows that the open category lacks. */
  missing: number;
}
/**
 * The marked rows, also those that a filter hides. With one mark or none, the selected row
 * compares with the marked one or the first. A string says why there is nothing to compare.
 */
export function comparedRows(state: BoardState): Comparison | string {
  const marks = state.marked ?? [];
  const byId = new Map(openRows(state).map((row) => [row.id, row]));
  if (marks.length > 1) {
    const rows = marks.flatMap((id) => byId.get(id) ?? []);
    if (rows.length > 1) return { rows, missing: marks.length - rows.length };
    const count = `${rows.length} marked ${rows.length === 1 ? "row is" : "rows are"}`;
    return `Only ${count} in this category: mark another with Space`;
  }
  const listed = rowsFor(state);
  const selected = listed[selectedIndex(state, listed)];
  const mark = byId.get(marks[0] ?? "");
  const base = mark && mark.id !== selected?.id ? mark : listed[0];
  if (base && selected && base.id !== selected.id) return { rows: [base, selected], missing: 0 };
  return mark
    ? "Mark a second row with Space, or select another one"
    : "Mark rows with Space, or select another row than the first";
}

/** One value of a metric line. */
interface Cell {
  value: string;
  best: boolean;
  diff: string;
}
/** Best values and differences to the first row. A shown tie is a tie. */
function metricCells(column: Column, rows: Row[]): Cell[] {
  const values = rows.map((row) => row.metrics[column.key]);
  const show = (value: number | null | undefined) => formatValue(value, column.format);
  // An interval is the error of another metric, and days have no amount to compare.
  const ordered = column.format !== "interval" && column.format !== "day";
  const known = values.flatMap((value) => (value == null ? [] : [value]));
  const best = column.ascending ? Math.min(...known) : Math.max(...known);
  const marked =
    ordered &&
    column.ascending !== undefined &&
    known.length > 1 &&
    new Set(known.map(show)).size > 1;
  const base = values[0];
  return values.map((value, i) => {
    const diff =
      !i || !ordered || value == null || base == null
        ? ""
        : show(value) === show(base)
          ? "="
          : `${value > base ? "+" : "-"}${show(Math.abs(value - base))}`;
    return {
      value: show(value),
      best: marked && value != null && show(value) === show(best),
      diff,
    };
  });
}

interface Fact {
  label: string;
  values: string[];
}
/** What the source says about each row, beside its metrics. */
function factsOf(board: Board, rows: Row[], columns: Column[]): Fact[] {
  const traits = (trait: Trait) => rows.map((row) => row.traits?.[trait]?.join(", ") ?? "-");
  const creators = traits("creator");
  const providers = rows.map((row) => row.provider);
  const named = creators.some((value) => value !== "-");
  const labels = [...new Set(rows.flatMap((row) => Object.keys(row.fields)))].filter(
    (label) =>
      !/URL$/i.test(label) &&
      label !== "Full name" &&
      !columns.some((column) => label === (column.short ?? column.label)),
  );
  const facts: Fact[] = [
    ...(named ? [{ label: "Creator", values: creators }] : []),
    // Without a creator trait the provider is the creator, except on a board of hosts.
    ...(!named || providers.some((provider, i) => provider !== creators[i])
      ? [{ label: named || board.hideProvider ? "Provider" : "Creator", values: providers }]
      : []),
    { label: "Mode", values: rows.map((row) => modeLabel(row.mode) || "-") },
    ...labels.map((label) => ({ label, values: rows.map((row) => row.fields[label] ?? "-") })),
    ...(Object.keys(TRAITS) as Trait[])
      .filter((trait) => trait !== "creator" && !labels.includes(TRAITS[trait]))
      .map((trait) => ({ label: TRAITS[trait], values: traits(trait) })),
  ];
  return facts.filter((fact) => fact.values.some((value) => value !== "-" && value !== ""));
}

export interface CompareView {
  /** Names of the models, which stay while the body scrolls. */
  head: Line[];
  body: Line[];
  /** Targets in `head`. */
  hits: Hit[];
  /** The last position of the columns after the first one. */
  maxFrom: number;
}
/** Model columns past the first scroll with `from`, when they do not all fit in `width`. */
export function compareView(
  board: Board,
  rows: Row[],
  width: number,
  from: number,
  height = 24,
): CompareView {
  const columns = metricsOf(board, rows);
  const metrics = columns.map((column) => metricCells(column, rows));
  const facts = factsOf(board, rows, columns);
  const valueWidth = Math.max(1, ...metrics.flat().map((item) => widthOf(item.value)));
  const diffWidth = Math.max(0, ...metrics.flat().map((item) => widthOf(item.diff)));
  // A column holds a value with its mark, and the difference beside it or on the next line.
  // It is at least as wide as a date.
  const base = Math.max(valueWidth + 2, 10);
  const beside = Math.max(base, valueWidth + 3 + diffWidth);
  const inline = 10 + 1 + base + 1 + beside <= width;
  const other = inline ? beside : Math.max(base, diffWidth);
  const others = rows.length - 1;
  const room = width - base - other - 2;
  const longest = (names: string[]) =>
    Math.max(0, ...names.map(widthOf), ...facts.map((fact) => widthOf(fact.label))) + 1;
  const full = columns.map((column) => column.detail ?? column.label);
  // Short names take over when the full ones would be cut.
  const titles =
    longest(full) > room ? columns.map((column) => column.short ?? column.label) : full;
  const label = Math.max(8, Math.min(longest(titles), room));
  const fits = Math.max(1, Math.min(others, Math.floor((width - label - base - 1) / (other + 1))));
  const grow = Math.max(
    0,
    Math.floor((width - label - (base + 1) - fits * (other + 1)) / (fits + 1)),
  );
  // Room that is left goes to the names of the models.
  const firstWidth = Math.min(base + grow, Math.max(base, 24));
  const otherWidth = Math.min(other + grow, Math.max(other, 24));
  const maxFrom = others - fits;
  const start = Math.max(0, Math.min(maxFrom, from));
  const shown = [0, ...Array.from({ length: fits }, (_, i) => 1 + start + i)];
  const widthAt = (at: number) => (at ? otherWidth : firstWidth);
  const row = (name: Part[], parts: (at: number, i: number) => Line): Line => [
    ...pad(name, label),
    ...shown.flatMap((at, i): Line => [{ text: " " }, ...pad(parts(at, i), widthAt(i))]),
  ];

  const nameLines = height > 10 ? 3 : height > 6 ? 2 : 1;
  const names = shown.map((at, i) => {
    const model = rows[at];
    const mode = modeLabel(model?.mode);
    const text = `${model?.model ?? model?.name ?? ""}${mode ? ` ${mode}` : ""}`;
    const lines = wrap(text, widthAt(i));
    if (lines.length > nameLines)
      lines[nameLines - 1] = ellipsis(lines.slice(nameLines - 1).join(" "), widthAt(i));
    return lines.slice(0, nameLines);
  });
  const range = fits > 1 ? `${start + 2}–${start + fits + 1}` : `${start + 2}`;
  const paging = `‹ ${range}/${rows.length} ›`;
  const corner = widthOf(paging) <= label ? paging : `‹${range}/${rows.length}›`;
  const notes = [...(maxFrom ? [corner] : []), "★ best", ...(diffWidth ? ["± vs 1st"] : [])];
  const height2 = Math.max(
    ...names.map((lines) => lines.length),
    Math.min(nameLines, notes.length),
  );
  const head: Line[] = Array.from({ length: height2 }, (_, y) =>
    row([{ text: notes[y] ?? "", color: "muted" }], (at, i) => {
      const model = rows[at];
      return [
        { text: names[i]?.[y] ?? "", color: (model && swatch(model)) ?? "strong", bold: true },
      ];
    }),
  );
  if (height > 6) head.push([{ text: "─".repeat(width), color: "rule" }]);
  const hits: Hit[] = maxFrom
    ? [
        { x: 0, y: 0, width: 1, action: { type: "page", delta: -1 } },
        { x: widthOf(corner) - 1, y: 0, width: 1, action: { type: "page", delta: 1 } },
      ]
    : [];

  const value = (item: Cell | undefined, first: boolean): Line => {
    if (!item) return [];
    const mark = item.best ? " ★" : "  ";
    return [
      {
        text: `${" ".repeat(Math.max(0, valueWidth - widthOf(item.value)))}${item.value}`,
        color: item.value === "-" ? "muted" : item.best ? "strong" : "text",
        bold: item.best,
      },
      { text: mark, color: "strong", bold: true },
      { text: inline && !first && item.diff ? ` ${item.diff}` : "", color: "muted" },
    ];
  };
  const body: Line[] = columns.flatMap((_, m): Line[] => {
    const name: Part[] = [cell(titles[m] ?? "", label, { color: "muted" })];
    const line = row(name, (at, i) => value(metrics[m]?.[at], !i));
    if (inline) return [line];
    return [
      line,
      row([], (at, i) => [{ text: i ? (metrics[m]?.[at]?.diff ?? "") : "", color: "muted" }]),
    ];
  });
  if (facts.length) body.push([], [{ text: "FACTS", color: "muted", bold: true }]);
  for (const fact of facts) {
    const texts = shown.map((at, i) => wrap(fact.values[at] ?? "-", widthAt(i)));
    const height = Math.max(...texts.map((lines) => lines.length));
    for (let y = 0; y < height; y++)
      body.push(
        row([cell(y ? "" : fact.label, label, { color: "muted" })], (_, i) => [
          { text: texts[i]?.[y] ?? "", color: texts[i]?.[0] === "-" ? "muted" : "text" },
        ]),
      );
  }
  return { head, body, hits, maxFrom };
}
