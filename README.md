# lmboard

[![CI](https://github.com/dsh1376/lmboard/actions/workflows/ci.yml/badge.svg)](https://github.com/dsh1376/lmboard/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dsh1376/lmboard)](https://github.com/dsh1376/lmboard/releases/latest)

Browse LLM leaderboards and AI news in your terminal. Written in TypeScript with Bun, React and Ink. Ink provides Yoga for terminal flexbox layout.

> **Note:** This is a personal vibe coding project using [Claude Code](https://docs.anthropic.com/en/docs/claude-code). Built for my own use to quickly compare LLM models without opening a browser. Expect rough edges.

No API keys or headless browser. All six tabs load concurrently over HTTP. The other Artificial Analysis boards load when you open them.

## Features

- Six boards in three groups: rankings (AA, Slopalytics), feeds (AI Tracker, Hot, Daily) and a reset calendar. Each board keeps its own filter, sort order, selection and view.
- The AA tab holds a directory of 87 Artificial Analysis boards: models, releases and API providers, indexes, evaluations, safety, agents and chatbots, image, video, speech, music and hardware. `d` opens it, and typing searches it.
- Rankings put the reasoning mode in its own column. The active metric stays visible as columns narrow.
- Rankings show a table, bars, a scatter chart, stacked parts of a total, the spread of repeated measurements and the speed of the last days, as far as the data of a board allows. Trait filters, categories, marks and a side-by-side comparison work with these views.
- Evaluation boards hide models that Artificial Analysis marks as deprecated. The status line shows how many, and `x` shows them.
- Slopalytics shows charts only, with the options of the site: scatter and bar charts, a Pareto line, log and linear axes, code-only scores, model and effort selection, highlights, pinned comparisons and the T3 Code usage charts.
- Hot and Daily preview the selected story below the list, or in a wide side pane. Daily groups its stories by section. Codex Resets shows the calendar and the event list on one screen.
- Details beside the list from 116 columns and 16 rows. On rankings they show the position in every metric, token prices, the other modes of the model, the parts of totals, further metrics and traits. `Enter` opens scrollable full details at any supported size.
- Search matches every word across row names, providers and details. Sorting keeps missing values last and preserves the selected row.
- A gray palette for dark or light terminal backgrounds. Color marks only providers, chart data and status. Provider colors are adjusted to stay readable on the background.
- Reloads retain existing rows while fetching. Per-board errors stay visible; quitting aborts outstanding requests.
- Mouse tabs, sortable headers, rows, list entries, chart points, options and labels, calendar dates, wheel scrolling and scrollbar click/drag. `--no-mouse` keeps normal terminal text selection.
- OSC 52 clipboard support, scrollable help and terminal resize handling down to 36 columns by 8 rows.
- Offline fixture previews and single-frame snapshots for inspection without an interactive terminal.

## Installation

### From source

Requires [Bun 1.4.0 or later](https://bun.sh/docs/installation).

```sh
git clone https://github.com/dsh1376/lmboard.git
cd lmboard
bun install --frozen-lockfile
bun run start
```

Build a standalone executable, which includes Bun and Yoga:

```sh
bun run build
./dist/lmboard
```

On macOS, the build script applies an ad hoc signature to the generated executable. No certificate or keychain access is required.

### Prebuilt binaries

For a published release:

```sh
curl -fsSL https://github.com/dsh1376/lmboard/releases/latest/download/install.sh | bash
```

The release workflow builds macOS Apple Silicon (`aarch64-apple-darwin`) and Linux x86_64 (`x86_64-unknown-linux-gnu`) archives. Set `LMBOARD_INSTALL_DIR` to choose the install directory, or `LMBOARD_VERSION` to select a release tag. Releases up to v0.6.4 use the old name `llmpk`; also set `LMBOARD_BIN=llmpk` to install one. Existing published releases can still contain an earlier implementation; use a source checkout to run this TypeScript rewrite before its release.

## Usage

```sh
bun run start --board slop
bun run start --no-mouse

# Open a board of the AA directory, or list all board IDs
bun run start --board aa/frontiercode-2-0
bun run start --list-boards

# Open a Slopalytics view from its site address
bun run start --link "https://slopalytics.com/?chart=tokens-task&frontier=true"

# Offline preview using the committed, trimmed source captures
bun run start --demo

# Print one frame and exit; no network or cache writes with --demo
bun run start --demo --snapshot --board resets --width 80 --height 24

# Print another view of a ranking: table, bars, scatter, stack, range or history
bun run start --demo --snapshot --view scatter

# Fetch and print only the selected board
bun run start --snapshot --board aa

# Choose the palette
bun run start --theme light
```

The standalone executable accepts the same options. `--help` lists CLI options; `?` opens help inside the TUI. Dates and times use UTC. A dash means the source did not provide a value.

At startup lmboard asks the terminal for its background color and picks the matching palette. It uses the dark palette if the terminal does not answer within 200 ms. `--theme` skips the question. Snapshots use the dark palette unless `--theme` is set.

### Navigation

| Key | Action |
|-----|--------|
| `q`, `Ctrl-C` | Quit |
| `Esc` | Close a list or panel, then clear the text filter, then the trait filters. It never quits |
| `[` / `]`, `Shift-Tab` / `Tab` | Previous / next board |
| `1` through `6` | Select a board in the order below |
| `j` / `k`, `↓` / `↑` | Select an item; scroll when details/help is open |
| `h` / `l`, `←` / `→` | Move along the horizontal axis of the view (see below) |
| `PgUp` / `PgDn` | Move 10 items or scroll 10 lines |
| `g` / `G`, `Home` / `End` | First / last item, or start / end of an open panel |
| `Enter` | Open full details; press again to close. With a side pane, the arrow keys then scroll the pane |
| `d` | Open the directory of AA boards |
| `r` | Reload the current board |
| `?` | Toggle help; it starts with the active board's keys |
| `y` | Copy the name; on Resets, copy the post URL |
| `Y` | Copy the source URL of the selected item |
| Mouse | Click tabs, headers, items, chart labels and dates; wheel to move; click or drag scrollbars |

`←` / `→` depend on the view:

| View | Effect |
|------|--------|
| Rankings, Hot | Sort by the previous / next metric; charts also reach the metrics that the table lacks |
| Daily | Previous / next section |
| Codex Resets | Previous / next month with events |
| Full details | Previous / next item |

Cost, time and tokens start ascending; quality, speed, context and cache discount start descending. `o` reverses the order. A click on a metric header sorts by it, and a second click reverses.

### AA directory

Boards appear in the order of the site, with older evaluations near the end. The board that is open has a `●`.

| Key | Action |
|-----|--------|
| Any text | Search names, groups and descriptions |
| `↑` / `↓`, `←` / `→` | Move by board / by column |
| `PgUp` / `PgDn`, `Home` / `End` | Move by page / to the first or last board |
| `Enter` | Open the board |
| `Ctrl-U` | Clear the search |
| `Esc` | Clear the search, then close the directory |

The `Web only` group lists features that a terminal cannot show, such as voting arenas, audio and MicroEvals. `Enter` opens them in the system browser. lmboard does not sign in or send anything.

### Rankings

These keys work on the board. The details also take `Space`, `c`, `C` and `w`, and the comparison takes `c` and `C`. `?` lists a key only where the data of the board lets it work.

| Key | Action |
|-----|--------|
| `m` / `M` | Next / previous view: table, bars, scatter, stack, range, history |
| `s` | Choose the sort metric from a list, also one that the table lacks |
| `v` | All rows, the best mode of each model or the best row of each creator |
| `f` | Filter by traits, such as creator, weights, size or input |
| `t` / `T`, `S` | Next / previous category, or pick one from a list |
| `a` / `A`, `L`, `p`, `n` | Scatter: next / previous X axis, linear / log axis, Pareto line, labels |
| `b` / `B` | Stack and range: next / previous breakdown or measurement |
| `←` / `→` in history | Previous / next day of the selected row |
| `Space`, `c`, `C` | Mark up to 6 rows, compare them, clear the marks |
| `w` | Open the web page of the selected row |
| `e` | Save the chart as an SVG image in the working directory |
| `x` | Show or hide deprecated models |

In the filter, metric and category lists, typing searches, `Enter` chooses, and `Esc` clears the search, then closes the list. In the filter list, `Space` also chooses. In the comparison, `←` / `→` show other models and `★` marks the best value of a line. Trait filters rank the remaining rows anew, as the site does.

### Text filter

| Key | Action |
|-----|--------|
| `/` | Edit the active board's text filter. It keeps the ranks of the rows |
| `Backspace` | Delete the last filter character, including combined characters |
| `Enter` | Finish editing and keep the filter |
| `Esc` | Clear the filter |
| `Ctrl-U` | Clear the filter, while editing or on the board |

### Slopalytics

The board has two sections, Benchmarks and Usage. The first line of the board selects the section and the chart. The second line shows the options of the chart with their keys. Every item is also a click target.

| Key | Benchmarks | Usage |
|-----|------------|-------|
| `m` / `M` | Next / previous chart | Next / previous chart |
| `u` | Open Usage | Open Benchmarks |
| `↑` / `↓` | Previous / next model | Emphasize a series |
| `←` / `→` | Previous / next effort | Previous / next day |
| `Enter` | Details of the variant | Notes and methodology |
| `/` | Model list with search | Harness list |
| `t` | Bars / scatter | Turns / tokens / estimated spend |
| `Space` | Pin the variant, to compare it with others | |
| `f` | Highlight the model | |
| `a` | Actions: show, hide or isolate a model or provider | |
| `c` | Code only | |
| `p`, `s`, `n` | Pareto line, linear / log axis, labels | |
| `v` | Group the bars by model | All models / the largest |
| `o` | Highest bar last / first | |
| `w`, `b` | | Time window, harness pair |
| `e` | Save the chart as an SVG image in the working directory | Same |
| `y` / `Y` | Copy the variant name / the site link of this view | |
| `Esc` | Close the open layer, then clear the selection and highlights | Same |

The model list opens with the default models of the site. `Show all models` adds the others. Usage data loads when the section opens.

Three things differ from the site. The scatter charts also write each name beside its line. A bar of one model is solid up to its lowest value and lighter up to its highest. The Usage chart of models keeps the top 8 and every model that had at least 10% of some day, so that a new model is not part of Other.

On narrow terminals, inactive tabs shorten to their numbers so all six stay visible. A tab shows a spinner while its source loads and `!` after a failure.

## Data sources

| # | Board | Source | Data |
|---|-------|--------|------|
| 1 | AA | [Artificial Analysis models](https://artificialanalysis.ai/leaderboards/models) | Intelligence, speed, input/output/cache prices, context, release date and weights |
| | AA directory | [Evaluations](https://artificialanalysis.ai/evaluations), [indexes](https://artificialanalysis.ai/indexes), releases, agents, image, video, speech, music and [datacenter hardware](https://artificialanalysis.ai/hardware-inference-stack/datacenter) pages | Scores and Elo with 95% intervals and by category, run cost and tokens by part, time, percentiles, prices and speed of hosts, throughput per megawatt and GPU rental prices |
| 2 | Slopalytics | [slopalytics.com](https://slopalytics.com/) | Intelligence and cost/time/output tokens per task, coding scores, reasoning effort, full-run totals, token prices, context and T3 Code usage |
| 3 | AI Tracker | [live.aitracker.bot](https://live.aitracker.bot/) ([API](https://live.aitracker.bot/developers)) | Releases and leaks, maker, last sighting, evidence counts and page URL |
| 4 | AIHOT Hot | [aihot.news/hot](https://aihot.news/hot) ([API](https://aihot.news/api/v1/hot-topics)) | Top 10 events by rank, Chinese titles, source/signal/participant counts and links |
| 5 | AIHOT Daily | [aihot.news/daily](https://aihot.news/daily) ([API](https://aihot.news/api/v1/dailies/latest)) | Sections in report order, then flashes; Chinese titles, summaries, sources and links |
| 6 | Codex Resets | [aihot.news/codex-reset](https://aihot.news/codex-reset) ([API](https://aihot.news/api/v1/codex-resets)) | Usage resets and credits, presentation status, scope, UTC times and English X posts |

AA's cached price is `(7 × cache hit + 2 × input + output) / 10`, in USD per million tokens. The uncached blend is `(3 × input + output) / 4`; cache discount is `1 - cache hit / input`. Missing component prices leave the result unavailable. Prices below one cent show two significant digits.

In the AA directory, the six capability indexes and the Progress Index hold only the models that the site selects by default, because the page does not publish the others as plain data. The status line shows the total, such as `30 of 116 models`. The run cost of an evaluation is for the whole run, while the charts of the site divide it by a fixed number of tasks. Search costs are per 1,000 tasks. GPU rental prices are partial, because the page names only some of the chips. The 95% column is half the width of the interval. On the Decision Index, a lower Brier score is better.

The scatter view gives a color, a shape and a name to the models on the Pareto line, the six best, those at both ends of the X axis and the selected or marked ones. A name appears only where it has a clear place, except that of a selected or marked model. The other points are gray, and the first line says how many. Select or mark a gray point to see its name. The stack view shows the share of each part, with the total at the right. The range view starts in the order of its median and gives the old order back when it closes.

The history view draws the selected row with the marked rows, or with the first eight. AA and API Providers show the output speed of the last seven days, which is all that the site gives without an account. Image, video, speech and transcription hosts show up to three months. The history of AA, API Providers, Image Providers and Video Providers loads when its view opens. Coding Agents has a category for each model that the site compares across harnesses, with tool calls by type and by agent.

On Codex Resets, `●` marks a reset, `◆` a credit, and `+` multiple events that day. Green means confirmed, yellow likely, and blue announced. Calendar days use `confirmedAt`, otherwise `createdAt`, in UTC. Counts and median reset gaps use effective timestamps in the past 90 days. AIHOT's own calendar uses Beijing time, so a day can differ.

The reset API allows one full-history read per 10 minutes. Successful parsed responses are cached at `$XDG_CACHE_HOME/lmboard/codex-resets.json`, otherwise `~/.cache/lmboard/codex-resets.json`. Reload also respects this cache. On HTTP 429, lmboard saves the server's `Retry-After` deadline in `codex-resets-cooldown.json` and shows existing history with a rate-limit warning. Without valid full history, it reads the official [recent-events API](https://aihot.news/api/v1/codex-resets/recent), caches it separately in `codex-resets-recent.json`, and labels the calendar incomplete. Partial history does not show 90-day counts or gap statistics. Parse failures and other HTTP errors remain errors. Demo mode never writes the cache.

## How it works

`src/data/client.ts` fetches all boards asynchronously with Bun's native `fetch`. Each request has a 20-second timeout. Network faults and 5xx responses get up to two retries, after one and two seconds. Parse errors and 4xx responses are reported without retrying.

The AA page embeds React Server Component chunks in `self.__next_f.push` calls. The parser reads `initialModels` and keeps each model ID separate. Variants share a release URL and a date from [AA navigation](https://artificialanalysis.ai/api/nav). Older pages include release dates in `modelsAndReleases`. Evaluation boards read the JSON that their pages load. The other boards of the directory read the rows in their page. A field that disappears from a source is an error on that board, not an empty column. Slopalytics supplies a hashed JavaScript bundle; lmboard parses only the literal syntax of its model and palette data and never executes the downloaded bundle. Its usage data is JSON. Other sources use JSON.

React manages view state. Each view is a pure function that returns styled lines and their click targets, so drawing and mouse input share one geometry. Ink draws the lines. Only the visible rows render. Reloads keep the selected row by ID. Source-shape errors appear on the affected board.

## Building

```sh
bun run build
./dist/lmboard --version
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
runs a frozen install, offline tests, a native build, 173 standalone fixture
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
LMBOARD_LIVE=1 bun test tests/ts/live.test.ts

# The same, with every board of the AA directory
LMBOARD_LIVE=all bun test tests/ts/live.test.ts
```

Offline tests cover committed fixtures, malformed input, RSC references, prices, timestamps, filtering, sorting, cache expiry, rate-limit cooldowns, rendered layouts, release source validation and release archives. Live tests are skipped unless `LMBOARD_LIVE` is set; the reset check uses the recent-events API so it does not consume the full-history quota. CI explicitly disables live tests. `bun run dev` watches source changes.

## Project structure

```text
src/cli.tsx          CLI options, snapshots and terminal lifecycle
src/model.ts         Board registry, columns, row types, formatting and filtering
src/directory.ts     Boards of the AA directory and its web-only pages
src/data/client.ts   HTTP retries, cancellation and reset disk cache
src/data/rsc.ts      RSC stream extraction, balanced scanners and reference resolution
src/data/literal.ts  Restricted Slopalytics object-literal parser
src/data/slopalytics.ts Slopalytics catalog and usage parsers
src/data/sources.ts  Parsers and row normalization for the tabs
src/data/aa.ts       Parsers for the AA directory
src/data/demo.ts     Offline fixture preview data
src/slop/            Slopalytics chart logic without terminal code, and site links
src/tui/app.tsx      Async loading, keyboard/mouse input and view state
src/tui/screen.tsx   Frame composition: tabs, body, side pane and footer
src/tui/directoryview.ts AA directory list and search
src/tui/open.ts      Opens web pages in the system browser
src/tui/ranking.ts   Ranking tables and bar chart
src/tui/boardview.ts Ranking body: options, then the table or a chart
src/tui/boardcharts.ts Scatter, stack and range charts of rankings
src/tui/historychart.ts Daily values of rankings
src/tui/ticks.ts     Axis ticks of those charts
src/tui/views.ts     Views, metrics and chart options of a ranking
src/tui/facets.ts    Trait filters and their counts
src/tui/listpanel.ts Filter, metric and category lists
src/tui/compare.ts   Marks and the comparison
src/tui/rankingkeys.ts Keys of ranking boards
src/tui/hints.ts     Footer key hints
src/tui/explorer.ts  Slopalytics view state and keys
src/tui/explorerview.ts Slopalytics charts, options and side pane
src/tui/picker.ts    Model and harness list, action menu
src/tui/scatter.ts   Scatter chart
src/tui/bars.ts      Benchmark bars
src/tui/usageview.ts Usage charts and ranking
src/tui/export.ts    SVG export
src/tui/feed.ts      Story and release lists
src/tui/calendar.ts  Reset calendar and event list
src/tui/details.ts   Detail and help text
src/tui/help.ts      In-app key and metric reference
src/tui/layout.ts    Unicode cell fitting, wrapping and responsive layouts
src/tui/text.ts      Styled lines, click targets and scrollbars
src/tui/state.ts     Selection, sorting, calendar stats and mouse reports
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
