import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DIRECTORY } from "../src/directory.ts";
import { BOARDS, VERSION } from "../src/model.ts";

const { values } = parseArgs({ options: { binary: { type: "string" } }, strict: true });
const binary = resolve(values.binary ?? "dist/lmboard");
const directory = await mkdtemp(join(tmpdir(), "lmboard-smoke-"));
try {
  const run = (args: string[]) => {
    const result = Bun.spawnSync([binary, ...args], {
      cwd: directory,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        TERM: "dumb",
        NO_COLOR: "1",
        XDG_CACHE_HOME: join(directory, "cache"),
      },
    });
    if (result.exitCode !== 0)
      throw new Error(`standalone ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
    return result.stdout.toString().trimEnd();
  };
  const version = run(["--version"]);
  if (version !== VERSION)
    throw new Error(`binary version ${version} does not match package version ${VERSION}`);
  const sizes = [
    { width: 80, height: 24 },
    { width: 36, height: 8 },
    { width: 160, height: 40 },
  ];
  // One link per chart type of the explorer board, besides its default chart.
  const site = "https://slopalytics.com";
  const links = [
    `${site}/?chart=tokens-task`,
    `${site}/usage`,
    `${site}/usage?vs=claude-codex`,
    `${site}/usage?chart=models`,
  ];
  const kinds = new Set<string>();
  const CHARTED = DIRECTORY.find((board) => board.axes && board.stacks && board.ranges);
  if (!CHARTED) throw new Error("no board has every chart");
  const views = [
    ...BOARDS.map((board) => ({ board, args: ["--board", board.id], sizes })),
    ...DIRECTORY.flatMap((board) => {
      if (!board.feed) return [];
      // Boards of one kind share their parser and their views.
      const first = !kinds.has(board.feed.kind);
      kinds.add(board.feed.kind);
      return [{ board, args: ["--board", board.id], sizes: first ? sizes : sizes.slice(0, 1) }];
    }),
    // The charts of rankings, on a board that has all of them.
    ...["scatter", "stack", "range"].map((view) => ({
      board: CHARTED,
      args: ["--board", CHARTED.id, "--view", view],
      sizes,
    })),
    // A history that comes with the rows, and one from each other source.
    ...["aa", "aa/providers", "aa/speech-to-text", "aa/video-providers"].flatMap((id) =>
      DIRECTORY.filter((board) => board.id === id).map((board) => ({
        board,
        args: ["--board", id, "--view", "history"],
        sizes,
      })),
    ),
    ...BOARDS.filter((board) => board.layout === "explorer").flatMap((board) =>
      links.map((link) => ({ board, args: ["--board", board.id, "--link", link], sizes })),
    ),
  ];
  let count = 0;
  for (const { board, args, sizes } of views) {
    for (const { width, height } of sizes) {
      const output = run([
        "--demo",
        "--snapshot",
        ...args,
        "--width",
        `${width}`,
        "--height",
        `${height}`,
      ]);
      const lines = output.split("\n");
      if (
        !output.includes(board.short) ||
        !output.includes("demo data") ||
        lines.length > height ||
        lines.some((line) => Bun.stringWidth(line) > width)
      )
        throw new Error(`invalid ${args.join(" ")} snapshot at ${width}x${height}`);
      count++;
    }
  }
  process.stdout.write(
    `pass: standalone version ${version}, ${count} offline snapshots outside the checkout\n`,
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
