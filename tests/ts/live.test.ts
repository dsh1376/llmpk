import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchText, loadBoard } from "../../src/data/client.ts";
import { parseSource } from "../../src/data/sources.ts";
import { BOARDS } from "../../src/model.ts";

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
        const result =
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
        } else if (board.id === "tracker")
          expect(result.rows.every((row) => row.metrics.published !== null)).toBe(true);
        else if (board.id === "resets")
          expect(result.rows.every((row) => row.event?.day && row.event.status !== "unknown")).toBe(
            true,
          );
        else if (board.id === "slop") {
          expect(result.rows.filter((row) => row.metrics.price !== null).length).toBeGreaterThan(
            50,
          );
          const featured = result.rows.filter((row) => row.featured);
          expect(featured.length).toBeGreaterThan(0);
          expect(featured.every((row) => row.color && row.lightColor)).toBe(true);
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    75_000,
  );
}
