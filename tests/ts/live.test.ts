import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fetchText,
  type LoadResult,
  loadBoard,
  loadHistory,
  loadUsage,
} from "../../src/data/client.ts";
import { parseSource } from "../../src/data/sources.ts";
import { DIRECTORY } from "../../src/directory.ts";
import { BOARDS, type Board, type History, type Row } from "../../src/model.ts";

/** Most rows of a board with a history have one, and its newest day is a recent one. */
async function expectHistory(board: Board, rows: Row[], fromPage?: History) {
  const { series } = fromPage ?? (await loadHistory(board, rows));
  const known = rows.filter((row) => series[row.id]?.length);
  expect(known.length).toBeGreaterThan(rows.length / 3);
  const newest = Math.max(...known.map((row) => series[row.id]?.at(-1)?.time ?? 0));
  expect(Date.now() - newest).toBeLessThan(5 * 86_400_000);
}

const minimums = {
  aa: 100,
  slop: 100,
  tracker: 20,
  hot: 5,
  daily: 5,
  resets: 1,
};
for (const board of BOARDS) {
  test.skipIf(!process.env.LMBOARD_LIVE).concurrent(
    `live_fetch ${board.id}`,
    async () => {
      const directory = await mkdtemp(join(tmpdir(), "lmboard-live-"));
      try {
        // Full-history reads consume the user's ten-minute quota even with a test cache.
        const result: Pick<LoadResult, "rows" | "catalog"> =
          board.id === "resets"
            ? { rows: parseSource("resets", await fetchText(`${board.url}/recent`)) }
            : await loadBoard(board.id, undefined, { cacheDirectory: directory });
        expect(result.rows.length).toBeGreaterThanOrEqual(minimums[board.id]);
        expect(result.rows.every((row) => row.id && row.name)).toBe(true);
        if (board.id === "aa") {
          expect(result.rows.filter((row) => row.metrics.price != null).length).toBeGreaterThan(50);
          expect(result.rows.filter((row) => row.metrics.speed != null).length).toBeGreaterThan(50);
          expect(result.rows.filter((row) => row.fields.Released !== "-").length).toBeGreaterThan(
            100,
          );
          const pairs = result.rows.map((row) => JSON.stringify([row.model, row.mode]));
          expect(new Set(pairs).size).toBe(pairs.length);
          await expectHistory(board, result.rows);
        } else if (board.id === "tracker")
          expect(result.rows.every((row) => row.metrics.published !== null)).toBe(true);
        else if (board.id === "resets")
          expect(result.rows.every((row) => row.event?.day && row.event.status !== "unknown")).toBe(
            true,
          );
        else if (board.id === "slop") {
          const { catalog } = result;
          const priced = catalog?.variants.filter((variant) => variant.cost !== null);
          expect(priced?.length).toBeGreaterThan(50);
          expect(catalog?.frontier.length).toBeGreaterThan(0);
          const usage = await loadUsage();
          expect(usage.warning).toBeUndefined();
          expect(usage.snapshot.sent.length).toBeGreaterThan(0);
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    75_000,
  );
}

// One board for each kind of source, and each with a history. LMBOARD_LIVE=all loads every board of the directory.
const kinds = new Set<string>();
for (const board of DIRECTORY) {
  const { id, feed, columns, stacks = [] } = board;
  if (!feed || (kinds.has(feed.kind) && !board.history && process.env.LMBOARD_LIVE !== "all"))
    continue;
  kinds.add(feed.kind);
  // One at a time, to keep the request rate low.
  test.skipIf(!process.env.LMBOARD_LIVE)(
    `live_fetch ${id}`,
    async () => {
      const { rows, partial, warning, slices = [], history } = await loadBoard(id);
      if (board.history) await expectHistory(board, rows, history);
      expect(rows.length).toBeGreaterThanOrEqual(10);
      expect(rows.every((row) => row.id && row.name)).toBe(true);
      const main = columns[0]?.key ?? "";
      expect(rows.filter((row) => row.metrics[main] != null).length).toBeGreaterThan(
        rows.length / 2,
      );
      if (partial) expect(warning).toMatch(/^\d+ of \d+ (models|prices): /);
      expect(slices.filter((slice) => !slice.rows.length)).toEqual([]);
      // The parts of a stack with a total give that total, in each row that has all of them.
      for (const { key, total, parts } of stacks) {
        if (!total) continue;
        const all = [...rows, ...slices.flatMap((slice) => slice.rows)];
        const off = all.filter(({ metrics }) => {
          const whole = metrics[total];
          const values = parts.map((part) => metrics[part.key]);
          if (whole == null || values.some((value) => value == null)) return false;
          const sum = values.reduce<number>((a, b) => a + (b ?? 0), 0);
          return Math.abs(sum - whole) > Math.abs(whole) * 1e-3;
        });
        expect(
          off.map((row) => row.name),
          key,
        ).toEqual([]);
      }
    },
    75_000,
  );
}
