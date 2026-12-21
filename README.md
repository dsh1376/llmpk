# llmpk

[![CI](https://github.com/dsh1376/llmpk/actions/workflows/ci.yml/badge.svg)](https://github.com/dsh1376/llmpk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dsh1376/llmpk)](https://github.com/dsh1376/llmpk/releases/latest)

Browse LLM leaderboards and AI news in your terminal. Written in TypeScript with Bun, React and Ink. Ink provides Yoga for terminal flexbox layout.

> **Note:** This is a personal vibe coding project using [Claude Code](https://docs.anthropic.com/en/docs/claude-code). Built for my own use to quickly compare LLM models without opening a browser. Expect rough edges.

No API keys or headless browser. All seven sources load concurrently over HTTP.

## Features

- Seven boards in three groups: rankings (AA, FrontierCode, Slopalytics), feeds (AI Tracker, Hot, Daily) and a reset calendar. Each board keeps its own filter, sort order, selection and view.
- Rankings put the reasoning mode in its own column. The active metric stays visible as columns narrow.
- FrontierCode and Slopalytics draw score against cost, tokens or time, with one line per model through its reasoning modes. AA draws horizontal bars, because its price is the same for all modes of a model.
- Hot and Daily preview the selected story below the list, or in a wide side pane. Daily groups its stories by section. Codex Resets shows the calendar and the event list on one screen.
- Details beside the list from 116 columns and 16 rows. On rankings they show the position in every metric, token prices and the other modes of the model. `Enter` opens scrollable full details at any supported size.
- Search matches every word across row names, providers and details. Sorting keeps missing values last and preserves the selected row.
- A gray palette for dark or light terminal backgrounds. Color marks only providers, chart lines and status. Provider colors are adjusted to stay readable on the background.
- Reloads retain existing rows while fetching. Per-board errors stay visible; quitting aborts outstanding requests.
- Mouse tabs, sortable headers, rows, chart labels, calendar dates, wheel scrolling and scrollbar click/drag. `--no-mouse` keeps normal terminal text selection.
- OSC 52 clipboard support, scrollable help and terminal resize handling down to 36 columns by 8 rows.
- Offline fixture previews and single-frame snapshots for inspection without an interactive terminal.

## Installation

### From source

Requires [Bun 1.4.0 or later](https://bun.sh/docs/installation).

```sh
git clone https://github.com/dsh1376/llmpk.git
cd llmpk
bun install --frozen-lockfile
bun run start
```

Build a standalone executable, which includes Bun and Yoga:

```sh
bun run build
./dist/llmpk
```

On macOS, the build script applies an ad hoc signature to the generated executable. No certificate or keychain access is required.

### Prebuilt binaries

For a published release:

```sh
curl -fsSL https://github.com/dsh1376/llmpk/releases/latest/download/install.sh | bash
```

The release workflow builds macOS Apple Silicon (`aarch64-apple-darwin`) and Linux x86_64 (`x86_64-unknown-linux-gnu`) archives. Set `LLMPK_INSTALL_DIR` to choose the install directory, or `LLMPK_VERSION` to select a release tag. Existing published releases can still contain an earlier implementation; use a source checkout to run this TypeScript rewrite before its release.

## Usage

```sh
bun run start --board frontier
bun run start --no-mouse

# Offline preview using the committed, trimmed source captures
bun run start --demo

# Print one frame and exit; no network or cache writes with --demo
bun run start --demo --snapshot --board resets --width 80 --height 24

# Fetch and print only the selected board
bun run start --snapshot --board aa

# Choose the palette
bun run start --theme light
```

The standalone executable accepts the same options. `--help` lists CLI options; `?` opens help inside the TUI. Dates and times use UTC. A dash means the source did not provide a value.

At startup llmpk asks the terminal for its background color and picks the matching palette. It uses the dark palette if the terminal does not answer within 200 ms. `--theme` skips the question. Snapshots use the dark palette unless `--theme` is set.

### Navigation

| Key | Action |
|-----|--------|
| `q`, `Ctrl-C` | Quit |
| `Esc` | Close details/help, then clear the filter. It never quits |
| `[` / `]`, `Shift-Tab` / `Tab` | Previous / next board |
| `1` through `7` | Select a board in the order below |
| `j` / `k`, `↓` / `↑` | Select an item; scroll when details/help is open |
| `h` / `l`, `←` / `→` | Move along the horizontal axis of the view (see below) |
| `PgUp` / `PgDn` | Move 10 items or scroll 10 lines |
| `g` / `G`, `Home` / `End` | First / last item, or start / end of an open panel |
| `Enter` | Open full details; press again to close. With a side pane, the arrow keys then scroll the pane |
| `r` | Reload the current board |
| `?` | Toggle help; it starts with the active board's keys |
| `y` | Copy the name; on Resets, copy the post URL |
| `Y` | Copy the source URL of the selected item |
| Mouse | Click tabs, headers, items, chart labels and dates; wheel to move; click or drag scrollbars |

`←` / `→` depend on the view:

| View | Effect |
|------|--------|
| Rankings, Hot | Sort by the previous / next metric |
| FrontierCode and Slopalytics charts | Change the X axis |
| Slopalytics Pareto frontier | Select the previous / next option by cost per task |
| Daily | Previous / next section |
| Codex Resets | Previous / next month with events |
| Full details | Previous / next item |

Cost, time, tokens and flag rate start ascending; quality, speed, context and cache discount start descending. `o` reverses the order. A click on a metric header sorts by it, and a second click reverses.

### View and filter

These keys work while no details or help panel is open.

| Key | Action |
|-----|--------|
| `m` | Cycle through table and chart on boards 1–3. Slopalytics adds the Pareto frontier after the chart |
| `v` | On AA and in the Slopalytics table, show only the best mode of each model for the current metric, or all modes |
| `/` | Edit the active board's filter |
| `Backspace` | Delete the last filter character, including combined characters |
| `Enter` | Finish editing and keep the filter |
| `Esc` | Clear the filter |
| `Ctrl-U` | Clear the filter, while editing or on the board |

The Slopalytics chart opens with the models that the site shows by default, plus the selected one. The FrontierCode chart shows the best 12 models, plus the selected one. A filter replaces these with its matches. Below 56 columns or in very short terminals, only the selected model is drawn.

When lines share a provider color, match the point shape to the symbol beside the model name. The selected model uses bold dots (`●`). If points share a cell, select the model by its label or use the arrow keys. The mode table in details shows the values for each point.

Press `3`, then `m` twice from the table to see the **Pareto frontier**. Read down to the last cost within your budget for the highest intelligence score you can afford. Each higher cost sets a new high score. Exact ties share a point and keep separate rows. Click a point or a row to select a model and reasoning mode.

The frontier compares all modes that match `/`, including free options. It skips rows without a cost or score. Table sorting, `v` and the chart's X axis do not change the comparison. Small terminals show the list alone.

On narrow terminals, inactive tabs shorten to their numbers so all seven stay visible. A tab shows a spinner while its source loads and `!` after a failure.

## Data sources

| # | Board | Source | Data |
|---|-------|--------|------|
| 1 | AA | [Artificial Analysis models](https://artificialanalysis.ai/leaderboards/models) | Intelligence, speed, input/output/cache prices, context, release date and weights |
| 2 | FrontierCode | [cognition.com/frontiercode](https://cognition.com/frontiercode) | FrontierCode 2.0 leaderboard columns (harness, score, pass rate, flag rate, cost per rollout, output tokens) at the best reasoning mode, plus every evaluated mode |
| 3 | Slopalytics | [slopalytics.com](https://slopalytics.com/) | Intelligence and cost/time/output tokens per task, reasoning effort, full-run totals, token prices and context |
| 4 | AI Tracker | [live.aitracker.bot](https://live.aitracker.bot/) ([API](https://live.aitracker.bot/developers)) | Releases and leaks, maker, last sighting, evidence counts and page URL |
| 5 | AIHOT Hot | [aihot.news/hot](https://aihot.news/hot) ([API](https://aihot.news/api/v1/hot-topics)) | Top 10 events by rank, Chinese titles, source/signal/participant counts and links |
| 6 | AIHOT Daily | [aihot.news/daily](https://aihot.news/daily) ([API](https://aihot.news/api/v1/dailies/latest)) | Sections in report order, then flashes; Chinese titles, summaries, sources and links |
| 7 | Codex Resets | [aihot.news/codex-reset](https://aihot.news/codex-reset) ([API](https://aihot.news/api/v1/codex-resets)) | Usage resets and credits, presentation status, scope, UTC times and English X posts |

AA's cached price is `(7 × cache hit + 2 × input + output) / 10`, in USD per million tokens. The uncached blend is `(3 × input + output) / 4`; cache discount is `1 - cache hit / input`. Missing component prices leave the result unavailable. Positive prices below one cent display as `<$0.01`.

`●` marks a reset, `◆` a credit, and `+` multiple events that day. Green means confirmed, yellow likely, and blue announced. Calendar days use `confirmedAt`, otherwise `createdAt`, in UTC. Counts and median reset gaps use effective timestamps in the past 90 days. AIHOT's own calendar uses Beijing time, so a day can differ.

The reset API allows one full-history read per 10 minutes. Successful parsed responses are cached at `$XDG_CACHE_HOME/llmpk/codex-resets.json`, otherwise `~/.cache/llmpk/codex-resets.json`. Reload also respects this cache. On HTTP 429, llmpk saves the server's `Retry-After` deadline in `codex-resets-cooldown.json` and shows existing history with a rate-limit warning. Without valid full history, it reads the official [recent-events API](https://aihot.news/api/v1/codex-resets/recent), caches it separately in `codex-resets-recent.json`, and labels the calendar incomplete. Partial history does not show 90-day counts or gap statistics. Parse failures and other HTTP errors remain errors. Demo mode never writes the cache.

## How it works

`src/data/client.ts` fetches all boards asynchronously with Bun's native `fetch`. Each request has a 20-second timeout. Network faults and 5xx responses get up to two retries, after one and two seconds. Parse errors and 4xx responses are reported without retrying.

The AA page embeds React Server Component chunks in `self.__next_f.push` calls. The parser reads `initialModels` and keeps each model ID separate. Variants share a release URL and a date from [AA navigation](https://artificialanalysis.ai/api/nav). Older pages include release dates in `modelsAndReleases`. Slopalytics supplies a hashed JavaScript bundle; llmpk parses only the literal syntax of its model and palette data and never executes the downloaded bundle. Other sources use JSON.

React manages view state. Each view is a pure function that returns styled lines and their click targets, so drawing and mouse input share one geometry. Ink draws the lines. Only the visible rows render. Reloads keep the selected row by ID. Source-shape errors appear on the affected board.

## Building

```sh
bun run build
./dist/llmpk --version
bun run smoke

# Release targets, built on their matching operating system
bun run build --target bun-darwin-arm64
bun run build --target bun-linux-x64

# Package the native executable, using the matching release target
bun run package --target aarch64-apple-darwin
```

### CI and releases

CI runs on pull requests, pushes to `main`, and manual dispatch. CI and Release
share `.github/workflows/build.yml`, pinned to Ubuntu 24.04 and macOS 15. Bun is
pinned in `.bun-version`. Each platform restores the package download cache and
runs a frozen install, offline tests, a native build, 21 standalone fixture
snapshots outside the checkout, and archive packaging. Linux also runs TypeScript,
Biome and installer syntax checks. Build archives and SHA256 files remain in
Actions artifacts for seven days.

A `v*` tag push starts Release. Manual dispatch requires an existing tag. The
preparation job reads `package.json` from that tag and requires its version to
match. Builds and the installer use the resolved commit SHA. Before publication,
the workflow reads the remote tag through GitHub's API, checks that it still
points to that SHA, and verifies the exact
five-file asset inventory, checksums and archive contents. Stable versions and
prereleases are identified from the manifest version. Existing releases are never
overwritten; use a new version and tag for a new release.

To verify the complete downloaded release bundle locally, including `install.sh`:

```sh
bun run package:verify --directory path/to/downloaded-assets
```

### Testing

```sh
bun run check       # TypeScript, Biome and offline tests
bun run typecheck
bun run lint
bun run test
bun run format      # Format TypeScript and project JSON

# Explicit live network checks, using temporary isolated caches
LLMPK_LIVE=1 bun test tests/ts/live.test.ts
```

Offline tests cover committed fixtures, malformed input, RSC references, prices, timestamps, filtering, sorting, cache expiry, rate-limit cooldowns, rendered layouts, release source validation and release archives. Live tests are skipped unless `LLMPK_LIVE` is set; the reset check uses the recent-events API so it does not consume the full-history quota. CI explicitly disables live tests. `bun run dev` watches source changes.

## Project structure

```text
src/cli.tsx          CLI options, snapshots and terminal lifecycle
src/model.ts         Board registry, columns, row types, formatting and filtering
src/data/client.ts   HTTP retries, cancellation and reset disk cache
src/data/rsc.ts      RSC stream extraction, balanced scanners and reference resolution
src/data/literal.ts  Restricted Slopalytics object-literal parser
src/data/sources.ts  Parsers and row normalization for all seven boards
src/data/demo.ts     Offline fixture preview data
src/tui/app.tsx      Async loading, keyboard/mouse input and view state
src/tui/screen.tsx   Frame composition: tabs, body, side pane and footer
src/tui/ranking.ts   Ranking tables, bar chart and score chart setup
src/tui/linechart.ts Braille line chart with labels
src/tui/feed.ts      Story and release lists
src/tui/calendar.ts  Reset calendar and event list
src/tui/details.ts   Detail and help text
src/tui/help.ts      In-app key and metric reference
src/tui/layout.ts    Unicode cell fitting, wrapping and responsive layouts
src/tui/text.ts      Styled lines, click targets and scrollbars
src/tui/state.ts     Selection, sorting, chart series, calendar stats and mouse reports
src/tui/theme.ts     Dark and light palettes and provider color adjustment
src/tui/background.ts Terminal background detection
scripts/build.ts     Standalone compilation and macOS signing
scripts/smoke.ts     Version and offline snapshots in an isolated working directory
scripts/package.ts   Release archives, checksums and complete asset verification
scripts/release.ts   Release tag/version validation and commit resolution
tests/ts/            Offline and opt-in live tests
tests/fixtures/      Trimmed source captures for offline tests
```

## License

MIT © Dsh
