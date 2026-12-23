import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { boardById } from "../directory.ts";
import {
  type Board,
  type BoardId,
  type History,
  type Row,
  type Slice,
  type TabId,
  VERSION,
} from "../model.ts";
import type { Catalog } from "../slop/types.ts";
import type { UsageData } from "../tui/explorer.ts";
import { parseDirectory, parseSnapshots, parseSpeedHistory, sourceUrl } from "./aa.ts";
import { parseCatalog, parseHistory, parseUsage } from "./slopalytics.ts";
import { catalogRows, parseSource } from "./sources.ts";

class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
    readonly retryAfter: string | null = null,
  ) {
    super(`HTTP ${status} from ${new URL(url).hostname}`);
  }
}
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("request cancelled"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });

export type Request = (url: string, init?: RequestInit) => Promise<Response>;
export async function fetchText(
  url: string,
  signal?: AbortSignal,
  request: Request = fetch,
  delay: (ms: number, signal?: AbortSignal) => Promise<void> = wait,
  /** Data of a POST request that only reads. */
  query?: unknown,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await request(url, {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
          : AbortSignal.timeout(20_000),
        headers: {
          "User-Agent": `Mozilla/5.0 (compatible; lmboard/${VERSION})`,
          Accept: "text/html,application/json,*/*",
          ...(query === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(query === undefined ? {} : { method: "POST", body: JSON.stringify(query) }),
      });
      if (!response.ok)
        throw new HttpError(response.status, url, response.headers.get("Retry-After"));
      return await response.text();
    } catch (error) {
      if (signal?.aborted || attempt >= 2 || (error instanceof HttpError && error.status < 500))
        throw error;
      await delay((attempt + 1) * 1000, signal);
    }
  }
}

export interface LoadResult {
  rows: Row[];
  cached: boolean;
  partial?: boolean;
  warning?: string;
  /** Data of an explorer board. */
  catalog?: Catalog;
  /** Categories of the board that have their own ratings. `rows` is the overall list. */
  slices?: Slice[];
  /** Daily values, when the page of the board has them. */
  history?: History;
}
interface LoadOptions {
  cacheDirectory?: string | null;
  request?: Request;
  now?: () => number;
}
export function cacheDirectory(): string {
  return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "lmboard");
}

const RESET_TTL = 600_000;
interface Snapshot {
  rows: Row[];
  modified: number;
}
interface Cooldown {
  full: number;
  recent: number;
}
const cooldowns = new Map<string, Cooldown>();

async function readSnapshot(path: string | null): Promise<Snapshot | undefined> {
  if (!path) return undefined;
  try {
    const [body, metadata] = await Promise.all([readFile(path, "utf8"), stat(path)]);
    return { rows: parseSource("resets", body), modified: Math.floor(metadata.mtimeMs) };
  } catch {
    return undefined;
  }
}

async function writeCache(path: string | null, body: string): Promise<string | undefined> {
  if (!path) return undefined;
  const temporary = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temporary, body, { mode: 0o600 });
    await rename(temporary, path);
    return undefined;
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    return `Cache write failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function retryAt(error: HttpError, now: number): number {
  if (error.retryAfter && /^\d+$/.test(error.retryAfter)) {
    const deadline = now + Number(error.retryAfter) * 1000;
    if (Number.isFinite(new Date(deadline).getTime())) return deadline;
  }
  const date = error.retryAfter ? Date.parse(error.retryAfter) : NaN;
  return Number.isFinite(date) ? Math.max(now, date) : now + RESET_TTL;
}
const retryTime = (time: number) => `${new Date(time).toISOString().slice(11, 19)} UTC`;

async function loadResets(
  url: string,
  signal: AbortSignal,
  options: LoadOptions,
): Promise<LoadResult> {
  const directory =
    options.cacheDirectory === undefined ? cacheDirectory() : options.cacheDirectory;
  const key = directory ?? "no-reset-cache";
  const fullPath = directory ? join(directory, "codex-resets.json") : null;
  const recentPath = directory ? join(directory, "codex-resets-recent.json") : null;
  const cooldownPath = directory ? join(directory, "codex-resets-cooldown.json") : null;
  const now = options.now ?? Date.now;
  const full = await readSnapshot(fullPath);
  if (full && Math.abs(now() - full.modified) < RESET_TTL)
    return { rows: full.rows, cached: true, partial: false };
  const cooldown = { ...(cooldowns.get(key) ?? { full: 0, recent: 0 }) };
  if (cooldownPath) {
    try {
      const saved = JSON.parse(await readFile(cooldownPath, "utf8"));
      for (const scope of ["full", "recent"] as const) {
        if (typeof saved[scope] === "number" && Number.isFinite(new Date(saved[scope]).getTime()))
          cooldown[scope] = Math.max(cooldown[scope], saved[scope]);
      }
    } catch {
      /* Missing or invalid cooldown metadata does not invalidate a snapshot. */
    }
  }
  let cacheWarning: string | undefined;
  const saveCooldown = async () => {
    cooldowns.set(key, cooldown);
    cacheWarning = await writeCache(cooldownPath, JSON.stringify(cooldown));
  };
  if (cooldown.full <= now()) {
    try {
      const body = await fetchText(url, signal, options.request);
      const rows = parseSource("resets", body);
      return { rows, cached: false, partial: false, warning: await writeCache(fullPath, body) };
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 429) throw error;
      cooldown.full = retryAt(error, now());
      await saveCooldown();
    }
  }
  signal.throwIfAborted();
  const warning = `${full ? "Cached history;" : "Recent events only; full history"} rate limited until ${retryTime(cooldown.full)}${cacheWarning ? `; ${cacheWarning}` : ""}`;
  if (full) return { rows: full.rows, cached: true, partial: false, warning };
  const recent = await readSnapshot(recentPath);
  if (recent && Math.abs(now() - recent.modified) < RESET_TTL)
    return { rows: recent.rows, cached: true, partial: true, warning };
  if (cooldown.recent > now())
    throw new Error(`HTTP 429 from aihot.news; retry at ${retryTime(cooldown.recent)}`);
  try {
    const body = await fetchText(`${url}/recent`, signal, options.request);
    const rows = parseSource("resets", body);
    const recentWarning = await writeCache(recentPath, body);
    return {
      rows,
      cached: false,
      partial: true,
      warning: `${warning}${recentWarning ? `; ${recentWarning}` : ""}`,
    };
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 429) throw error;
    cooldown.recent = retryAt(error, now());
    await saveCooldown();
    throw new Error(
      `HTTP 429 from aihot.news; retry at ${retryTime(cooldown.recent)}${cacheWarning ? `; ${cacheWarning}` : ""}`,
    );
  }
}

interface ResetRequest {
  controller: AbortController;
  promise: Promise<LoadResult>;
  users: number;
  settled: boolean;
}
const resetRequests = new Map<string, ResetRequest>();

function sharedResets(
  url: string,
  signal: AbortSignal | undefined,
  options: LoadOptions,
): Promise<LoadResult> {
  signal?.throwIfAborted();
  const key =
    options.cacheDirectory === undefined
      ? cacheDirectory()
      : (options.cacheDirectory ?? "no-reset-cache");
  let request = resetRequests.get(key);
  if (!request || request.controller.signal.aborted) {
    const controller = new AbortController();
    request = {
      controller,
      promise: loadResets(url, controller.signal, options),
      users: 0,
      settled: false,
    };
    resetRequests.set(key, request);
    const current = request;
    const settled = () => {
      current.settled = true;
      if (resetRequests.get(key) === current) resetRequests.delete(key);
    };
    void current.promise.then(settled, settled);
  }
  const current = request;
  current.users++;
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      if (finished) return false;
      finished = true;
      signal?.removeEventListener("abort", abort);
      if (--current.users === 0 && !current.settled) current.controller.abort();
      return true;
    };
    const abort = () => {
      if (cleanup()) reject(signal?.reason ?? new Error("request cancelled"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    void current.promise.then(
      (result) => {
        if (cleanup()) resolve(result);
      },
      (error) => {
        if (cleanup()) reject(error);
      },
    );
  });
}

export async function loadBoard(
  id: BoardId,
  signal?: AbortSignal,
  options: LoadOptions = {},
): Promise<LoadResult> {
  const board = boardById(id);
  if (!board) throw new Error(`unknown board: ${id}`);
  if (id === "resets") return sharedResets(board.url, signal, options);
  if (board.feed) {
    const source = await fetchText(sourceUrl(board), signal, options.request);
    return { cached: false, ...parseDirectory(board, source) };
  }
  const tab = id as TabId;
  let body = await fetchText(board.url, signal, options.request);
  if (id === "slop") {
    const path = /src=["'](\/assets\/index-[\w-]+\.js)["']/.exec(body)?.[1];
    if (!path) throw new Error("no app bundle linked from slopalytics.com");
    body = await fetchText(new URL(path, board.url).href, signal, options.request);
    const catalog = parseCatalog(body);
    return {
      rows: catalogRows(catalog),
      catalog,
      cached: false,
      warning: catalog.frontier.length
        ? undefined
        : "The site's default chart models are unavailable: its palette data changed",
    };
  }
  if (id === "aa" && body.includes("/api/nav")) {
    let navigation: string;
    try {
      navigation = await fetchText(new URL("/api/nav", board.url).href, signal, options.request);
    } catch (error) {
      signal?.throwIfAborted();
      return {
        rows: parseSource(tab, body),
        cached: false,
        warning: `Release dates unavailable: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    return { rows: parseSource(tab, body, navigation), cached: false };
  }
  return { rows: parseSource(tab, body), cached: false };
}

/** Usage data of coding agents. The history only extends one chart, so its failure is a warning. */
export async function loadUsage(
  signal?: AbortSignal,
  options: Pick<LoadOptions, "request"> = {},
): Promise<UsageData> {
  const data = (path: string) =>
    fetchText(new URL(path, "https://slopalytics.com/data/").href, signal, options.request);
  const history = data("t3-balance-history.json?v=3").then(parseHistory);
  // The snapshot can fail first, and then nobody waits for the history.
  history.catch(() => undefined);
  const snapshot = parseUsage(await data("t3-usage.json"));
  try {
    return { snapshot, history: await history };
  } catch (error) {
    signal?.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    return { snapshot, warning: `Full usage history unavailable: ${reason}` };
  }
}

/** How many provider pages to try. A model without hosts has none. */
const PROVIDER_PAGES = 3;
/** Daily values of the rows of a board whose own page does not hold them. */
export async function loadHistory(
  board: Board,
  rows: Row[],
  signal?: AbortSignal,
  options: Pick<LoadOptions, "request"> = {},
): Promise<History> {
  const { source } = board.history ?? {};
  if (source === "models" || source === "hosts") {
    const url = new URL("/api/models/output-speed-over-time", board.url).href;
    const ids = rows.map((row) => row.id);
    const query = {
      modelIds: source === "models" ? ids : [],
      hostModelIds: source === "hosts" ? ids : [],
    };
    return parseSpeedHistory(await fetchText(url, signal, options.request, wait, query));
  }
  if (source !== "providers") throw new Error(`no history to load for ${board.id}`);
  const pages = new Set(
    rows.flatMap(({ url }) =>
      url?.includes("/models/") ? [url.replace("/models/", "/providers/")] : [],
    ),
  );
  let failure: unknown = new Error("no provider page in the rows");
  for (const page of [...pages].slice(0, PROVIDER_PAGES)) {
    try {
      return parseSnapshots(await fetchText(page, signal, options.request));
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      failure = error;
    }
  }
  throw failure;
}
