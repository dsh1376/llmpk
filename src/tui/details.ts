import { type Board, type Column, formatValue, type Row } from "../model.ts";
import { statusLabel, statusTone } from "./calendar.ts";
import { helpSections } from "./help.ts";
import { fit, modeLabel, widthOf, wrap, wrapUrl } from "./layout.ts";
import { type BoardState, metricRank, sameModel } from "./state.ts";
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

/** Values with their position among the rows of the board that have one. */
function metricLines(board: Board, state: BoardState, row: Row, width: number): Line[] {
  const labels = board.columns.map((column) => column.detail ?? column.label);
  const labelWidth = Math.min(17, Math.max(...labels.map(widthOf)) + 2);
  return board.columns.map((column, i) => {
    const active = column.key === state.sort;
    const value = row.metrics[column.key];
    const rank = metricRank(state.rows, row, column);
    const position = rank ? `#${rank[0]} / ${rank[1]}` : "";
    return [
      { text: fit(labels[i] ?? "", labelWidth), color: "muted" },
      cell(
        formatValue(value, column.format),
        8,
        { color: value == null ? "muted" : active ? "strong" : "text", bold: active },
        true,
      ),
      { text: labelWidth + 10 + position.length <= width ? `  ${position}` : "", color: "muted" },
    ];
  });
}

interface ModeRow {
  mode: string;
  metrics: Row["metrics"];
  current: boolean;
}
/** Every reasoning mode of the row's model, from the highest effort down. */
function modeRows(state: BoardState, row: Row): ModeRow[] {
  if (row.modes)
    return row.modes
      .toSorted((a, b) => b.order - a.order)
      .map((item) => ({ ...item, current: item.mode === row.mode }));
  return sameModel(state, row).map((other) => ({
    mode: other.mode ?? "",
    metrics: other.metrics,
    current: other.id === row.id,
  }));
}
function modeLines(board: Board, state: BoardState, row: Row, width: number): Line[] {
  const rows = modeRows(state, row);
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
      const style: Style = { color: item.current ? "strong" : "text", bold: item.current };
      return [
        cell(modeLabel(item.mode) || "-", nameWidth, style),
        ...columns.map((column) => {
          const value = item.metrics[column.key];
          // Keep the source precision for differences and ratios between rollout modes.
          const digits = row.modes ? (column.format === "money" ? 3 : 2) : undefined;
          return cell(
            formatValue(value, column.format, digits),
            column.width + 1,
            value == null ? { color: "muted" } : style,
            true,
          );
        }),
      ];
    }),
  ];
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
  const facts: Line[] = wrap(
    join(row.provider, modeLabel(row.mode), Released),
    width - (row.color ? 2 : 0),
  ).map((text, i) => [
    ...(row.color ? [{ text: i ? "  " : "▪ ", color: swatch(row) }] : []),
    { text, color: "muted" as const },
  ]);
  return stack(
    [...title(row.model ?? row.name, width), ...facts],
    // The line chart is about the modes, so they come first there.
    ...(state.view === "chart" && board.chart?.kind === "lines" ? [modes, metrics] : [metrics]),
    prices.length
      ? [
          heading("Price / M tokens"),
          ...pairs(
            prices.map(([label, value]) => [label.slice(0, -PRICE_SUFFIX.length), value]),
            width,
          ),
        ]
      : [],
    ...(state.view === "chart" && board.chart?.kind === "lines" ? [] : [modes]),
    pairs(
      [shown, row.model].includes(row.name) ? others : [...others, ["Full name", row.name]],
      width,
    ),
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

export function helpLines(board: Board, width: number): Line[] {
  const keyWidth = 15;
  return stack(
    ...helpSections(board).map((section) => [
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
