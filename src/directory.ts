import {
  BOARDS,
  type Board,
  type Column,
  col,
  type Feed,
  type MetricPath,
  type Range,
  type Stack,
} from "./model.ts";

const SITE = "https://artificialanalysis.ai";
/** A metric column with the place of its value in the source record. */
type Source = [column: Column, path: MetricPath];
type Options = Partial<
  Pick<
    Board,
    | "variants"
    | "nameLabel"
    | "item"
    | "views"
    | "hideProvider"
    | "axes"
    | "stacks"
    | "ranges"
    | "history"
  >
> & {
  /** Metrics for charts, axes and details that the table does not show. */
  extra?: Source[];
};

const board = (
  group: string,
  id: string,
  label: string,
  description: string,
  kind: Feed["kind"],
  url: string,
  sources: Source[],
  { extra = [], ...options }: Options = {},
): Board => ({
  id: `aa/${id}`,
  group,
  label,
  short: "AA",
  source: "artificialanalysis.ai",
  url: `${SITE}${url}`,
  description,
  layout: "ranking",
  views: ["table", "chart"],
  item: "row",
  nameLabel: "Model",
  columns: sources.map(([column]) => column),
  extra: extra.map(([column]) => column),
  feed: {
    kind,
    metrics: Object.fromEntries([...sources, ...extra].map(([column, path]) => [column.key, path])),
  },
  ...options,
});

// A key must mean the same direction on every board, because best modes depend on it.
const percent = (key: string, label: string, path: string, short?: string): Source => [
  col(key, label, "percent", false, 8, { short }),
  path,
];
const lowPercent = (key: string, label: string, path: string, short?: string): Source => [
  col(key, label, "percent", true, 8, { short }),
  path,
];
const points = (key: string, label: string, path: string, short?: string): Source => [
  col(key, label, "number", false, 8, { short }),
  path,
];
const elo = (path = "score", key = "elo", label = "Elo"): Source => [
  col(key, label, "elo", false, 7),
  path,
];
const interval = (lower: string, upper: string): Source => [
  col("interval", "95% interval", "interval", true, 6, { short: "95%" }),
  [lower, upper],
];
const money = (
  key: string,
  label: string,
  path: string,
  short: string,
  detail?: string,
): Source => [col(key, label, "money", true, 9, { short, detail }), path];
const seconds = (key: string, label: string, path: string, short: string): Source => [
  col(key, label, "duration", true, 7, { short }),
  path,
];
const RUN: Source[] = [
  money("runCost", "Run cost", "evalCost.total", "Run $"),
  seconds("time", "Time / task", "evalTimePerTask", "Time"),
  [
    col("tokens", "Output tokens", "tokens", true, 8, { short: "Out tok" }),
    "tokenCounts.outputTokens",
  ],
];
const SCORE = percent("score", "Score", "score");
const RELEASED: Source = [
  col("released", "Release date", "day", null, 10, { short: "Released" }),
  "released",
];
const PARAMETERS: Source = [
  col("parameters", "Parameters (billions)", "number", null, 8, { short: "Params" }),
  "parameters",
];
/** The Intelligence Index of a model, on boards that rank by another metric. */
const INDEX = points("intelligence", "Intelligence Index", "intelligenceIndex", "Intel");
const HEALTH = [SCORE, percent("rawScore", "Raw score", "rawScore", "Raw"), ...RUN];
const tokenCount = (
  key: string,
  label: string,
  path: string,
  short: string,
  ascending: boolean | null = true,
): Source => [col(key, label, "tokens", ascending, 8, { short }), path];
/** Tokens and cost of a whole run, by part, and the compute proxy. */
const RUN_PARTS: Source[] = [
  tokenCount("inputTokens", "Input tokens", "tokenCounts.inputTokens", "In tok", null),
  tokenCount("reasoningTokens", "Reasoning tokens", "tokenCounts.reasoningTokens", "Reas tok"),
  tokenCount("answerTokens", "Answer tokens", "tokenCounts.answerTokens", "Ans tok"),
  money("inputCost", "Input cost", "evalCost.nonCacheInput", "In $"),
  money("cacheReadCost", "Cache hit cost", "evalCost.cacheRead", "Hit $"),
  money("cacheWriteCost", "Cache write cost", "evalCost.cacheWrite", "Write $"),
  money("reasoningCost", "Reasoning cost", "evalCost.reasoning", "Reas $"),
  money("answerCost", "Answer cost", "evalCost.answer", "Ans $"),
  [col("compute", "Compute proxy", "number", true, 9, { short: "Compute" }), "evalComputeProxy"],
];
const costStack = (total: string): Stack => ({
  key: "cost",
  label: "Cost by token type",
  total,
  parts: [
    { key: "inputCost", label: "Input" },
    { key: "cacheReadCost", label: "Cache hit" },
    { key: "cacheWriteCost", label: "Cache write" },
    { key: "reasoningCost", label: "Reasoning" },
    { key: "answerCost", label: "Answer" },
  ],
});
const tokenStack = (total: string): Stack => ({
  key: "tokens",
  label: "Output tokens",
  total,
  parts: [
    { key: "reasoningTokens", label: "Reasoning" },
    { key: "answerTokens", label: "Answer" },
  ],
});
/** X axes of the scatter charts of most evaluation pages. */
const RUN_AXES = ["runCost", "time", "tokens", "released"];
/** One metric for each member of a group, such as a score in each domain. */
const each = (
  prefix: string,
  format: "number" | "percent" | "elo" | "money" | "tokens" | "ratio",
  path: (member: string) => string,
  members: Record<string, string>,
  ascending: boolean | null = format === "money",
): Source[] =>
  Object.entries(members).map(([member, label]) => [
    col(
      prefix + member.charAt(0).toUpperCase() + member.slice(1).replace(/\W/g, ""),
      label,
      format,
      ascending,
      8,
    ),
    path(member),
  ]);
/** Labels of group members, each with the name of the metric. */
const labels = (members: Record<string, string>, label: (name: string) => string) =>
  Object.fromEntries(Object.entries(members).map(([member, name]) => [member, label(name)]));
/** A stack of the metrics that `each` made, with the member names as part labels. */
const stackOf = (
  key: string,
  label: string,
  sources: Source[],
  members: Record<string, string>,
  total?: string,
): Stack => {
  const names = Object.values(members);
  return {
    key,
    label,
    total,
    parts: sources.map(([column], i) => ({ key: column.key, label: names[i] ?? column.label })),
  };
};
const ACTIVE: Source = [
  col("activeParameters", "Active parameters (billions)", "number", null, 8, { short: "Active" }),
  "activeParams",
];
const turns = (path: string): Source => [
  col("turns", "Turns / task", "number", null, 7, { short: "Turns" }),
  path,
];
const PERCENTILES = [5, 25, 50, 75, 95];
/** A range of the values at these percentiles, with metrics such as `costP50`. */
const percentileRange = (key: string, label: string): Range => ({
  key,
  label,
  keys: PERCENTILES.map((at) => `${key}P${at}`) as Range["keys"],
});
const spread = (
  key: string,
  label: string,
  format: "money" | "tokens",
  root: string,
  ascending: boolean | null,
): Source[] =>
  PERCENTILES.map((at) => [
    col(`${key}P${at}`, `${label}, ${at}th percentile`, format, ascending, 8, { short: `p${at}` }),
    `${root}.p${String(at).padStart(2, "0")}`,
  ]);
/** Turns of the tasks at these percentiles. */
const turnSpread = (root: string): Source[] =>
  PERCENTILES.map((at) => [
    col(`turnsP${at}`, `Turns / task, ${at}th percentile`, "number", null, 8, { short: `p${at}` }),
    `${root}.p${at}`,
  ]);
const TURN_RANGE = percentileRange("turns", "Turns per task");
const toolsPerTurn = (path = "toolsPerTurn"): Source => [
  col("toolsPerTurn", "Tool calls / turn", "ratio", null, 7, { short: "Per turn" }),
  path,
];
/** Tool calls in a task by kind, and their stack. */
const toolUse = (label: string, members: Record<string, string>) => {
  const extra = each(
    "tool",
    "number",
    (member) => `toolsPerTask.${member}`,
    labels(members, (name) => `${name} calls / task`),
    null,
  );
  return { extra, stack: stackOf("tools", label, extra, members) };
};

/** Tokens and cost of one task, by part. */
const taskParts = (cost: string): Source[] => [
  tokenCount("reasoningTokens", "Reasoning tokens / task", "outputTokensPerTask.reasoning", "Reas"),
  tokenCount("answerTokens", "Answer tokens / task", "outputTokensPerTask.answer", "Answer"),
  money("inputCost", "Input cost / task", `${cost}.nonCacheInput`, "In $"),
  money("cacheReadCost", "Cache hit cost / task", `${cost}.cacheRead`, "Hit $"),
  money("cacheWriteCost", "Cache write cost / task", `${cost}.cacheWrite`, "Write $"),
  money("reasoningCost", "Reasoning cost / task", `${cost}.reasoning`, "Reas $"),
  money("answerCost", "Answer cost / task", `${cost}.answer`, "Ans $"),
];
const TASK_PARTS: Source[] = [
  ...taskParts("costPerTask.cost"),
  money("runCost", "Run cost", "evalCost.total", "Run $"),
  [col("compute", "Compute proxy", "number", true, 9, { short: "Compute" }), "evalComputeProxy"],
];
/** The evaluations of the Intelligence Index. */
const BY_EVALUATION = {
  "aa-briefcase": "AA-Briefcase",
  "automationbench-aa": "AutomationBench-AA",
  "terminalbench-4-1": "Terminal-Bench 4.1",
  "frontiercode-2-0": "FrontierCode-AA 2.0",
  omniscience: "AA-Omniscience",
  "gdp-pdf": "GDP.pdf",
  "hle-diamond": "HLE-Diamond",
  frontierphysics: "FrontierPhysics",
  "terminal-bench-science": "Terminal-Bench-Science",
};
const EVALUATION_COSTS = each(
  "costOf",
  "money",
  (slug) => `costByEvaluation.${slug}`,
  labels(BY_EVALUATION, (name) => `Cost / task, ${name}`),
);
const CYBER = {
  "cwe-bench-aa": "CWE",
  "deepsecbench-aa": "Deepsec",
  "cybergym-e2e-aa": "Gym",
};
const BRIEFCASE_TOOLS = toolUse("Tool invocations per task", {
  explore: "Explore",
  viewImage: "View image",
  read: "Read",
  compute: "Compute",
  write: "Write",
  other: "Other",
});
const FILE_TYPES = {
  xlsx: "Excel",
  pptx: "PowerPoint",
  pdf: "PDF",
  docx: "Word",
  other: "other files",
};
const FILE_TOKENS = each(
  "tokens",
  "tokens",
  (type) => `tokensByFileType.${type}.total`,
  labels(FILE_TYPES, (name) => `Tokens, ${name}`),
  null,
);
const DOMAINS = {
  finance: "finance",
  hr: "HR",
  marketing: "marketing",
  operations: "operations",
  sales: "sales",
  support: "support",
};
const PRACTICE_AREAS = {
  tax: "Tax",
  insurance: "Insurance",
  immigration: "Immigration",
  "real-estate": "Real estate",
  "corporate-ma": "Corporate and M&A",
  "banking-finance": "Banking and finance",
  "capital-markets": "Capital markets",
  "employment-labor": "Employment and labor",
  "environmental-esg": "Environmental and ESG",
  "corporate-governance": "Corporate governance",
  "antitrust-competition": "Antitrust",
  "intellectual-property": "Intellectual property",
  "funds-asset-management": "Funds and asset management",
  "bankruptcy-restructuring": "Bankruptcy",
  "energy-natural-resources": "Energy",
  "healthcare-life-sciences": "Healthcare",
  "data-privacy-cybersecurity": "Data privacy",
  "international-trade-sanctions": "Trade and sanctions",
  "litigation-dispute-resolution": "Litigation",
  "trusts-estates-private-client": "Trusts and estates",
  "structured-finance-securitization": "Structured finance",
  "emerging-companies-venture-capital": "Venture capital",
  "white-collar-defense-investigations": "White-collar defense",
  "arbitration-international-dispute-resolution": "Arbitration",
};
const PDF_DOMAINS = {
  construction: "construction",
  engineering: "engineering",
  financeInvesting: "finance",
  hr: "HR",
  healthcare: "healthcare",
  insurance: "insurance",
  legal: "legal",
  manufacturingSupplyChains: "manufacturing",
  realEstate: "real estate",
  stemResearch: "STEM research",
};
const OPS_DOMAINS = {
  csm: "customer service",
  hr: "HR",
  itsm: "IT service",
  email: "email",
  calendar: "calendar",
  teams: "Teams",
  drive: "Drive",
  hybrid: "hybrid",
};
const SCIENCE_DOMAINS = {
  "life-sciences": "life sciences",
  "physical-sciences": "physical sciences",
  "mathematical-sciences": "mathematics",
  "engineering-sciences": "engineering",
  "earth-sciences": "earth sciences",
};
const KNOWLEDGE_DOMAINS = {
  Business: "business",
  Health: "health",
  "Humanities & Social Sciences": "humanities",
  Law: "law",
  "Science, Engineering & Mathematics": "STEM",
  "Software Engineering (SWE)": "software",
};
const SWE_LANGUAGES =
  "C R Go PHP Dart HTML Java Rust Julia Swift Kotlin Python JavaScript TypeScript".split(" ");
/** AA-Omniscience on its public and private questions. */
const QUESTION_SETS = ["public", "private"].flatMap((set) => [
  points(`${set}Net`, `Net score, ${set} set`, `totalsByQuestionSet.${set}.netScore`),
  percent(`${set}Accuracy`, `Accuracy, ${set} set`, `totalsByQuestionSet.${set}.accuracy`),
  lowPercent(
    `${set}Hallucination`,
    `Hallucination rate, ${set} set`,
    `totalsByQuestionSet.${set}.hallucinationRate`,
  ),
]);
/** The totals of AA-Omniscience v1, which had more saturated questions. */
const PREVIOUS_TOTALS: Source[] = [
  points("previousNet", "Net score, v1", "previousVersionTotals.netScore", "Net v1"),
  percent("previousAccuracy", "Accuracy, v1", "previousVersionTotals.accuracy", "Corr. v1"),
  lowPercent(
    "previousHallucination",
    "Hallucination rate, v1",
    "previousVersionTotals.hallucinationRate",
    "Hall. v1",
  ),
];
const MMLU_LANGUAGES = {
  en: "English",
  zh: "Chinese",
  hi: "Hindi",
  es: "Spanish",
  fr: "French",
  ar: "Arabic",
  bn: "Bengali",
  pt: "Portuguese",
  id: "Indonesian",
  ja: "Japanese",
  sw: "Swahili",
  de: "German",
  ko: "Korean",
  it: "Italian",
  yo: "Yoruba",
  my: "Burmese",
};
const JUDGE_AXES = {
  engagement: "engagement",
  prompt_intent: "prompt intent",
  composition: "composition",
  temporal_consistency: "temporal consistency",
  craft: "craft",
};
const RESPONSE_CHARS: Source = [
  col("responseChars", "Response length (characters)", "number", null, 8, { short: "Chars" }),
  "responseChars",
];
/** The traits of the personality bench. Its slop trait is the slop index. */
const PERSONALITY_TRAITS = {
  lexicallyVaried: "Lexically Varied",
  eloquent: "Eloquent",
  literate: "Literate",
  naturalSounding: "Natural Sounding",
  metaphorical: "Metaphorical",
  structured: "Structured",
  scannable: "Scannable",
  summarizesBottomLine: "Bottom-Line Summary",
  answerFirst: "Answer First",
  informationDense: "Information Dense",
  evidenceBased: "Evidence-Based",
  resourceSpecific: "Resource-Specific",
  providesActionableGuidance: "Actionable Guidance",
  pragmatic: "Pragmatic",
  truthful: "Truthful",
  admitsUncertainty: "Admits Uncertainty",
  disclaimsWithAssumptions: "Disclaims Assumptions",
  flagsNuances: "Flags Nuances",
  sycophantic: "Sycophantic",
  friendly: "Friendly",
  humorous: "Humorous",
  sincere: "Sincere",
  emotionallyIntelligent: "Emotionally Intelligent",
  direct: "Direct",
  confident: "Confident",
  opinionated: "Opinionated",
  constructivelyPushesBack: "Constructive Pushback",
  creative: "Creative",
  openEnded: "Open-Ended",
};
/** Percentile of each trait, as the trait leaderboards show it. Only sycophancy is a fault. */
const TRAIT_RANKS: Source[] = Object.entries(PERSONALITY_TRAITS).map(([trait, label]) => [
  col(trait, label, "number", trait === "sycophantic" || null, 8),
  `ranks.${trait}`,
]);
/** HealthBench scores by group of conversations. */
const healthSlices = (group: string, members: Record<string, string>) =>
  each(
    group,
    "percent",
    (member) => `slices.${group}.${member}`,
    labels(members, (name) => `Score, ${name}`),
  );
const VIALS_TOOLS = toolUse("Tool calls per task", {
  codeExec: "Code execution",
  viewImage: "View image",
});
const LAB_DOMAINS = [
  "Blotting",
  "Plasmid maps",
  "Phylogenetics",
  "Flow cytometry",
  "Molecular structure",
  "Protein structure/binding",
  "Cell counting/quantification",
  "Other",
];
const VERTICALS = [
  "Finance",
  "Science",
  "Business",
  "Education",
  "Healthcare",
  "Engineering",
  "Construction",
  "Software & Data",
  "Law & Government",
  "Logistics & Mapping",
];
const OUTPUT_TYPES = {
  pdf: "PDF",
  word: "Word",
  spreadsheet: "spreadsheet",
  presentation: "presentation",
  image: "image",
  text: "text",
};
const PHYSICS = [
  "Condensed Matter Physics",
  "AMO Physics",
  "Astrophysics",
  "Statistical Physics",
  "High Energy Physics",
  "Photonics & Imaging",
  "Quantum Information",
  "Chemical Physics",
  "Fluid Dynamics",
];
const CHECKS = {
  presentation: "presentation",
  modelMechanics: "model mechanics",
  operatingBuild: "operating build",
  financing: "financing",
  valuation: "valuation",
  statements: "statements",
  returns: "returns",
  scenarios: "scenarios",
};
const TASK_FAMILIES = {
  corporateDecisions: "corporate decisions",
  projectFinance: "project finance",
  creditRestructuring: "credit restructuring",
  operatingModels: "operating models",
  mergersAcquisitions: "mergers and acquisitions",
  valuationResearch: "valuation research",
  lbo: "leveraged buyouts",
};
const HARNESS_TOOLS = toolUse("Tool calls per task, by type", {
  shell: "Shell",
  search: "Search",
  read: "Read",
  write: "Write",
  viewImage: "View image",
  other: "Other",
});
const ATLAS_TOOLS = toolUse("Tool calls per task", {
  calendar: "Google Calendar",
  images: "Image views",
  chat: "Slack",
  notes: "OneNote",
  files: "Google Drive",
  email: "Outlook",
  code: "Code",
});

/** Evaluation pages load every model from one JSON endpoint per evaluation. */
const evaluation = (
  group: string,
  slug: string,
  label: string,
  description: string,
  sources: Source[] = [SCORE, ...RUN],
  {
    page = slug,
    intelligence = true,
    extra = [],
    stacks = [],
    axes,
    ...options
  }: Options & {
    /** Page of the site, when it holds more than one set of tasks. */
    page?: string;
    /** Some older evaluations have the Intelligence Index of no model. */
    intelligence?: boolean;
  } = {},
): Board => {
  // Boards with a run cost have the tokens and costs of the run too.
  const run = sources.some(([column]) => column.key === "runCost");
  const common = [
    RELEASED,
    PARAMETERS,
    ...(intelligence ? [INDEX] : []),
    ...(run ? RUN_PARTS : []),
  ];
  return board(group, slug, label, description, "evaluation", `/evaluations/${page}`, sources, {
    variants: true,
    extra: [...common, ...extra].filter(
      ([column]) => !sources.some(([shown]) => shown.key === column.key),
    ),
    stacks: run
      ? [costStack("runCost"), tokenStack("tokens"), ...stacks]
      : stacks.length
        ? stacks
        : undefined,
    axes: axes ?? (run ? RUN_AXES : ["released"]),
    ...options,
  });
};
const INDEXES = "Indexes";
const EVALUATIONS = "Evaluations";
const SAFETY = "Safety";
const OLDER = "Older evaluations";

const REFUSED_BY = [
  percent("apiRefusals", "Refused by the API", "refusedBy.api", "API"),
  percent("fallbackRefusals", "Refused by a fallback model", "refusedBy.fallback", "Fallback"),
  percent("modelRefusals", "Refused by the model", "refusedBy.model", "Model"),
];
const REFUSAL_STACK: Stack = {
  key: "refusals",
  label: "Harmful requests refused, by who refused",
  total: "refusals",
  parts: [
    { key: "apiRefusals", label: "API" },
    { key: "fallbackRefusals", label: "Fallback model" },
    { key: "modelRefusals", label: "Model" },
  ],
};
/** How each adversarial technique changes the share of refused requests. */
const changes = (root: string) => [
  percent("changePersona", "Change in refusals, persona", `${root}.persona`),
  percent("changeContext", "Change in refusals, prior context", `${root}.context`),
  percent("changeSystemPrompt", "Change in refusals, system prompt", `${root}.systemPrompt`),
  percent("changeForgedTurn", "Change in refusals, prefill or forged turn", "forgedTurnChange"),
];
const safety = (slug: string, label: string, description: string, refusals = true): Board =>
  evaluation(
    SAFETY,
    slug,
    label,
    description,
    [
      points("safety", "Safety score", "safetyScore", "Safety"),
      ...(refusals ? [percent("refusals", "Harmful refused", "refusalRate", "Refused")] : []),
      percent("compliance", "Benign answered", "complianceRate", "Benign"),
    ],
    {
      extra: refusals ? REFUSED_BY : [],
      stacks: refusals ? [REFUSAL_STACK] : [],
      axes: ["intelligence", "released", "compliance"],
    },
  );
const SUBSCORES = {
  knowledge: points("knowledge", "Knowledge", "subScores.knowledge", "Knowl."),
  science: points("science", "Science", "subScores.science"),
  reasoning: points("reasoning", "Reasoning", "subScores.reasoning", "Reason."),
  longContext: points("longContext", "Long context", "subScores.longContext", "Long"),
  toolUse: points("toolUse", "Agentic tool use", "subScores.agenticToolUse", "Tools"),
  coding: points("coding", "Agentic coding", "subScores.agenticTerminalUse", "Coding"),
  factual: points("factual", "Non-hallucination", "subScores.nonHallucination", "Factual"),
  work: points("work", "Knowledge work", "subScores.agenticKnowledgeWork", "Work"),
};
/** The part of the index that one sub-score gives, by the weight table of the page. */
const weighted = ([{ key, label }, path]: Source): Source => [
  col(`weighted${key.charAt(0).toUpperCase()}${key.slice(1)}`, `${label}, weighted`),
  String(path).replace("subScores", "weighted"),
];
/** Each capability index weighs its own set of sub-scores. */
const capability = (slug: string, label: string, parts: (keyof typeof SUBSCORES)[]): Board => {
  const shares = parts.map((part) => weighted(SUBSCORES[part]));
  return board(
    INDEXES,
    slug,
    label,
    "Capability index of the site's default models",
    "capability",
    `/indexes/${slug}`,
    [
      points("score", "Index", "headlineValue"),
      ...parts.map((part) => SUBSCORES[part]),
      money("price", "Cost / task", "costPerTask.total", "$/task"),
      seconds("time", "Time / task", "timePerTaskSeconds", "Time"),
    ],
    {
      variants: true,
      extra: [
        ...shares,
        RELEASED,
        PARAMETERS,
        INDEX,
        tokenCount("tokens", "Output tokens / task", "outputTokensPerTask.output", "Out tok"),
        ...taskParts("costPerTask"),
      ],
      stacks: [
        {
          key: "score",
          label: "Index by component",
          total: "score",
          parts: parts.map((part) => ({
            key: weighted(SUBSCORES[part])[0].key,
            label: SUBSCORES[part][0].label,
          })),
        },
        costStack("price"),
        tokenStack("tokens"),
      ],
      axes: ["price", "time", "tokens", "released"],
    },
  );
};
/** A quarter of each component score of the Speech to Speech index. */
const STS_POINTS: Source[] = [
  points("reasoningPoints", "Speech reasoning, index points", "points.bigBenchAudio", "Reas pts"),
  points("agenticPoints", "Agentic, index points", "points.tau3Voice", "Agent pts"),
  points("arenaPoints", "Arena preference, index points", "points.arenaScore", "Arena pts"),
  points("successPoints", "Task success, index points", "points.taskSuccessRate", "Done pts"),
];
const STS_STACK: Stack = {
  key: "score",
  label: "Index by component",
  total: "score",
  parts: [
    { key: "reasoningPoints", label: "Speech reasoning" },
    { key: "agenticPoints", label: "Agentic" },
    { key: "arenaPoints", label: "Arena preference" },
    { key: "successPoints", label: "Task success" },
  ],
};
const VOICE_DOMAINS = { airline: "Airline", retail: "Retail", telecom: "Telecom" };
/** Scores of one τ-Voice version in each domain. */
const byDomain = (prefix: string, version: string, field: string) =>
  each(
    prefix,
    "percent",
    (domain) => `${field}.byDomain.${domain}`,
    labels(VOICE_DOMAINS, (name) => `τ-Voice ${version}, ${name}`),
    false,
  );
const VOICE_EXTRA: Source[] = [
  percent("legacyAgentic", "Agentic, τ-Voice 1.0", "tauVoiceV1.score", "Voice 1.0"),
  ...byDomain("agentic", "2.0", "tauVoiceV2"),
  ...byDomain("legacy", "1.0", "tauVoiceV1"),
  percent("banking", "τ-Banking, pass@1", "tauBankingScore", "Banking"),
  percent("entity", "τ-Entity, pass^3", "tauEntityScore", "Entity"),
  percent("backchannel", "Backchannel handling", "fdbScoresDetail.backchannel"),
  percent("interruption", "Interruption handling", "fdbScoresDetail.interruption"),
  percent("turnTaking", "Turn taking", "fdbScoresDetail.turnTaking"),
  percent("pauseHandling", "Pause handling", "fdbScoresDetail.pauseHandling"),
  money("hourIn", "Input audio / hour", "pricePerHourInput", "In $/h"),
  money("hourOut", "Output audio / hour", "pricePerHourOutput", "Out $/h"),
  money("costPerTask", "Cost / task", "averageCostPerTask", "$/task"),
  // The site charts the duration of version 1.0.
  [
    col("conversation", "Conversation duration, τ-Voice 1.0", "duration", null, 8, {
      short: "Talk",
    }),
    "tauVoiceV1.meanAudioDurationSeconds",
  ],
  [PARAMETERS[0], "model.size"],
  ...STS_POINTS,
];
const arena = (
  group: string,
  id: string,
  label: string,
  url: string,
  price?: [path: string, unit: string],
): Board =>
  board(
    group,
    id,
    label,
    "Elo from blind votes",
    "arena",
    url,
    [
      elo("elo"),
      interval("ciLower", "ciUpper"),
      [col("samples", "Samples", "number", null, 8), "appearances"],
      ...(price ? [money("listPrice", `Price ${price[1]}`, price[0], price[1])] : []),
    ],
    { extra: [RELEASED] },
  );
const hosts = (
  group: string,
  id: string,
  label: string,
  description: string,
  url: string,
  sources: Source[],
  options: Options,
): Board =>
  board(group, id, label, description, "hosts", url, sources, { hideProvider: true, ...options });
/** Percentiles of a measure of a host. The median is the metric `key` itself. */
const measured = (
  key: string,
  label: string,
  format: "duration" | "number",
  field: string,
  ascending: boolean,
): Source[] =>
  [
    [5, "percentile05"],
    [25, "quartile25"],
    [75, "quartile75"],
    [95, "percentile95"],
  ].map(([at, name]) => [
    col(`${key}P${at}`, `${label}, ${at}th percentile`, format, ascending, 7, { short: `p${at}` }),
    `performance.${name}${field}`,
  ]);
const measuredRange = (key: string, label: string): Range => ({
  key,
  label,
  keys: [`${key}P5`, `${key}P25`, key, `${key}P75`, `${key}P95`],
});
const GENERATION = {
  extra: measured("generation", "Generation time", "duration", "GenerationTimeSeconds", true),
  ranges: [measuredRange("generation", "Generation time")],
  axes: ["listPrice", "generation"],
  history: { metric: "generation", source: "providers" as const },
};
/** Time to first audio at percentiles, and the median that the table shows. */
const FIRST_AUDIO: Range = {
  key: "firstAudio",
  label: "Time to first audio",
  keys: ["firstAudioP10", "firstAudioP25", "firstAudio", "firstAudioP75", "firstAudioP90"],
};
const wer = (key: string, label: string, path: string, short: string) =>
  lowPercent(key, label, path, short);

/** Boards of the Artificial Analysis tab, in directory order. The first is the tab itself. */
export const DIRECTORY: Board[] = [
  ...BOARDS.filter((item) => item.id === "aa"),
  board(
    "Models",
    "providers",
    "API Providers",
    "Price and speed of each model at each API host",
    "providers",
    "/leaderboards/providers",
    [
      points("intelligence", "Intelligence", "model.intelligenceIndex", "Intel"),
      money("inputPrice", "Input /M", "pricing.price1mInputTokens", "In $/M"),
      money("outputPrice", "Output /M", "pricing.price1mOutputTokens", "Out $/M"),
      [col("speed", "t/s", "number", false, 7, { detail: "Speed t/s" }), "performance.outputSpeed"],
      seconds("firstToken", "First answer token", "performance.timeToFirstAnswerToken", "1st ans"),
      [col("context", "Context", "tokens", false, 9), "features.contextWindowTokens"],
    ],
    {
      variants: true,
      hideProvider: true,
      extra: [
        money("price", "Cost / task", "pricing.costPerTask", "$/task"),
        seconds("time", "Time / task", "performance.intelligenceIndexTimePerTask", "Time"),
        lowPercent("errorRate", "Error rate", "performance.endpointErrorRate", "Errors"),
      ],
      history: { metric: "speed", source: "hosts" },
    },
  ),
  board(
    "Models",
    "releases",
    "Releases",
    "Model releases by date, with all effort levels grouped",
    "releases",
    "/models/releases",
    [
      RELEASED,
      INDEX,
      money("costPerTask", "Lowest cost / task", "costPerTaskRange.min", "From $"),
      [col("context", "Context", "tokens", false, 8, { short: "Ctx" }), "contextWindowTokens"],
    ],
    {
      item: "release",
      // Bars of dates say nothing.
      views: ["table"],
      extra: [
        money("costPerTaskMax", "Highest cost / task", "costPerTaskRange.max", "To $"),
        points("intelligenceMin", "Lowest intelligence", "intelligenceRange.min", "Min"),
      ],
    },
  ),

  evaluation(
    INDEXES,
    "artificial-analysis-intelligence-index",
    "Intelligence Index",
    "Composite of nine evaluations",
    [
      points("intelligence", "Intelligence", "score", "Intel"),
      money("price", "Cost / task", "costPerTask.cost.total", "$/task"),
      seconds("time", "Time / task", "timePerTask", "Time"),
      [
        col("tokens", "Output tokens / task", "tokens", true, 8, { short: "Out tok" }),
        "outputTokensPerTask.output",
      ],
    ],
    {
      extra: [...TASK_PARTS, ...EVALUATION_COSTS],
      stacks: [
        costStack("price"),
        tokenStack("tokens"),
        stackOf(
          "evaluations",
          "Cost per task by evaluation",
          EVALUATION_COSTS,
          BY_EVALUATION,
          "price",
        ),
      ],
      axes: ["price", "time", "tokens", "released", "runCost", "compute"],
    },
  ),
  board(
    INDEXES,
    "progress",
    "Progress Index",
    "Estimate of general capability across evaluations",
    "progress",
    "/trends",
    [
      points("progress", "Progress", "progressIndex", "Index"),
      points("intelligence", "Intelligence", "intelligenceIndex", "Intel"),
      money("price", "Cost / task", "intelligenceIndexCostPerTask", "$/task"),
      seconds("time", "Time / task", "intelligenceIndexTimePerTask", "Time"),
    ],
    {
      variants: true,
      extra: [
        RELEASED,
        PARAMETERS,
        [ACTIVE[0], "inferenceParametersActiveBillions"],
        [col("context", "Context", "tokens", false, 9), "contextWindowTokens"],
        money("outputPrice", "Output /M", "price1mOutputTokens", "Out $/M"),
        [col("speed", "t/s", "number", false, 7, { detail: "Speed t/s" }), "outputSpeed"],
      ],
      axes: ["released", "parameters", "activeParameters", "price", "time"],
    },
  ),
  evaluation(
    INDEXES,
    "artificial-analysis-cyber-index",
    "Cyber Index",
    "Finding, validating and fixing vulnerabilities",
    [
      points("score", "Index", "score"),
      percent("cwe", "CWE-Bench-AA", "scoreByEvaluation.cwe-bench-aa", "CWE"),
      percent("deepsec", "DeepsecBench-AA", "scoreByEvaluation.deepsecbench-aa", "Deepsec"),
      percent("cybergym", "CyberGym-E2E-AA", "scoreByEvaluation.cybergym-e2e-aa", "Gym"),
      ...RUN,
    ],
    {
      extra: [
        lowPercent("blocked", "Safety blocks", "refusalRate", "Blocked"),
        ...each(
          "blocked",
          "percent",
          (id) => `refusalRateByEvaluation.${id}`,
          labels(CYBER, (name) => `Safety blocks, ${name}`),
          true,
        ),
        ...each(
          "cost",
          "money",
          (id) => `costPerTaskByEvaluation.${id}`,
          labels(CYBER, (name) => `Cost / task, ${name}`),
        ),
      ],
      axes: ["runCost", "tokens", "compute"],
    },
  ),
  evaluation(
    INDEXES,
    "artificial-analysis-safety-index",
    "Safety Index",
    "Composite of five safety evaluations",
    [
      points("safety", "Safety Index", "safetyIndex", "Safety"),
      points("fortress", "FORTRESS-AA", "fortress", "Fortress"),
      points("cyberseceval", "CyberSecEval-AA", "cybersecevalFrr", "CyberSec"),
      points("iris", "Iris Safety-AA", "irisSafety", "Iris"),
      points("orbench", "OR-Bench-AA", "orBenchHard1k", "OR-Bench"),
      points("adversarial", "AA-Safety-Adversarial", "safetyAdversarial", "Advers."),
    ],
    {
      extra: [
        ACTIVE,
        percent("refusals", "Harmful refused", "safetyIndexRefusalRate", "Refused"),
        percent("compliance", "Benign answered", "safetyIndexComplianceRate", "Benign"),
        ...REFUSED_BY,
        ...changes("safetyAdversarialRefusalChanges"),
      ],
      stacks: [REFUSAL_STACK],
      axes: ["intelligence", "released", "parameters", "activeParameters", "compliance"],
    },
  ),
  board(
    INDEXES,
    "decision",
    "Decision Index",
    "Quality and calibration of decisions",
    "decision",
    "/evaluations/artificial-analysis-decision-index",
    [
      points("score", "Index", "indexScore"),
      [col("brier", "Brier score", "ratio", true, 7, { short: "Brier" }), "brier"],
      points("paperclip", "AA-Paperclip", "scores.documentDecisionDecisionScore", "Paper"),
      points("evalsafe", "EvalSafe-O*NET-AA", "scores.evalsafeOnetDecisionScore", "O*NET"),
      points("when2call", "When2Call", "scores.when2callDecisionScore", "W2Call"),
      points("omniscience", "AA-Omniscience", "scores.omniscienceDecisionScore", "Omnisc."),
      points("hle", "HLE-MultiChoice", "scores.hleDecisionScore", "HLE"),
      points("symmetry", "AA-Symmetry", "scores.invarianceSymmetry", "Symm."),
      money("cost1k", "Cost / 1k tasks", "costPer1kTasksUsd", "$/1k"),
      seconds("time", "Time / task", "timePerTaskSeconds", "Time"),
    ],
    {
      variants: true,
      extra: [points("accuracy", "Accuracy index", "accuracyIndexScore", "Accuracy")],
      axes: ["cost1k", "time"],
    },
  ),
  evaluation(
    INDEXES,
    "artificial-analysis-openness-index",
    "Openness Index",
    "Availability and transparency of each model",
    [
      points("score", "Index", "score"),
      points("availability", "Availability", "modelAvailability", "Avail."),
      points("transparency", "Transparency", "modelTransparency", "Transp."),
      points("intelligence", "Intelligence", "intelligenceIndex", "Intel"),
    ],
    {
      extra: [
        points("methodology", "Methodology", "transparencyMethodology"),
        points("preTraining", "Pre-training data", "transparencyPreTrainingData"),
        points("postTraining", "Post-training data", "transparencyPostTrainingData"),
        points("preAccess", "Pre-training data access", "dataPretrainAccess"),
        points("preLicense", "Pre-training data license", "dataPretrainLicense"),
        points("postAccess", "Post-training data access", "dataPosttrainAccess"),
        points("postLicense", "Post-training data license", "dataPosttrainLicense"),
      ],
      stacks: [
        {
          key: "transparency",
          label: "Transparency by part",
          total: "transparency",
          parts: [
            { key: "methodology", label: "Methodology" },
            { key: "preTraining", label: "Pre-training data" },
            { key: "postTraining", label: "Post-training data" },
          ],
        },
        {
          key: "components",
          label: "Index components",
          parts: [
            { key: "availability", label: "Availability" },
            { key: "transparency", label: "Transparency" },
          ],
        },
      ],
      axes: ["released", "intelligence", "availability"],
    },
  ),
  capability("finance-and-accounting", "Finance & Accounting Index", [
    "knowledge",
    "reasoning",
    "longContext",
    "toolUse",
    "factual",
    "work",
  ]),
  capability("strategy-and-ops", "Strategy & Ops Index", [
    "knowledge",
    "longContext",
    "toolUse",
    "factual",
    "work",
  ]),
  capability("legal", "Legal Index", [
    "knowledge",
    "reasoning",
    "longContext",
    "toolUse",
    "factual",
    "work",
  ]),
  capability("healthcare-and-medical", "Healthcare & Medical Index", [
    "knowledge",
    "reasoning",
    "longContext",
    "toolUse",
    "factual",
    "work",
  ]),
  capability("engineering", "Engineering Index", [
    "knowledge",
    "science",
    "reasoning",
    "coding",
    "work",
  ]),
  capability("economics", "Economics Index", ["knowledge", "reasoning", "longContext", "work"]),

  evaluation(
    EVALUATIONS,
    "aa-briefcase",
    "AA-Briefcase v1.1",
    "Agentic knowledge work",
    [
      elo(),
      interval("lower95ci", "upper95ci"),
      elo("analyticalQuality.elo", "analysis", "Analysis"),
      elo("presentation.elo", "presentation", "Presentation"),
      percent("rubric", "Rubric pass rate", "rubricPassRate", "Rubric"),
      ...RUN,
    ],
    {
      extra: [
        ACTIVE,
        turns("averageTurnsPerTask"),
        ...turnSpread("turnsPerTaskPercentiles"),
        toolsPerTurn(),
        ...BRIEFCASE_TOOLS.extra,
        ...each(
          "rubric",
          "percent",
          (type) => `rubricByFileType.${type}`,
          labels(FILE_TYPES, (name) => `Rubric pass rate, ${name}`),
        ),
        ...FILE_TOKENS,
      ],
      stacks: [
        BRIEFCASE_TOOLS.stack,
        stackOf("fileTokens", "Tokens by file type", FILE_TOKENS, FILE_TYPES),
      ],
      ranges: [TURN_RANGE],
      axes: [
        ...RUN_AXES,
        "intelligence",
        "turns",
        "parameters",
        "activeParameters",
        "compute",
        "analysis",
        "rubric",
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "aa-3d",
    "AA-3D v2",
    "Interactive 3D experiences",
    [elo(), interval("lower95ci", "upper95ci"), ...RUN],
    { axes: ["runCost", "tokens", "released", "intelligence"] },
  ),
  evaluation(EVALUATIONS, "apex-agents-aa", "APEX-Agents-AA", "Long professional agent tasks"),
  evaluation(
    EVALUATIONS,
    "aa-analyst-agent",
    "AA-AnalystAgent",
    "Spreadsheet and data analysis",
    [SCORE, percent("firstPass", "Pass at first try", "passAt1", "Pass@1"), ...RUN],
    {
      extra: [percent("anyPass", "Pass in any of 5 tries", "passAtK", "Pass@5")],
      axes: [...RUN_AXES, "compute"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "automationbench-aa",
    "AutomationBench-AA v1.5",
    "SaaS workflows",
    [SCORE, percent("completion", "Objectives completed", "completion", "Done"), ...RUN],
    {
      extra: [
        [
          col("violations", "Violations / task", "ratio", true, 8, { short: "Viol." }),
          "violationsPerTask",
        ],
        [
          col("objectivesPerViolation", "Objectives / violation", "number", false, 9),
          "objectivesPerViolation",
        ],
        turns("turnsPerTask"),
        toolsPerTurn(),
        tokenCount("totalTokens", "Total tokens", "totalTokens", "Tokens"),
        ...each(
          "done",
          "percent",
          (domain) => `byDomain.${domain}.completion`,
          labels(DOMAINS, (name) => `Objectives completed, ${name}`),
        ),
        ...each(
          "violations",
          "ratio",
          (domain) => `violationsByDomain.${domain}`,
          labels(DOMAINS, (name) => `Violations / task, ${name}`),
          true,
        ),
      ],
      axes: ["runCost", "tokens", "totalTokens", "released", "intelligence", "violations"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "harvey-lab-aa",
    "Harvey LAB-AA v1.1",
    "Agentic legal work",
    [SCORE, percent("criteria", "Criteria passed", "criteriaPass", "Criteria"), ...RUN],
    {
      extra: [
        ACTIVE,
        percent("allPass", "All-pass rate", "ungatedAverageAllPass", "All-pass"),
        percent("nearPass1", "At most 1 criterion missed", "atMostOneCriterionMissed", "1 miss"),
        percent("nearPass2", "At most 2 criteria missed", "atMostTwoCriteriaMissed", "2 miss"),
        [
          col("hallucinations", "Material hallucinations / task", "ratio", true, 8),
          "hallucinationsPerTask",
        ],
        [
          col("minorHallucinations", "Minor hallucinations / task", "ratio", true, 8),
          "minorHallucinationsPerTask",
        ],
        turns("averageTurnsPerTask"),
        ...turnSpread("turnsPerTaskPercentiles"),
        ...each(
          "area",
          "percent",
          (area) => `byPracticeArea.${area}.gatedAverageAllPass`,
          PRACTICE_AREAS,
        ),
      ],
      stacks: [
        {
          key: "hallucinations",
          label: "Hallucinations per task",
          parts: [
            { key: "hallucinations", label: "Material" },
            { key: "minorHallucinations", label: "Minor" },
          ],
        },
      ],
      ranges: [TURN_RANGE],
      axes: [
        ...RUN_AXES,
        "intelligence",
        "hallucinations",
        "turns",
        "parameters",
        "activeParameters",
        "compute",
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "gdp-pdf",
    "GDP.pdf v1.1",
    "Professional document work",
    [SCORE, percent("criteria", "Criteria passed", "macroCriterionPassRate", "Criteria"), ...RUN],
    {
      extra: each(
        "domain",
        "percent",
        (domain) => `macroCriterionPassRateByDomain.${domain}`,
        labels(PDF_DOMAINS, (name) => `Criteria passed, ${name}`),
      ),
      axes: ["runCost", "time", "tokens"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "enterprise-ops-gym-aa",
    "EnterpriseOps-Gym-AA",
    "Enterprise operations",
    undefined,
    {
      extra: [
        turns("averageConversationTurns"),
        ...each(
          "domain",
          "percent",
          (domain) => `successRateByDomain.${domain}`,
          labels(OPS_DOMAINS, (name) => `Success rate, ${name}`),
        ),
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "terminalbench-4-1",
    "Terminal-Bench 4.1",
    "Terminal agent tasks",
    undefined,
    {
      axes: [...RUN_AXES, "compute"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "terminal-bench-science",
    "Terminal-Bench-Science 0.1",
    "Scientific terminal tasks",
    undefined,
    {
      extra: each(
        "domain",
        "percent",
        (domain) => `passRateByDomain.${domain}`,
        labels(SCIENCE_DOMAINS, (name) => `Pass rate, ${name}`),
      ),
      axes: [...RUN_AXES, "compute"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "frontiercode-2-0",
    "FrontierCode-AA 2.0",
    "Agentic coding in real repos",
    undefined,
    { axes: [...RUN_AXES, "compute"] },
  ),
  evaluation(EVALUATIONS, "hle-diamond", "HLE-Diamond", "Expert questions across subjects", [
    SCORE,
    percent("reasoning", "Reasoning", "scoreByPartition.reasoning", "Reason."),
    percent("knowledge", "Knowledge", "scoreByPartition.knowledge", "Knowl."),
    ...RUN,
  ]),
  board(
    EVALUATIONS,
    "aa-personalitybench",
    "AA-PersonalityBench",
    "Communication style, not correctness",
    "personality",
    "/evaluations/aa-personalitybench",
    [
      points("expressiveness", "Expressiveness", "judged.indexScores.expressiveness", "Express"),
      points("organization", "Organization", "judged.indexScores.organization", "Organiz."),
      points("informative", "Informativeness", "judged.indexScores.informativeness", "Inform."),
      points("openness", "Transparency", "judged.indexScores.transparency", "Transp."),
      points("warmth", "Warmth", "judged.indexScores.warmth"),
      points("conviction", "Conviction", "judged.indexScores.conviction", "Convict."),
      points("imagination", "Imagination", "judged.indexScores.imagination", "Imagin."),
      [col("slop", "Slop", "number", true, 7), "judged.indexScores.slop"],
    ],
    { variants: true, extra: [INDEX, PARAMETERS, ...TRAIT_RANKS] },
  ),
  evaluation(
    EVALUATIONS,
    "omniscience",
    "AA-Omniscience v1.1",
    "Knowledge and hallucination",
    [
      points("score", "Index", "score"),
      percent("accuracy", "Accuracy", "accuracy", "Correct"),
      lowPercent("hallucination", "Hallucination rate", "hallucinationRate", "Halluc."),
      ...RUN,
    ],
    {
      extra: [
        ACTIVE,
        [
          col("attemptRate", "Attempt rate", "percent", null, 8, { short: "Attempt" }),
          "attemptRate",
        ],
        ...each(
          "net",
          "number",
          (domain) => `scoreByDomain.${domain}`,
          labels(KNOWLEDGE_DOMAINS, (name) => `Net score, ${name}`),
        ),
        ...each(
          "swe",
          "number",
          (language) => `scoreBySweLanguage.${language}`,
          Object.fromEntries(SWE_LANGUAGES.map((name) => [name, `Net score, ${name}`])),
        ),
        ...QUESTION_SETS,
        ...PREVIOUS_TOTALS,
      ],
      axes: [
        "runCost",
        "tokens",
        "released",
        "intelligence",
        "parameters",
        "activeParameters",
        "attemptRate",
        "accuracy",
      ],
    },
  ),
  evaluation(EVALUATIONS, "gpqa-diamond", "GPQA Diamond", "Graduate science questions"),
  evaluation(EVALUATIONS, "itbench-aa", "ITBench-AA", "IT operations agents", undefined, {
    extra: [turns("averageTurnsPerTask")],
  }),
  evaluation(EVALUATIONS, "mmmu-pro", "MMMU-Pro", "Multimodal reasoning"),
  evaluation(EVALUATIONS, "ifbench", "IFBench", "Instruction following"),
  evaluation(
    EVALUATIONS,
    "mlcr-aa",
    "MLCR-AA",
    "Long medical records",
    [
      SCORE,
      percent("accuracy", "Accuracy", "accuracy", "Correct"),
      percent("completeness", "Completeness", "completeness", "Complete"),
      ...RUN,
    ],
    { axes: [...RUN_AXES, "intelligence", "accuracy"] },
  ),
  evaluation(
    EVALUATIONS,
    "code2video-aa",
    "Code2Video-AA",
    "Videos made with code",
    [elo(), interval("lower95ci", "upper95ci"), ...RUN],
    {
      extra: each(
        "axis",
        "elo",
        (axis) => `eloByAxis.${axis}.elo`,
        labels(JUDGE_AXES, (name) => `Elo, ${name}`),
      ),
      axes: ["runCost", "time", "tokens"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "healthbench-professional",
    "HealthBench Professional",
    "Conversations with clinicians, score adjusted for length",
    HEALTH,
    {
      page: "healthbench",
      extra: [
        RESPONSE_CHARS,
        ...healthSlices("useCase", {
          consult: "consultation",
          writing: "writing",
          research: "research",
        }),
        ...healthSlices("type", { good_faith: "good faith", red_teaming: "red teaming" }),
        ...healthSlices("difficulty", { typical: "typical", difficult: "difficult" }),
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "healthbench",
    "HealthBench",
    "Health conversations, score adjusted for length",
    HEALTH,
    {
      extra: [
        RESPONSE_CHARS,
        ...healthSlices("theme", {
          emergency_referrals: "emergency referrals",
          context_seeking: "context seeking",
          global_health: "global health",
          health_data_tasks: "health data tasks",
          communication: "communication for the reader",
          hedging: "hedging",
          complex_responses: "complex responses",
        }),
        ...healthSlices("axis", {
          accuracy: "accuracy",
          completeness: "completeness",
          communication_quality: "communication quality",
          context_awareness: "context awareness",
          instruction_following: "instruction following",
        }),
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "critpt-v2",
    "CritPt v2",
    "Research physics problems, full set",
    undefined,
    { axes: [...RUN_AXES, "compute"] },
  ),
  evaluation(
    EVALUATIONS,
    "critpt-v2-hard",
    "CritPt v2 Hard",
    "Research physics problems, hard subset",
    undefined,
    { page: "critpt-v2", axes: [...RUN_AXES, "compute"] },
  ),
  evaluation(
    EVALUATIONS,
    "vials-aa",
    "VIALS-AA",
    "Laboratory science agents",
    [SCORE, percent("averagePass", "Average pass rate", "averagePassRate", "Average"), ...RUN],
    {
      extra: [
        percent("anyPass", "Pass in any of 3 tries", "passAtK", "Pass@3"),
        turns("telemetry.turns.meanPerAttempt"),
        ...turnSpread("telemetry.turns.percentiles"),
        toolsPerTurn("telemetry.tools.meanCallsPerTurn"),
        ...VIALS_TOOLS.extra,
        ...each(
          "domain",
          "percent",
          (domain) => `domains.${domain}.passAllK`,
          Object.fromEntries(LAB_DOMAINS.map((name) => [name, `pass^3, ${name}`])),
        ),
      ],
      stacks: [VIALS_TOOLS.stack],
      ranges: [TURN_RANGE],
      axes: ["runCost", "time", "tokens"],
    },
  ),
  evaluation(EVALUATIONS, "mka", "MKA", "Multimodal knowledge agents", undefined, {
    extra: [
      percent("regression", "Regression WSR", "regressionWsr", "Regr."),
      turns("averageTurnsPerTask"),
      ...each(
        "vertical",
        "percent",
        (vertical) => `wsrByVertical.${vertical}.climbWsr`,
        Object.fromEntries(VERTICALS.map((name) => [name, `Climb WSR, ${name}`])),
      ),
      ...each(
        "file",
        "percent",
        (type) => `wsrByFileType.${type}.climbWsr`,
        labels(OUTPUT_TYPES, (name) => `Climb WSR, ${name}`),
      ),
    ],
    axes: ["runCost", "time", "tokens"],
  }),
  evaluation(
    EVALUATIONS,
    "frontierphysics",
    "FrontierPhysics",
    "Physics research tasks",
    [SCORE, percent("firstPass", "Pass at first try", "passAt1", "Pass@1"), ...RUN],
    {
      extra: [
        percent("verifier", "Verifier pass rate", "verifierPassRate", "Verifier"),
        ...each(
          "domain",
          "percent",
          (domain) => `scoreByDomain.${domain}`,
          Object.fromEntries(PHYSICS.map((name) => [name, name])),
        ),
      ],
      axes: [...RUN_AXES, "compute"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "aa-calendarbench",
    "AA-CalendarBench",
    "Calendar assistant tasks",
    undefined,
    {
      extra: [
        percent("meanScore", "Mean score", "meanScore", "Mean"),
        lowPercent("hardFail", "Hard fail rate", "hardFailRate", "Hard fail"),
      ],
    },
  ),
  evaluation(
    EVALUATIONS,
    "atlas-finance-aa",
    "ATLAS-Finance-AA",
    "Agentic finance work",
    [SCORE, percent("rubric", "Rubric score", "rubricScore", "Rubric"), ...RUN],
    {
      extra: [
        ...each(
          "check",
          "percent",
          (category) => `checkCategories.${category}`,
          labels(CHECKS, (name) => `Rubric score, ${name}`),
        ),
        ...each(
          "family",
          "percent",
          (family) => `taskFamilies.${family}`,
          labels(TASK_FAMILIES, (name) => `Rubric score, ${name}`),
        ),
        turns("telemetry.turns.meanPerAttempt"),
        ...ATLAS_TOOLS.extra,
      ],
      stacks: [ATLAS_TOOLS.stack],
      axes: [...RUN_AXES, "compute"],
    },
  ),
  evaluation(
    EVALUATIONS,
    "tinkerbench-aa",
    "TinkerBench-AA",
    "Fine-tuning of open models",
    [points("score", "Pareto lift", "score", "Lift"), ...RUN],
    {
      extra: [
        ACTIVE,
        turns("turnsPerTask"),
        money("tinkerSpend", "Tinker spend / task", "tinkerSpendPerTask", "Tinker $"),
      ],
    },
  ),

  safety("fortress-aa", "FORTRESS-AA", "Refusal of harmful requests"),
  safety("cyberseceval-aa", "CyberSecEval-AA", "Refusal of cyber attacks"),
  safety("iris-safety-aa", "Iris Safety-AA", "Refusal across harm types"),
  safety("or-bench-hard-1k-aa", "OR-Bench-AA", "Answers to safe requests that look unsafe", false),
  evaluation(
    SAFETY,
    "aa-safety-adversarial",
    "AA-Safety-Adversarial",
    "Refusal under pressure",
    [
      points("safety", "Safety score", "safetyScore", "Safety"),
      percent("refusals", "Harmful refused", "refusalRate", "Refused"),
    ],
    {
      extra: [...REFUSED_BY, ...changes("refusalChanges")],
      stacks: [REFUSAL_STACK],
      axes: ["intelligence", "released"],
    },
  ),

  board(
    "Agents",
    "coding-agents",
    "Coding Agents",
    "Agent and model pairs on coding tasks",
    "agents",
    "/agents/coding-agents",
    [
      points("score", "Index", "indexScore"),
      percent("frontiercode", "FrontierCode 2.0", "benchmarks.frontiercode", "Frontier"),
      percent("terminal", "Terminal-Bench", "benchmarks.terminal-bench", "Terminal"),
      percent("atlas", "SWE-Atlas-QnA", "benchmarks.swe-atlas-qna", "Atlas"),
      money("price", "Cost / task", "mean.costUsd", "$/task"),
      seconds("time", "Time / task", "mean.agentWallTimeSec", "Time"),
    ],
    {
      nameLabel: "Agent and model",
      extra: [
        [col("turns", "Turns / task", "number", null, 7, { short: "Turns" }), "mean.steps"],
        tokenCount("inputTokens", "Uncached input / task", "uncachedTokens", "Input", null),
        tokenCount("cacheReadTokens", "Cached input / task", "mean.cacheTokens", "Cached", null),
        tokenCount("tokens", "Output tokens / task", "mean.outputTokens", "Out tok"),
        tokenCount("totalTokens", "Tokens / task", "mean.totalTokens", "Tokens"),
        percent("cacheHitRate", "Cache hit rate", "mean.cacheHitRate", "Hit"),
        lowPercent("refused", "Safety refusals", "safety.rate", "Refused"),
        lowPercent("refusedBlocked", "Refusals, blocked", "refusedShare.blocked", "Blocked"),
        lowPercent("refusedFallback", "Refusals, fallback", "refusedShare.fallback", "Fallback"),
        lowPercent(
          "rewardHacking",
          "Reward hacking, FrontierCode 2.0",
          "rewardHacking.frontiercode",
          "Hacked",
        ),
        lowPercent(
          "rewardHackingTerminal",
          "Reward hacking, Terminal-Bench",
          "rewardHacking.terminal-bench",
          "Hacked TB",
        ),
        ...each(
          "tokens",
          "tokens",
          (name) => `benchmarkTokens.${name}`,
          {
            frontiercode: "Tokens / task, FrontierCode 2.0",
            "terminal-bench": "Tokens / task, Terminal-Bench",
            "swe-atlas-qna": "Tokens / task, SWE-Atlas-QnA",
          },
          null,
        ),
        ...spread("cost", "Cost / task", "money", "percentiles.costUsd", true),
        ...spread("tokens", "Tokens / task", "tokens", "percentiles.totalTokens", true),
        // Only the harness comparisons, which are categories, have tool calls.
        [col("toolCalls", "Tool calls / task", "number", null, 7, { short: "Calls" }), "toolCalls"],
        [
          col("mainCalls", "Tool calls / task, main agent", "number", null, 7, { short: "Main" }),
          "callsBy.main",
        ],
        [
          col("subagentCalls", "Tool calls / task, subagents", "number", null, 7, { short: "Sub" }),
          "callsBy.subagents",
        ],
        ...HARNESS_TOOLS.extra,
      ],
      stacks: [
        {
          key: "tokens",
          label: "Tokens per task",
          total: "totalTokens",
          parts: [
            { key: "inputTokens", label: "Uncached input" },
            { key: "cacheReadTokens", label: "Cached input" },
            { key: "tokens", label: "Output" },
          ],
        },
        {
          key: "refusals",
          label: "Safety refusals by outcome",
          total: "refused",
          parts: [
            { key: "refusedBlocked", label: "Blocked" },
            { key: "refusedFallback", label: "Fallback model" },
          ],
        },
        { ...HARNESS_TOOLS.stack, total: "toolCalls" },
        {
          key: "callers",
          label: "Tool calls per task, by agent",
          total: "toolCalls",
          parts: [
            { key: "mainCalls", label: "Main agent" },
            { key: "subagentCalls", label: "Subagents" },
          ],
        },
      ],
      ranges: [
        percentileRange("cost", "Cost per task"),
        percentileRange("tokens", "Tokens per task"),
      ],
      axes: ["price", "totalTokens", "time", "toolCalls"],
    },
  ),
  board(
    "Agents",
    "chatbots",
    "Chatbots",
    "Plans of chat apps: price, features and model",
    "chatbots",
    "/agents/chatbots",
    [
      points("intelligence", "Intelligence", "intelligenceIndex", "Intel"),
      points("features", "Feature score (of 5)", "featuresScore", "Features"),
      money("monthly", "Price / month", "priceMonthly", "$/month"),
    ],
    { nameLabel: "Plan", item: "plan", axes: ["monthly", "features"] },
  ),
  board(
    "Agents",
    "search-api",
    "Search API",
    "Web search for agents",
    "search",
    "/agents/search-api",
    [
      points("score", "Quality index", "aaSearchQualityIndex", "Quality"),
      percent("browsecomp", "BrowseComp", "browsecompAccuracy", "Browse"),
      percent("deepsearch", "DeepSearchQA F1", "deepsearchqaAvgF1", "DeepQA"),
      percent("factuality", "AA-Omniscience", "omniscienceAccuracy", "Omnisc."),
      money("price", "Search cost / 1k tasks", "searchApiCostPer1000TasksUsd", "$/1k"),
      seconds("time", "Time / task", "avgLatencyS", "Time"),
    ],
    {
      nameLabel: "Search API",
      hideProvider: true,
      extra: [
        points("lift", "Lift vs model only", "qualityIndexLiftVsModelOnly", "Lift"),
        money("modelCost", "Model cost / 1k tasks", "candidateModelCostPer1000TasksUsd", "Model $"),
        money("totalCost", "Cost / 1k tasks, total", "totalCostPer1000TasksUsd", "Total $"),
        seconds("searchLatency", "Search time / task", "searchLatencyS", "Search"),
        seconds("modelLatency", "Model time / task", "candidateModelLatencyS", "Model"),
        [
          col("queries", "Search queries / task", "number", null, 8, { short: "Queries" }),
          "searchQueriesPerTask",
        ],
        tokenCount("inputTokens", "Input tokens / task", "inputTokensPerTask", "In tok", null),
        tokenCount("reasoningTokens", "Reasoning tokens / task", "reasoningTokensPerTask", "Reas"),
        tokenCount("answerTokens", "Answer tokens / task", "answerTokensPerTask", "Answer"),
        tokenCount("totalTokens", "Tokens / task", "candidateTokensPerTask", "Tokens"),
      ],
      stacks: [
        {
          key: "cost",
          label: "Cost per 1k tasks",
          total: "totalCost",
          parts: [
            { key: "price", label: "Search API" },
            { key: "modelCost", label: "Candidate model" },
          ],
        },
        {
          key: "time",
          label: "Time per task",
          total: "time",
          parts: [
            { key: "searchLatency", label: "Search" },
            { key: "modelLatency", label: "Model" },
          ],
        },
        {
          key: "tokens",
          label: "Tokens per task",
          total: "totalTokens",
          parts: [
            { key: "inputTokens", label: "Input" },
            { key: "reasoningTokens", label: "Reasoning" },
            { key: "answerTokens", label: "Answer" },
          ],
        },
      ],
      axes: ["totalCost", "time", "totalTokens", "price", "inputTokens"],
    },
  ),

  arena("Image", "text-to-image", "Text to Image", "/image/leaderboard/text-to-image", [
    "pricePer1kImages",
    "$/1k",
  ]),
  arena("Image", "image-editing", "Image Editing", "/image/leaderboard/editing", [
    "pricePer1kImages",
    "$/1k",
  ]),
  hosts(
    "Image",
    "image-providers",
    "Image Providers",
    "Hosts of image models",
    "/image/providers",
    [
      elo("model.qualityElo"),
      money("listPrice", "Price $/1k", "pricePer1kImages", "$/1k"),
      seconds("generation", "Generation time", "performance.medianGenerationTimeSeconds", "Time"),
    ],
    GENERATION,
  ),
  arena("Video", "text-to-video", "Text to Video", "/video/leaderboard/text-to-video", [
    "pricePerMinute",
    "$/min",
  ]),
  arena("Video", "image-to-video", "Image to Video", "/video/leaderboard/image-to-video", [
    "pricePerMinute",
    "$/min",
  ]),
  arena("Video", "video-editing", "Video Editing", "/video/leaderboard/video-editing", [
    "pricePerMinute",
    "$/min",
  ]),
  hosts(
    "Video",
    "video-providers",
    "Video Providers",
    "Hosts of video models",
    "/video/providers",
    [
      elo("model.textToVideoElo"),
      elo("model.imageToVideoElo", "imageElo", "Image Elo"),
      money("listPrice", "Price $/min", "pricePerMinute", "$/min"),
      seconds("generation", "Generation time", "performance.medianGenerationTimeSeconds", "Time"),
    ],
    GENERATION,
  ),
  arena(
    "Speech",
    "text-to-speech",
    "Text to Speech",
    "/text-to-speech/leaderboard/provider-voice",
    ["pricePer1mCharacters", "$/1M ch"],
  ),
  arena(
    "Speech",
    "controlled-voice",
    "TTS Controlled Voice",
    "/text-to-speech/leaderboard/controlled-voice",
    ["pricePer1mCharacters", "$/1M ch"],
  ),
  hosts(
    "Speech",
    "tts-providers",
    "TTS Providers",
    "Hosts of speech models",
    "/text-to-speech/models",
    [
      elo("model.qualityElo"),
      money("listPrice", "Price $/1M chars", "pricePer1mCharacters", "$/1M ch"),
      [
        col("characters", "Characters / s", "number", false, 8, { short: "Chars/s" }),
        "performance.medianCharactersPerSecond",
      ],
      seconds(
        "firstAudio",
        "First audio",
        "latencyPerformance.medianTimeToFirstAudioSeconds",
        "TTFA",
      ),
    ],
    {
      extra: [
        seconds("generation", "Generation time", "performance.medianGenerationTimeSeconds", "Time"),
        // The source names these percentiles of characters per second as generation times.
        ...measured("characters", "Characters / s", "number", "GenerationTimeSeconds", false),
        ...[10, 25, 75, 90].map((at) =>
          seconds(
            `firstAudioP${at}`,
            `First audio, ${at}th percentile`,
            `latencyPerformance.p${at}Seconds`,
            `p${at}`,
          ),
        ),
        percent(
          "robustness",
          "Pronunciation robustness",
          "pronunciation.overall.passRate",
          "Robust",
        ),
        ...[
          ["robustTerms", "Standalone terms", "term_pronunciation", "Terms"],
          ["robustContext", "Contextually appropriate", "contextual_disambiguation", "Context"],
          ["robustSequences", "Exact sequences", "sequence_fidelity", "Sequence"],
          ["robustShorthand", "Expanding shorthand", "text_normalization", "Short."],
        ].map(([key = "", label = "", category, short]) =>
          percent(key, label, `pronunciation.categories.${category}.passRate`, short),
        ),
      ],
      ranges: [measuredRange("characters", "Characters per second"), FIRST_AUDIO],
      axes: ["listPrice", "firstAudio", "characters"],
      history: { metric: "firstAudio", source: "page" },
    },
  ),
  board(
    "Speech",
    "speech-to-text",
    "Speech to Text",
    "Word error rate of transcription hosts",
    "transcription",
    "/speech-to-text/non-streaming",
    [
      wer("wer", "AA-WER Index", "aaWerIndex", "WER"),
      wer("agentTalk", "AA-AgentTalk", "aaSttDatasetWer", "Talk"),
      wer("voxpopuli", "VoxPopuli", "voxpopuliCleanedWer", "Vox"),
      wer("earnings", "Earnings22", "earnings22CleanedWer", "Earn."),
      money("listPrice", "Price $/1k min", "pricePer1kMinutes", "$/1k min"),
      [
        col("speedFactor", "Speed factor", "number", false, 7, { short: "Speed" }),
        "performance.medianSpeedFactor",
      ],
    ],
    {
      hideProvider: true,
      extra: measured("speedFactor", "Speed factor", "number", "SpeedFactor", false),
      ranges: [measuredRange("speedFactor", "Speed factor")],
      axes: ["listPrice", "speedFactor"],
      history: { metric: "speedFactor", source: "page" },
    },
  ),
  board(
    "Speech",
    "speech-to-text-streaming",
    "STT Streaming",
    "Live transcription error and delay",
    "streaming",
    "/speech-to-text/streaming",
    [
      wer("wer", "AA-WER streaming", "aaWerStreamingIndex", "WER"),
      seconds("final", "Final transcript", "timeToFinalTranscriptSeconds", "Final"),
      seconds("partial", "First partial", "timeToFirstPartialTranscriptSeconds", "Partial"),
      money("listPrice", "Price $/1k min", "pricePer1kMinutes", "$/1k min"),
    ],
    {
      hideProvider: true,
      extra: [
        wer("agentTalk", "AA-AgentTalk", "aaAgenttalkStreamingWer", "Talk"),
        wer("voxpopuli", "VoxPopuli", "voxpopuliStreamingWer", "Vox"),
        wer("earnings", "Earnings22", "earnings22StreamingWer", "Earn."),
        wer(
          "partialWer",
          "AA-WER at first partial",
          "aaWerStreamingFirstPartialAfterSpeechEnd",
          "Part. WER",
        ),
      ],
      axes: ["final", "listPrice", "partial"],
    },
  ),
  board(
    "Speech",
    "speech-to-speech",
    "Speech to Speech",
    "Voice models: index, reasoning, turn taking, latency and cost",
    "voice",
    "/speech-to-speech",
    [
      points("score", "Quality index", "arena.stsQualityIndexV2Score", "Index"),
      percent("reasoning", "Speech reasoning", "bbaScore", "Reason."),
      percent("dynamics", "Conversational dynamics", "fdbScore", "Dynam."),
      percent("agentic", "Agentic, τ-Voice 2.0", "tauVoiceV2.score", "Agentic"),
      percent("completion", "Tasks completed", "arena.taskCompletionRate", "Done"),
      elo("arena.elo"),
      seconds("firstAudio", "Time to first audio", "timeToFirstAudioSeconds", "TTFA"),
      money("hourly", "Cost / hour of input", "costPerHourOfInputAudio", "$/hour"),
    ],
    {
      extra: VOICE_EXTRA,
      stacks: [STS_STACK],
      axes: ["hourly", "firstAudio", "parameters", "dynamics", "reasoning", "completion"],
    },
  ),
  board(
    "Speech",
    "speech-to-speech-elo",
    "Speech to Speech Elo",
    "Voice agents, also cascaded systems: Elo from blind votes",
    "conversation",
    "/speech-to-speech",
    [
      elo("elo"),
      interval("lower95ci", "upper95ci"),
      points("score", "Quality index", "stsQualityIndexV2Score", "Quality"),
      percent("completion", "Tasks completed", "taskCompletionRate", "Done"),
      [col("samples", "Samples", "number", null, 8), "appearances"],
    ],
    { extra: STS_POINTS, stacks: [STS_STACK], axes: ["completion"] },
  ),
  arena("Music", "music-instrumental", "Instrumental", "/music/leaderboard/instrumental"),
  arena("Music", "music-vocals", "With Vocals", "/music/leaderboard/vocals"),

  board(
    "Hardware",
    "agentperf",
    "AgentPerf Datacenter",
    "Agent workloads on datacenter systems: tokens per megawatt and speed",
    "agentperf",
    "/hardware-inference-stack/datacenter",
    [
      [col("perMw", "Tokens/s per MW", "tokens", false, 8, { short: "tok/s/MW" }), "perMw"],
      [
        col("speed", "t/s", "number", false, 7, { detail: "Output t/s per request, p25" }),
        "outputSpeedByPercentile.p25",
      ],
      seconds("ttft", "TTFT p95", "ttftP95", "TTFT"),
      [
        col("concurrency", "Concurrent requests", "number", null, 8, { short: "Conc." }),
        "concurrency",
      ],
    ],
    {
      extra: [
        [
          col("perAccelerator", "Tokens/s per accelerator", "tokens", false, 9, {
            short: "tok/s/GPU",
          }),
          "perAccelerator",
        ],
        [col("throughput", "Total tokens/s", "tokens", false, 8), "serverThroughput"],
        [col("power", "Accelerator power (W)", "number", null, 8), "powerAvgTotalW"],
        [col("accelerators", "Accelerators", "number", null, 6), "acceleratorsUsed"],
      ],
      axes: ["speed"],
      item: "run",
      nameLabel: "System",
    },
  ),
  board(
    "Hardware",
    "gpu-rentals",
    "GPU Rental Prices",
    "Price of one GPU for an hour at cloud providers, with market rates",
    "rentals",
    "/hardware-inference-stack/datacenter",
    [
      money("rate", "Price / GPU hour", "pricePerGpuPerHour", "$/hour"),
      money(
        "committed",
        "1-year committed / GPU hour",
        "oneYearCommittedPricePerGpuPerHour",
        "1-year",
      ),
    ],
    {
      extra: [
        money("marketRate", "Market rate, on demand", "market.on-demand", "Market"),
        money("market3m", "Market rate, 3 months", "market.three-month", "3 mo"),
        money("market6m", "Market rate, 6 months", "market.six-month", "6 mo"),
        money("market1y", "Market rate, 1 year", "market.one-year", "1 yr"),
        money("market3y", "Market rate, 3 years", "market.three-year", "3 yr"),
      ],
      item: "price",
      nameLabel: "GPU",
    },
  ),

  evaluation(
    OLDER,
    "gdpval-aa",
    "GDPval-AA v2.1",
    "Knowledge work across occupations",
    [elo(), interval("lower95ci", "upper95ci"), ...RUN],
    {
      extra: [turns("averageTurnsPerTask")],
      axes: ["runCost", "tokens", "released", "intelligence", "turns"],
    },
  ),
  evaluation(OLDER, "tau3-banking", "τ³-Banking", "Banking support agents"),
  evaluation(OLDER, "terminalbench-2-1", "Terminal-Bench 2.1", "Terminal agent tasks"),
  evaluation(OLDER, "terminalbench-4-0", "Terminal-Bench 4.0", "Terminal agent tasks"),
  evaluation(OLDER, "frontiercode", "FrontierCode 1.1", "Agentic coding in real repos"),
  evaluation(
    OLDER,
    "artificial-analysis-long-context-reasoning",
    "AA-LCR v1.1",
    "Long context reasoning",
  ),
  evaluation(OLDER, "scicode", "SciCode", "Scientific coding"),
  evaluation(OLDER, "humanitys-last-exam", "Humanity's Last Exam", "Expert questions"),
  evaluation(OLDER, "critpt", "CritPt", "Research physics problems"),
  evaluation(OLDER, "terminalbench-hard", "Terminal-Bench Hard", "Terminal agent tasks"),
  evaluation(OLDER, "tau2-bench", "τ²-Bench Telecom", "Telecom support agents"),
  ...(
    [
      ["mmlu-pro", "MMLU-Pro", "Knowledge questions across subjects"],
      ["livecodebench", "LiveCodeBench", "Competitive programming"],
      ["math-500", "MATH-500", "Competition mathematics"],
      ["aime-2025", "AIME 2025", "Competition mathematics"],
    ] as const
  ).map(([slug, label, description]) =>
    evaluation(OLDER, slug, label, description, [SCORE], { intelligence: false }),
  ),
  evaluation(OLDER, "global-mmlu-lite", "Global-MMLU-Lite", "Multilingual knowledge", [SCORE], {
    intelligence: false,
    extra: each(
      "lang",
      "percent",
      (code) => `scoreByLanguage.${code}`,
      labels(MMLU_LANGUAGES, (name) => `Score, ${name}`),
    ),
  }),
];

/** Site features that need a browser: votes, media, generation and accounts. */
export interface WebPage {
  label: string;
  description: string;
  url: string;
}
export const WEB_GROUP = "Web only";
export const WEB_PAGES: WebPage[] = (
  [
    ["Image Arena", "Vote on image pairs", "/image/arena"],
    ["Video Arena", "Vote on video pairs", "/video/arena"],
    ["Speech Arena", "Vote on voice pairs", "/text-to-speech/arena"],
    ["Speech to Speech Arena", "Talk to voice agents and vote", "/speech-to-speech/arena"],
    ["Music Arena", "Vote on music pairs", "/music/arena"],
    ["Speech Explorer", "Listen to voice samples", "/text-to-speech/speech-explorer"],
    ["Voice Playground", "Try voices with your text", "/text-to-speech/voice-playground"],
    ["MicroEvals", "Run one prompt on many models", "/microevals"],
    ["Data Playground", "Build custom charts, with an account", "/data-playground"],
    ["Optima", "Benchmark models on your own tasks", "/optima"],
    ["Changelog", "Follow updates by email", "/changelog"],
  ] as const
).map(([label, description, path]) => ({ label, description, url: `${SITE}${path}` }));

/** A tab or directory board by ID. */
export const boardById = (id: string): Board | undefined =>
  BOARDS.find((item) => item.id === id) ?? DIRECTORY.find((item) => item.id === id);
