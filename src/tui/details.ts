import { type Board, type Column, formatValue, metricOf, type Row, type Trait } from "../model.ts";
import { statusLabel, statusTone } from "./calendar.ts";
import { TRAITS } from "./facets.ts";
import { helpSections } from "./help.ts";
import { ellipsis, fit, modeLabel, widthOf, wrap, wrapUrl } from "./layout.ts";
import { type BoardState, metricRank, poolRows, sameModel } from "./state.ts";
import { cell, type Line, type Part, swatch } from "./text.ts";

type Style = Omit<Part, "text">;
const styled = (texts: string[], style: Style): Line[] => texts.map((text) => [{ ...style, text }]);
const title = (text: string, width: number) =>
  styled(wrap(text, width), { color: "strong", bold: true });
const heading = (text: string): Line => [{ text: text.toUpperCase(), color: "muted", bold: true }];
const join = (...values: (string | undefined)[]) =>
  values.filter((value) => value && value !== "-").join(" · ");

/** Label and value lines. A long value wraps under its own column. */
function pairs(items: [string, string, Style?][], width: number): Line[] {
  const labelWidth = Math.min(17, Math.max(8, ...items.map(([label]) => widthOf(label) + 2)));
  const stacked = width - labelWidth < 12;
  return items.flatMap(([label, value, style]): Line[] => {
    const text: Style = { color: value === "-" ? "muted" : "text", ...style };
    if (stacked)
      return [[{ text: label, color: "muted" }], ...styled(wrap(`${value}`, width), text)];
    return wrap(value, width - labelWidth).map((line, i) => [
      { text: fit(i ? "" : label, labelWidth), color: "muted" },
      { ...text, text: line },
    ]);
  });
}
const link = (url: string | undefined, width: number): Line[] =>
  url
    ? wrapUrl(url, width - 2).map((text, i) => [
        { text: i ? "  " : "↗ ", color: "muted" },
        { text, color: "text", underline: true },
      ])
    : [];

/**
 * Values of the table columns, and of the active metric when the table has none, with their
 * position among the rows of the board that have one.
 */
function metricLines(board: Board, state: BoardState, row: Row, width: number): Line[] {
  const rows = poolRows(state);
  const active = board.extra?.find((column) => column.key === state.sort);
  const columns = active ? [...board.columns, active] : board.columns;
  const labels = columns.map((column) => column.detail ?? column.label);
  const values = columns.map((column) => formatValue(row.metrics[column.key], column.format));
  const valueWidth = Math.max(8, ...values.map(widthOf));
  // Labels take 17 cells, or more when the line also has room for the value and its rank.
  const labelWidth = Math.min(
    Math.max(17, width - valueWidth - 12),
    Math.max(...labels.map(widthOf)) + 2,
  );
  return columns.map((column, i) => {
    const active = column.key === state.sort;
    const value = row.metrics[column.key];
    // A narrow interval does not make a model better, so it has no rank. Neither does a
    // metric without a better end.
    const ranked = column.format !== "interval" && column.ascending !== undefined;
    const rank = ranked ? metricRank(rows, row, column) : undefined;
    const position = rank ? `#${rank[0]} / ${rank[1]}` : "";
    const fits = labelWidth + valueWidth + 2 + position.length <= width;
    return [
      { text: fit(ellipsis(labels[i] ?? "", labelWidth - 1), labelWidth), color: "muted" },
      cell(
        values[i] ?? "-",
        valueWidth,
        { color: value == null ? "muted" : active ? "strong" : "text", bold: active },
        true,
      ),
      { text: fits ? `  ${position}` : "", color: "muted" },
    ];
  });
}

/** Every reasoning mode of the row's model, from the highest effort down. */
function modeLines(board: Board, state: BoardState, row: Row, width: number): Line[] {
  const rows = sameModel(state, row);
  if (rows.length < 2) return [];
  const nameWidth = Math.max(5, ...rows.map((item) => widthOf(modeLabel(item.mode) || "-"))) + 1;
  const columns: Column[] = [];
  let room = width - nameWidth;
  for (const column of board.columns) {
    // Skip a metric that no mode has.
    if (rows.every((item) => item.metrics[column.key] == null)) continue;
    if (room < column.width + 1) break;
    columns.push(column);
    room -= column.width + 1;
  }
  const header: Line = [
    cell("MODES", nameWidth, { color: "muted", bold: true }),
    ...columns.map((column) =>
      cell(column.short ?? column.label, column.width + 1, { color: "muted" }, true),
    ),
  ];
  return [
    header,
    ...rows.map((item): Line => {
      const current = item.id === row.id;
      const style: Style = { color: current ? "strong" : "text", bold: current };
      return [
        cell(modeLabel(item.mode) || "-", nameWidth, style),
        ...columns.map((column) => {
          const value = item.metrics[column.key];
          return cell(
            formatValue(value, column.format),
            column.width + 1,
            value == null ? { color: "muted" } : style,
            true,
          );
        }),
      ];
    }),
  ];
}

/** Parts of each total of the row, with their share of it. Values of columns show above. */
function stackSections(board: Board, row: Row, width: number): [string[], Line[][]] {
  const shown: string[] = [];
  const sections = (board.stacks ?? []).flatMap((group): Line[][] => {
    const parts = group.parts.flatMap(({ key, label }) => {
      const value = row.metrics[key];
      const column = metricOf(board, key);
      return value == null || !column ? [] : [{ key, label, value, column }];
    });
    if (!parts.length) return [];
    const isColumn = (key: string) => board.columns.some((column) => column.key === key);
    const total = group.total ? row.metrics[group.total] : undefined;
    const whole = total ?? parts.reduce((sum, part) => sum + part.value, 0);
    const format = metricOf(board, group.total ?? "")?.format;
    const head =
      group.total && total != null && format && !isColumn(group.total)
        ? formatValue(total, format)
        : "";
    if (head && group.total) shown.push(group.total);
    const values = parts.map((part) =>
      isColumn(part.key) ? "" : formatValue(part.value, part.column.format),
    );
    const valueWidth = Math.max(0, ...values.map(widthOf), widthOf(head));
    const labelWidth = Math.min(
      Math.max(...parts.map((part) => widthOf(part.label))) + 2,
      width - valueWidth - 6,
    );
    const title = cell(group.label.toUpperCase(), head ? width - widthOf(head) - 1 : width, {
      color: "muted",
      bold: true,
    });
    return [
      [
        head ? [title, { text: ` ${head}`, color: "text" }] : [title],
        ...parts.map((part, i): Line => {
          shown.push(part.key);
          const share = whole ? `${Math.round((part.value / whole) * 100)}%` : "-";
          return [
            cell(part.label, labelWidth, { color: "muted" }),
            cell(values[i] ?? "", valueWidth, { color: "text" }, true),
            cell(share, 6, { color: "muted" }, true),
          ];
        }),
      ],
    ];
  });
  return [shown, sections];
}
/** Median, quartiles and ends of each repeated measurement of the row. */
function spreadPairs(board: Board, row: Row): [string[], [string, string][]] {
  const shown: string[] = [];
  const items = (board.ranges ?? []).flatMap((range): [string, string][] => {
    const format = metricOf(board, range.keys[2])?.format;
    const values = range.keys.map((key) => row.metrics[key]);
    if (!format || values.some((value) => value == null)) return [];
    shown.push(...range.keys);
    const [low, q1, median, q3, high] = values.map((value) => formatValue(value, format));
    return [[range.label, `${median} (${q1}–${q3}), ${low}–${high}`]];
  });
  return [shown, items];
}
/** Sections of the metrics that the table does not show, and of the traits. */
function extraSections(board: Board, state: BoardState, row: Row, width: number) {
  const [parts, stacks] = stackSections(board, row, width);
  const [spread, ranges] = spreadPairs(board, row);
  const shown = new Set([...parts, ...spread, state.sort]);
  const more = (board.extra ?? []).flatMap((column): [string, string][] => {
    const value = row.metrics[column.key];
    if (value == null || shown.has(column.key)) return [];
    if ((column.short ?? column.label) in row.fields) return [];
    return [[column.detail ?? column.label, formatValue(value, column.format)]];
  });
  const titled = (name: string, items: [string, string][]) =>
    items.length ? [heading(name), ...pairs(items, width)] : [];
  return [...stacks, titled("Spread", ranges), titled("More metrics", more)];
}
/** Traits that the other sections do not say. */
function traitSection(row: Row, width: number): Line[] {
  const items = (Object.keys(TRAITS) as Trait[]).flatMap((trait): [string, string][] => {
    const value = row.traits?.[trait]?.join(", ");
    if (!value || TRAITS[trait] in row.fields) return [];
    return trait === "creator" && value === row.provider ? [] : [[TRAITS[trait], value]];
  });
  return items.length ? [heading("Traits"), ...pairs(items, width)] : [];
}

/** Join sections with one empty line between them. */
const stack = (...sections: Line[][]): Line[] =>
  sections.filter((lines) => lines.length).flatMap((lines, i) => (i ? [[], ...lines] : lines));

const PRICE_SUFFIX = " /M";
function rankingDetails(board: Board, state: BoardState, row: Row, width: number): Line[] {
  const { Released, ...rest } = row.fields;
  const fields = Object.entries(rest);
  const prices = fields.filter(([label]) => label.endsWith(PRICE_SUFFIX));
  const others = fields.filter(([label]) => !label.endsWith(PRICE_SUFFIX));
  // The shown name can leave out source wording, such as a default fallback.
  const shown = row.mode ? `${row.model} [${row.mode}]` : (row.model ?? row.name);
  const modes = modeLines(board, state, row, width);
  const metrics = [heading("Metrics"), ...metricLines(board, state, row, width)];
  const mark = state.marked?.includes(row.id) ? "◆ marked" : "";
  const facts: Line[] = wrap(
    join(row.provider, modeLabel(row.mode), Released, mark),
    width - (row.color ? 2 : 0),
  ).map((text, i) => [
    ...(row.color ? [{ text: i ? "  " : "▪ ", color: swatch(row) }] : []),
    { text, color: "muted" as const },
  ]);
  const superseded = row.deprecated
    ? styled(wrap("Deprecated: the source marks it as superseded", width), { color: "warn" })
    : [];
  return stack(
    [...title(row.model ?? row.name, width), ...facts, ...superseded],
    metrics,
    prices.length
      ? [
          heading("Price / M tokens"),
          ...pairs(
            prices.map(([label, value]) => [label.slice(0, -PRICE_SUFFIX.length), value]),
            width,
          ),
        ]
      : [],
    modes,
    ...extraSections(board, state, row, width),
    pairs(
      [shown, row.model].includes(row.name) ? others : [...others, ["Full name", row.name]],
      width,
    ),
    traitSection(row, width),
    link(row.url, width),
  );
}

function feedDetails(board: Board, row: Row, width: number): Line[] {
  const counts = board.columns
    .slice(1)
    .filter((column) => column.format === "number")
    .map((column): [string, string] => [
      column.label,
      formatValue(row.metrics[column.key], column.format),
    ]);
  const time = board.columns.find((column) => column.format === "date");
  const date = time ? formatValue(row.metrics[time.key], "date") : "-";
  const fields = Object.entries(row.fields).filter(
    ([label, value]) => !(label.endsWith("URL") && (value === row.url || value === "-")),
  );
  const stage = row.fields.Stage;
  return stack(
    [
      ...title(row.name, width),
      ...styled(
        wrap(
          join(row.provider, row.fields["Report date"], date === "-" ? "" : `${date} UTC`),
          width,
        ),
        { color: "muted" },
      ),
      ...(stage ? styled(wrap(stage, width), { color: statusTone(stage) }) : []),
    ],
    row.summary ? styled(wrap(row.summary, width), { color: "text" }) : [],
    link(row.url, width),
    pairs([...counts, ...fields.filter(([label]) => label !== "Stage")], width),
  );
}

function eventDetails(row: Row, width: number): Line[] {
  const { Status = "unknown", Expected = "-", ...fields } = row.fields;
  const status: Part = { text: statusLabel(Status), color: statusTone(Status) };
  const expected = Expected === "-" ? "" : `expected ${Expected}`;
  const inline = widthOf(`${status.text} · ${expected}`) <= width;
  return stack(
    [
      ...title(join(row.event?.day, row.name), width),
      ...(inline
        ? [[status, { text: expected && ` · ${expected}`, color: "muted" as const }]]
        : styled(wrap(status.text, width), { color: status.color })),
      ...(expected && !inline ? styled(wrap(expected, width), { color: "muted" }) : []),
    ],
    row.summary ? styled(wrap(row.summary, width), { color: "text" }) : [],
    link(row.url, width),
    pairs(Object.entries(fields), width),
  );
}

export function detailLines(board: Board, state: BoardState, row: Row, width: number): Line[] {
  if (board.layout === "ranking") return rankingDetails(board, state, row, width);
  return board.layout === "feed" ? feedDetails(board, row, width) : eventDetails(row, width);
}

export function helpLines(board: Board, width: number, state: BoardState): Line[] {
  const keyWidth = 15;
  return stack(
    ...helpSections(board, state).map((section) => [
      ...title(section.title, width),
      ...(section.keys ?? []).flatMap(([key, action]): Line[] =>
        width - keyWidth < 16
          ? [
              [{ text: key, color: "strong" }],
              ...wrap(action, width - 2).map(
                (text): Line => [{ text: `  ${text}`, color: "text" }],
              ),
            ]
          : wrap(action, width - keyWidth).map((text, i) => [
              { text: fit(i ? "" : key, keyWidth), color: "strong" },
              { text, color: "text" },
            ]),
      ),
      ...(section.notes ?? []).flatMap((note) => styled(wrap(note, width), { color: "muted" })),
    ]),
  );
}
