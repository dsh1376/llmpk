/**
 * A ranking board with every feature of the contract, for tests. Call `addLab` before the
 * tests and the returned function after them: the board joins the directory in between.
 */
import { DIRECTORY } from "../../src/directory.ts";
import { type Board, type BoardId, col, type Row, type Slice } from "../../src/model.ts";
import { CHARTS, type Charts } from "../../src/tui/boardview.ts";
import { type BoardState, initialState } from "../../src/tui/state.ts";

export const LAB_ID: BoardId = "aa/test-lab";
export const LAB: Board = {
  id: LAB_ID,
  group: "Models",
  label: "Test Lab",
  short: "AA",
  source: "artificialanalysis.ai",
  url: "https://artificialanalysis.ai/test-lab",
  description: "Injected board",
  layout: "ranking",
  views: ["table", "chart"],
  item: "row",
  nameLabel: "Model",
  variants: true,
  columns: [
    col("intelligence", "Intelligence", "number", false, 7, { short: "Intel" }),
    col("price", "$/M", "money", true, 7, { detail: "Price /M" }),
    col("speed", "t/s", "number", false, 7, { detail: "Speed t/s" }),
  ],
  extra: [
    col("firstToken", "First token", "duration", true, 7, { short: "TTFT" }),
    col("cost", "Cost per task", "money", true, 9, { short: "Cost" }),
    col("costInput", "Input cost", "money", true, 9, { short: "In cost" }),
    col("costOutput", "Output cost", "money", true, 9, { short: "Out cost" }),
    col("p5", "Speed p5"),
    col("p25", "Speed p25"),
    col("p50", "Speed median"),
    col("p75", "Speed p75"),
    col("p95", "Speed p95"),
    col("unused", "Unused"),
  ],
  axes: ["price", "firstToken", "speed"],
  stacks: [
    {
      key: "cost",
      label: "Cost per task",
      total: "cost",
      parts: [
        { key: "costInput", label: "Input" },
        { key: "costOutput", label: "Output" },
      ],
    },
    { key: "speed", label: "Speed parts", parts: [{ key: "p5", label: "Low" }] },
    { key: "empty", label: "No data", parts: [{ key: "unused", label: "Unused" }] },
  ],
  ranges: [
    { key: "speed", label: "Output speed", keys: ["p5", "p25", "p50", "p75", "p95"] },
    {
      key: "cost",
      label: "Task cost",
      keys: ["costOutput", "costOutput", "costInput", "cost", "cost"],
    },
  ],
};

export const addLab = (): (() => void) => {
  DIRECTORY.push(LAB);
  return () => {
    DIRECTORY.splice(DIRECTORY.indexOf(LAB), 1);
  };
};

interface Spec {
  id: string;
  name: string;
  creator: string;
  mode?: string;
  order?: number;
  open?: boolean;
  size?: string;
  input?: string[];
  intelligence: number;
  price: number | null;
  speed?: number;
  firstToken?: number;
  cost?: number;
}
export function labRow(spec: Spec): Row {
  const { id, name, creator, mode, order, open = false, size = "Large" } = spec;
  const speed = spec.speed ?? 100;
  const cost = spec.cost ?? 4;
  return {
    id,
    name: mode ? `${name} (${mode})` : name,
    model: name,
    mode: mode ?? "",
    modeOrder: order,
    provider: creator,
    color: "#336699",
    url: `https://artificialanalysis.ai/models/${id}`,
    traits: {
      creator: [creator],
      weights: [open ? "Open" : "Closed"],
      size: [size],
      input: spec.input ?? ["text"],
    },
    metrics: {
      intelligence: spec.intelligence,
      price: spec.price,
      speed,
      firstToken: spec.firstToken ?? 2,
      cost,
      costInput: cost * 0.75,
      costOutput: cost * 0.25,
      p5: speed - 20,
      p25: speed - 10,
      p50: speed,
      p75: speed + 10,
      p95: speed + 20,
      unused: null,
    },
    fields: { Released: "2026-09-01", Weights: open ? "Open" : "Closed" },
  };
}

/** Two modes of Atlas, and one model each of two more creators. */
export const LAB_ROWS: Row[] = [
  labRow({
    id: "atlas-max",
    name: "Atlas",
    creator: "Acme",
    mode: "max",
    order: 60,
    intelligence: 60,
    price: 9,
    speed: 80,
    firstToken: 3,
    cost: 8,
    input: ["text", "image"],
  }),
  labRow({
    id: "atlas-low",
    name: "Atlas",
    creator: "Acme",
    mode: "low",
    order: 20,
    intelligence: 40,
    price: 1,
    speed: 200,
    firstToken: 1,
    cost: 2,
  }),
  labRow({
    id: "bravo",
    name: "Bravo",
    creator: "Borealis",
    open: true,
    size: "Small",
    intelligence: 50,
    price: 2,
    speed: 150,
    cost: 4,
  }),
  labRow({
    id: "cedar",
    name: "Cedar",
    creator: "Cirrus",
    open: true,
    intelligence: 45,
    price: null,
    speed: 120,
    cost: 3,
  }),
  labRow({
    id: "delta",
    name: "Delta",
    creator: "Acme",
    size: "Small",
    intelligence: 30,
    price: 4,
    speed: 90,
    cost: 1,
  }),
];

export const SLICES: Slice[] = [
  {
    key: "news",
    label: "News",
    rows: [
      labRow({ id: "bravo", name: "Bravo", creator: "Borealis", intelligence: 70, price: 2 }),
      labRow({ id: "cedar", name: "Cedar", creator: "Cirrus", intelligence: 65, price: 3 }),
    ],
  },
  { key: "story", label: "Stories", rows: [] },
];

export const labState = (change: Partial<BoardState> = {}): BoardState => ({
  ...initialState(LAB),
  loading: false,
  rows: LAB_ROWS,
  ...change,
});

export interface ChartCall {
  view: keyof Charts;
  state: BoardState;
  width: number;
  height: number;
}
/** The chart functions of the app, which also record what they receive. */
export function recordedCharts(calls: ChartCall[]): Charts {
  const draw =
    (view: keyof Charts): Charts["scatter"] =>
    (board, state, width, height) => {
      calls.push({ view, state, width, height });
      return CHARTS[view](board, state, width, height);
    };
  return {
    scatter: draw("scatter"),
    stack: draw("stack"),
    range: draw("range"),
    history: draw("history"),
  };
}
