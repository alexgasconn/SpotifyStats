# Spotify Stats Analyzer

A full-featured, client-side analytics dashboard for Spotify Extended Streaming History exports, with advanced behavioral analysis, F1-style ranking systems, session/chaining intelligence, interactive filtering, and deep per-entity drill-down.

## Table of Contents

1. [Project Overview](#project-overview)
2. [Data Sources and Input Contracts](#data-sources-and-input-contracts)
3. [Architecture and System Design](#architecture-and-system-design)
4. [ETL and Analytics Pipeline](#etl-and-analytics-pipeline)
5. [State Management, Filters, and Interaction Model](#state-management-filters-and-interaction-model)
6. [Detailed Feature Breakdown by Tab](#detailed-feature-breakdown-by-tab)
7. [Visualization Layer](#visualization-layer)
8. [Data Engineering Details](#data-engineering-details)
9. [Machine Learning and Advanced Analytics Notes](#machine-learning-and-advanced-analytics-notes)
10. [Technical Stack](#technical-stack)
11. [How to Run the Project](#how-to-run-the-project)
12. [Configuration and Tuning Parameters](#configuration-and-tuning-parameters)
13. [Performance Characteristics](#performance-characteristics)
14. [Limitations and Known Issues](#limitations-and-known-issues)
15. [Security and Privacy Notes](#security-and-privacy-notes)
16. [Future Improvements](#future-improvements)
17. [Project Structure Reference](#project-structure-reference)

---

## Project Overview

### What this application does

Spotify Stats Analyzer ingests a Spotify Account Data or Extended Streaming History ZIP export and builds an interactive multi-tab analytics experience over your available listening timeline. It transforms raw event-level playback logs into:

- KPI dashboards
- temporal and behavioral distributions
- streak and gap analysis
- ranking systems (including Formula 1-inspired championship scoring)
- discovery and loyalty insights
- exploratory raw-history tools
- comparative artist-versus-artist intelligence
- annual "Wrapped" narratives
- quiz/game mechanics derived from your own data

### Target users

- Personal analytics users who want deeper insight than Spotify's standard yearly summary
- Data enthusiasts who want to inspect listening behavior at event granularity
- Users interested in longitudinal trends across multiple years
- Power users who want configurable skip detection, streak thresholds, and ranking logic

### Problem solved

Spotify exports are raw JSON event streams that are difficult to inspect at scale. This project solves:

- high-friction manual analysis of large JSON history archives
- lack of custom definitions (skip logic, minimum play threshold)
- inability to perform cross-sectional and longitudinal filtering interactively
- lack of rich drill-down from aggregate charts into entity-level detail

### Delivery model

The main product is a browser-based static app. Data processing happens in-memory in the client, so uploads are not transmitted to a backend service.

The upload screen also includes **Demo mode**. It loads `demo/spotify-demo.zip`, a deterministic synthetic Spotify-style archive derived from aggregate month, hour, duration, and podcast-share patterns. Real artist, track, country, and timestamp identities are not included, and Taylor Swift was excluded before the aggregate distribution was created.

A secondary Streamlit script (`app.py`) exists as an alternative/prototype workflow.

---

## Data Sources and Input Contracts

### Primary source

Spotify Extended Streaming History ZIP export containing JSON files such as:

- `endsong_*.json`
- `Streaming_History_Audio_*.json`
- `Streaming_History_Video_*.json`

Spotify Account Data ZIP exports are also supported, including nested `StreamingHistory_music_*.json`, `StreamingHistory_podcast_*.json` and legacy `StreamingHistory0.json` files. Other account files are ignored. Both formats can coexist in a ZIP and are read without deduplication, as with existing extended-history files.

Account-history entries use `endTime` (UTC, minute precision), `msPlayed`, and either `trackName`/`artistName` or `episodeName`/`podcastName`. They pass through the same settings, artist attribution, sorting and analytics pipeline as extended history. Their shorter history and missing album, platform, country and playback-reason metadata limit the corresponding analyses; unavailable metadata stays null or unknown. Reason-only skip detection cannot identify skips in account history; time-based detection remains available.

### Parsed fields (normalized model)

The pipeline maps each record into a canonical event object with fields including:

- `ts` (parsed timestamp)
- `date` (local `YYYY-MM-DD`)
- `trackName`, `artistName`, `albumName`
- podcast-specific `episodeName`, `episodeShowName`
- `isPodcast`
- `msPlayed`, `durationMin`
- `year`, `month`, `hour`, `weekday`
- `reasonStart`, `reasonEnd`
- `platform` (normalized label)
- `country`
- `season`, `timeOfDay`
- `skipped` (derived by configurable policy)

### Input assumptions

- JSON files contain Spotify event objects with `ts` and play duration information
- malformed entries and invalid timestamps are dropped individually
- malformed JSON files or non-array payloads abort processing with a clear error
- entries below configured minimum play time are discarded
- long music plays are retained; likely background listening is filtered at the session level instead of using a fixed per-song cutoff

### Not used in primary runtime

- No GPX, CSV, or external APIs are required for the browser dashboard
- The app has no analytics/tracking script; third-party CDNs provide runtime libraries only

---

## Architecture and System Design

### High-level architecture

The production app is a modular, client-side architecture:

- `index.html`: shell, tab layout, controls, canvas targets
- `js/main.js`: bootstrap, ingestion trigger, filters, tab routing
- `js/store.js`: core data processing + metric/insight computation engine
- `js/charts.js`: chart rendering adapters (Chart.js wrappers)
- `js/ui.js`: top-level rendering orchestration
- `js/detail.js`: entity modal drill-down and chart rendering
- `js/tabs/*.js`: per-tab presentation + interactions

### Data flow

```mermaid
flowchart LR
    A[User uploads Spotify ZIP] --> B[processSpotifyZip in store.js]
    B --> C[Normalize events + apply config filters]
    C --> D[window.spotifyData.full]
    D --> E[UI filter panel in main.js]
    E --> F[window.spotifyData.filtered]
    F --> G[Tab renderers in js/tabs]
    G --> H[Chart layer in charts.js]
    G --> I[Detail modal in detail.js]
```

### Module responsibilities

- `store.js`
  - deterministic analytics and aggregations
  - reusable computation primitives shared by all tabs
  - no direct DOM mutation
- `tabs/*`
  - translate store outputs into HTML and chart invocations
  - handle tab-local controls and user actions
- `main.js`
  - global controls, filter lifecycle, tab activation/lazy render, reset flow
- `charts.js`
  - Chart.js instance lifecycle (`destroy`/recreate pattern)
  - consistent palette, axis styles, tooltip formatting

### Interaction model

- Global filters alter `window.spotifyData.filtered`
- Most tabs recompute against filtered dataset
- Detail modal opens from clickable rows/cards and computes against full dataset for context richness

### Entity detail and evolution

Song, artist, and album side panels organize the existing totals, first/last listens, listening habits, related tracks/albums, recent plays, and optional forecasts into separate sections. Songs and albums also link directly to their artist.

Header tags show **all-time** and **latest imported year** positions by **plays**, independently of dashboard and evolution filters. The annual tag names the year explicitly (the last year with any imported data, not today's year); `Unranked` means the entity has no music plays that year. Tags remain ranked by plays when the evolution metric changes.

The **Listening evolution** section provides:

- **Plays / Minutes / Points** and **Year / Month / Week** controls, plus a year filter.
- Volume and library-position charts, including silent periods (zero volume and no rank).
- All-time position and library share, best period position, peak volume, Top 10/#1 period counts, and active listening days.
- An expandable, latest-first period table with positions, changes from the preceding period, all three metrics, selected-metric share, and skip rate.

Ranks compare against all music entities of the same type in the imported history, not dashboard filters. Equal metric values share a competition rank (1, 1, 3); minutes use the same whole-minute rounding as Top lists. Same-named songs/albums remain separated by artist. Weeks start on local-calendar Mondays, and the year filter for weekly views uses the Monday's year.

Points reuse **Top lists** weekly scoring and the configured minutes/plays weight, without championship fastest-lap bonuses. Each period is scored independently, so weeks crossing month/year boundaries may be partial; summing monthly points need not equal annual or all-time points. First/last history periods may also be incomplete. Summary records follow the selected range, while explicitly labeled all-time cards always use the full history. Podcasts retain their existing detail analytics.

Run the detail regression tests with `node --test tests/detail.test.mjs tests/day-detail.test.mjs`.

### API/auth/rate limit/caching/pagination

- External API calls: none for analytics core
- Authentication: none required
- Rate limits: not applicable
- Caching:
  - browser app: no persistent cache, in-memory only
  - Streamlit prototype: uses `@st.cache_data` for weekly ranking computation
- Pagination:
  - Explorer table paginates client-side (25–200 rows per page)

---

## ETL and Analytics Pipeline

This project follows a clear in-browser ETL pattern.

### 1. Ingestion

`processSpotifyZip` (`store.js`):

- opens ZIP with JSZip
- scans entries for supported Spotify history filename patterns
- parses and normalizes one history file at a time, avoiding a concatenated raw copy
- retains valid short plays separately for forecasting
- filters likely AFK-like listening sessions from dashboard and forecast data by default; users can disable the filter or choose an intensity

### 2. Cleaning

`processEntry` (`store.js`) applies strict filtering:

- reject if `ms_played < minPlayMs`
- reject invalid timestamps
- reject based on config flags:
  - podcasts off
  - offline plays off
  - incognito plays off

### 3. Transformation

For each retained entry:

- timestamp decomposition to year/month/hour/weekday/date
- season and time-of-day derivation
- platform normalization (device class mapping)
- skip classification using configurable policy:
  - by reason
  - by duration threshold
  - or combined

### 4. Feature extraction

Examples implemented in `store.js`:

- KPI features: totals, uniques, active days, average/day, skip rate
- temporal buckets: day/week/month/year aggregates
- distribution vectors: hour, weekday, month, season, platform, country, reasons
- sequence/session features: transitions and session segmentation by inactivity gap
- competition features: F1-style points, podiums, streaks, fastest laps
- comparison features: overlap metrics, duel points, quantile distributions

### 5. Visualization delivery

Tab modules request derived datasets and route them into Chart.js render functions, with interactive controls triggering recomputation.

---

## State Management, Filters, and Interaction Model

### Global state

`window.spotifyData`:

- `full`: immutable canonical processed timeline after upload
- `filtered`: current working subset after active filters

### Configuration state (pre-ingestion)

Read from upload settings and injected into store config:

- minimum counted play duration
- maximum music play duration
- skip detection mode and threshold
- top-N sizes
- streak gap threshold
- include/exclude podcasts/offline/incognito
- F1 minutes-vs-plays weight

### Filter dimensions (post-ingestion)

- date range (`from`, `to`)
- year
- season
- platform
- countries (searchable multi-select; no selection means all countries)
- time of day
- skip state (all/completed/skipped)
- multi-select entities: artists, albums, tracks (with search and independent Include selected / Exclude selected modes; no selection means all)

### Filter processing

`applyFilters` in `main.js` performs deterministic predicate filtering and rerenders only the active tab. Other expensive tabs render lazily when opened.

### UX controls around filters

- searchable multi-selects with retained selections during search
- Ctrl/Cmd-click selects multiple countries or entities; Exclude selected keeps all entries except the chosen entities
- active filter pills with one-click removal
- removal and Reset clear selections, searches and exclusion modes; a new upload starts with fresh multi-select filters
- compact header with a horizontally scrollable tab bar; filters start collapsed, with active filter pills remaining visible outside the panel
- full-library song/artist/album search in the header opens existing details without changing dashboard filters; results retain artist-qualified identities and show up to 20 matches
- search works with Enter, arrow keys, Tab and Escape; clearing or uploading a new file resets the query

---

## Detailed Feature Breakdown by Tab

## Overview

### What user sees

- Compact KPI card grid, with total plays first
- Timeline chart (daily/weekly/monthly/yearly), defaulting to **plays**, with **plays / minutes / points** selection
- Top tracks/artists/albums tables with sortable metrics and top-N controls; full titles wrap instead of being truncated, and comparison bars sit below titles
- The same quick-facts cards, placed after the timeline and rankings
- Latest-period insights use the latest filtered music timestamp, not today's date; ties and missing previous periods are explicit.
- Visual **Top 3 artist share gains and losses** in the latest week/month/year, with green/red arrows and percentage-point changes.
- Expandable **Ranking movers** show the top three rises and falls for the week, month, year and accumulated all-time rankings. Highlights require a top-25 rank before or after the change, so movements such as #300 to #110 are excluded. Former leaders disappearing from a period ranking are included as **Out**; new items without a previous rank are not assigned an invented rank gain.
- Song/artist/album and plays/minutes/points selectors apply to all four comparisons. The period snapshot year can be selected; all-time highlights always use the latest filtered snapshot.

### Data used

Current filtered history. KPIs and timeline plays/minutes include podcasts; rankings, quick facts, and timeline points use music events (`!isPodcast && trackName`).

### Transformations and algorithms

- `calculateGlobalKPIs`
- `calculateTopItems` with optional metric:
  - plays
  - minutes
  - F1-derived points
- timeline via `calculateAggregatedTimeline`
- quick-facts custom computations (peak hour/day, one-hit ratio, weekend share)

Timeline points sum the song Top list scores awarded within each displayed period. They use the existing weekly scoring, without championship bonuses; boundary weeks may be partial, so totals across different granularities need not match. Timeline helpers retain minutes as their API default for existing callers, while Overview explicitly starts with plays. Metric, period, and top-N choices survive dashboard filter changes; a new import resets metrics to plays and the timeline period to weekly.

Movement compares full-library ranks. The week, month and year each compare the current period through the latest timestamp with the immediately preceding calendar period, even across a year boundary. Choosing a snapshot year sets that year's latest available timestamp for those three comparisons. All-time compares the latest accumulated ranking with the snapshot before the period selected in Latest listening snapshot began. Equal values share competition ranks. Missing calendar periods are not skipped, and incomplete periods are not normalized to the previous period's duration. Points are recomputed within each compared snapshot using Top list scoring.

### Insights delivered

- broad scale and intensity of listening behavior
- concentration and replay behavior
- comparative ranking shifts by selected metric

### Interactive elements

- timeline metric selector and aggregation toggle
- top-N buttons (10/25/50)
- sort selectors per top list
- row click opens detail modal

Run the Overview and detail regression tests with `node --test tests/overview.test.mjs tests/detail.test.mjs tests/day-detail.test.mjs`.

## Trends

### What user sees

- listening clock (polar)
- weekday/month/season distributions
- start/end reason distributions
- platform/country distributions (country plays use a logarithmic X axis, including countries with just one play)
- yearly evolution
- skip-rate trend chart with granularity controls
- weekday-hour heatmap bubble plot

### Data used

Filtered full dataset (music + podcast where relevant to generic dimensions).

### Transformations

- `calculateTemporalDistribution`
- `calculateSeasonDistribution`
- `calculateDistributionPercent`
- `calculateSkipRateTrend`
- `calculateWeekdayHourMatrix`

### Insights delivered

- when/where/on-what-device listening occurs
- behavior around starts/ends/skips
- macro temporal rhythm and seasonality

### Interactivity

- skip trend granularity: day/week/month/year
- tooltips expose counts and percentages

## Streaks

### What user sees

- hero cards for longest/current streak and best periods
- milestone badges
- calendar heatmap with year selector
- top streaks and longest absence lists for artists/tracks/albums
- Choose daily (default) or Monday-Sunday weekly streaks, the number of items per list (default 15), and whether to show only ongoing streaks and absences.
- **Ongoing** badges use the last imported day, or its week for weekly streaks, never the computer's current date. Ongoing-only mode shows the current streak even when an older record was longer. Absences always use calendar days.

### Data used

Filtered dataset and date-level calendar aggregates. The Streaks tab uses the full import's latest date as its reference even when filters end earlier. Weekly streaks require at least one listen in each consecutive week; the configured streak gap applies to daily streaks only. Absences include trailing days after the last play (also for items played only once), but never days before first listening. When equal records exist, the ongoing one is preferred.

### Transformations

- `calculateListeningStreaks`
- `calculateArtistDailyStreaks`, `calculateTrackDailyStreaks`, `calculateAlbumDailyStreaks`
- `calculateArtistGapStreaks`, `calculateTrackGapStreaks`, `calculateAlbumGapStreaks`
- `calculateBestPeriods`
- `buildCalendarData`

### Insights delivered

- consistency patterns
- comeback gaps for top entities
- best-day/week/month/year performance windows

### Interactivity

- calendar year navigation
- expandable streak and gap views

## Deep Dive

### What user sees

- A compact listening-rhythm and session snapshot, scoped explicitly to filtered music.
- A **Songs & artists** section: artists across recorded years, daily repeats, and frequently skipped songs.
- **Artists across the years** accepts a minimum number of plays or minutes per artist per year; years below the threshold do not count.
- A searchable **Transition tree** starts from a song, artist credit, or album and shows the five most frequent branches per node, up to three changes deep.
- One **What comes next?** list with a songs/artists/albums selector, instead of three repeated transition sections.
- Secondary **Frequent short listens**, **Session patterns**, and **More history** disclosures retain short-listen rankings, session distributions/openers/closers, yearly artist variety, and busiest days without crowding the default view.

### Data used

Filtered music events and sessionized sequence data.

### Transformations

- `calculateDeepInsights`
- `calculateListeningChains`
- `calculateListeningSessions`

### Algorithms behind insights

- loyalty: distinct-year coverage by artist, optionally requiring a minimum of plays or minutes in each year; collaborations credit each recognized artist.
- frequent short listens (store field `hiddenGems`): plays >= 20 and avg duration < 2.5 min; not evidence of favourite songs or complete plays
- abandoned tracks: high skip rate with minimum play count
- replay kings: same track repeated >= 3 times/day
- chain transitions: previous-to-next changes within <= 30 min timestamp gaps; song/album identities include artists. Percentages use outgoing changes from that source, excluding repeats, not all plays. Album changes do not imply completion.
- transition tree: displays connected nodes from top to bottom; scroll horizontally for wider trees. **Fullscreen** expands the panel (Escape exits), and **Download image** saves the entire displayed tree as a scalable SVG, including offscreen branches, labels and percentages. Each branch has a **Set as root** button to explore all transitions from that item; this clears the starting-item search and synchronizes the root selector without changing dashboard filters. Clicking the item name still opens details, exiting fullscreen first if necessary. It counts contiguous paths in the filtered music within the same sessions, not independent pairwise predictions. Each percentage uses all observed outgoing changes after that exact path, including branches outside the displayed top five; session endings, missing items and immediate repeats are excluded. Artist nodes use Spotify's recorded credit.
- sessionization: contiguous plays under the same threshold, including single-play sessions; duration is summed listened minutes, not elapsed time

### Interactivity

- Keyboard-accessible song/artist/album buttons open full-history details.
- Transition selection and expanded disclosures survive filtered rerenders.

## F1 Championship

### What user sees

- championship mode selector (artists/tracks/albums)
- season selector
- score weight slider (minutes vs plays)
- standings table with sortable columns
- week-by-week top-10 inspection
- one-week #1s: participants whose only weekly top-10 appearance across the full import was at #1, with the week shown
- evolution charts (monthly/weekly cumulative)
- all-time records and yearly podium table

### Data used

Filtered music events grouped weekly.
The one-week #1 list instead uses the full imported music history across all seasons, regardless of dashboard filters or the selected season. It uses the current mode and score weight; the latest week's eligible winner is included even though no later weeks have been observed.

### Transformations and scoring

- `calculateF1Championship`
- weekly rank score:
  - normalize minutes and plays per week
  - weighted composite score
- F1 points map: `[25,18,15,12,10,8,6,4,2,1]`
- fastest-lap bonus:
  - largest single-session play in week
  - bonus applies only if entity is in weekly top 10

### Insights delivered

- season and all-time dominance
- contender consistency and streaks
- weekly competition context and turning points

### Interactivity

- mode/year/week navigation
- sortable standings/all-time/week tables
- dynamic weight slider with immediate recomputation

## Wrapped

### What user sees

- yearly story hero metrics
- trend pills vs previous year
- persona, peak, consistency/discovery cards
- quarter momentum, daypart DNA, monthly new-artist rhythm
- top songs/artists/albums lists
- Each ranking item's percentage and bar show its share of **all music plays in the selected year**, not just the Top 5. Podcast shares use all podcast plays in the year instead.
- monthly listening volume chart for the selected year only (no previous-year series)
- top 5 songs or artists by plays for each month of the selected year, with artist names, play counts and clickable details; months without music are explicitly marked
- Monthly Top 5 percentages and bars use that month's **total music plays**, including music outside the Top 5.

### Data used

Selected year from full dataset.

### Transformations

- `calculateWrappedStats`
- year-over-year deltas
- quarter splits and half-year comparisons
- streak and concentration metrics
- discovery percentages vs previously seen artists/tracks

### Insights delivered

- compact narrative summary of a selected year
- growth/decline vs previous year
- taste concentration and behavior profile

### Interactivity

- wrapped year selector
- clickable top lists open detail modal

## Game

### What user sees

Nine game modes:

- Higher or Lower
- Guess the Year
- Complete the Chain
- First Listen Order
- Guess the Artist
- Musical Detective
- Build Your Timeline
- Song Puzzle
- Artist Puzzle

### Data used

`window.spotifyData.full` (primarily music entries).

### Transformations

- compares listening totals and first-listen dates, excluding ties; rounds progress from larger differences to closer comparisons
- Guess the Year uses years with listening activity and requires a unique most-played year
- Complete the Chain asks for the most frequent different next track within 30 minutes, distinguishing artists and introducing more challenging distractors in later rounds
- Guess the Artist asks who performed a track, excluding titles associated with more than one artist in the history
- Musical Detective chooses its answers and options from the top 50 artists by all-time plays. Its clues include first and last listen years, peak years, all-time and current-month ranks by plays, rank by listening minutes in the last listened year, listening days, observed unique albums, active years, plays, minutes, skip rate and average minutes per play. Rank clues are shown only for positions 1–50. Monthly ranks use the local calendar month through today; annual ranks use unrounded minutes, and tied totals share ranks. When at least two immediate transitions are recorded, it can also name a top-50 artist most frequently preceding the answer: consecutive music plays must be within 30 minutes, have different artist credits with no overlap, and not be separated by a podcast. Equal timestamps are excluded, and tied predecessors are identified. Skips follow the analysis settings. Early rounds also show distinct songs and plays per peak year; playlist contents are not available in streaming exports.
- Build Your Timeline places songs on a horizontally scrollable timeline by first-listen date or unique most-played year. Select a position between songs; tied dates can be placed in either order, and tracks tied across peak years are excluded from the year mode.
- Song Puzzle randomly selects a track from the library's top 200 songs for each game, avoiding an immediate repeat when possible. In six attempts, compare artist, album, plays, rounded minutes, skip rate, average minutes per play, first-listen year and peak year with the target. Search covers the full song library; suggestions exclude earlier guesses and filter by plays, rounded minutes, artist and album clues. Artist and album comparisons are green for a match and red for a difference; albums match by name and credited artist, including any observed album for a track. An unavailable album clue does not filter candidates. Skips follow the analysis settings; averages use unrounded listening time. Comparisons use the displayed precision. Matching any tied peak year counts; arrows indicate whether the target is higher or lower.
- Artist Puzzle selects from the top 200 artists by plays and searches all artists. It compares plays, unique songs, observed unique albums, active years, all-time rank and first and last listen years. Album counts are unavailable when no album names are recorded. Collaborations are credited to each recognized artist. Its suggestions filter only by plays. Both puzzles can be restarted without a limit.
- ambiguous chains are excluded; games stop with a clear message if there are not enough usable questions
- tracks score, streak, accuracy, best streak

### Insights delivered

- gamified self-validation of listening knowledge

### Interactivity

- mode/category/round setup
- per-round choice buttons
- end-screen with stats and replay options

## Explorer

### What user sees

- searchable streaming history table with sortable column headers
- matching-play counts, listening minutes and artist counts
- expandable summary, discovery timeline and recent listening sessions
- CSV export of all matching rows in the selected order

### Data used

Filtered music dataset.

### Transformations

- sessionization via `calculateListeningSessions`
- first-play discovery derivation by entity key
- client-side table operations with page windowing

### Insights delivered

- row-level auditability and exportability
- session-level context on top of event logs

### Interactivity

- combined text, artist, song, album, platform, country, date, hour, duration and status filters
- date ranges use calendar pickers with clear buttons; reversed ranges are rejected
- sortable columns, configurable page size and direct page navigation
- filters and sort remain selected when returning to Explorer; Reset filters clears table filters
- CSV includes country; summary/discovery/sessions use dashboard filters, not table filters

## Viewer

### What user sees

Animated progression/race chart system for top entities over time.
Playback interpolates between periods: lines extend continuously and bars move
and change length as rankings evolve. The timeline and values between periods
are visual interpolation, not additional listening data.

### Data used

Filtered music dataset with user-selected parameters.

### Transformations

- `calculateViewerAccumulatedSeries`
- supports:
  - entity: artist/album/track
  - metric: minutes/plays/points
  - value mode: accum/rolling/period/simple
  - granularity: day/week/month/year
  - date range and top-X

### Insights delivered

- trajectory dominance changes over time
- ranking dynamics and accumulation behavior

### Interactivity

- build/play/pause/reset
- speed slider
- scrubber + step navigation
- chart mode line/bar
- lock camera scaling option (fixed across the selected series)
- export the complete line or bar animation as a silent 1280×720 WebM video,
  at the selected playback speed; recording runs in real time in the browser.
  Keep the Viewer and browser tab open during export. WebM/MediaRecorder and
  canvas capture support are required; the export can be cancelled.

## Podcasts

### What user sees

- podcast KPI grid
- top shows and top episodes charts
- podcast timeline with granularity controls
- hour/weekday charts
- yearly growth bars
- replayed episodes, binge days, discovered shows lists

### Data used

Podcast entries (`isPodcast` or episode/show fields).

### Transformations

- show and episode aggregations
- completion rates
- listening streaks and active-day summaries
- timeline grouping day/week/month/year

### Insights delivered

- podcast-specific consumption profile
- show loyalty, binge behavior, replay tendencies

### Interactivity

- chart click-to-show-detail
- timeline granularity toggles
- clickable show/episode lists

## Compare

### What user sees

- Mode selector: artists, songs, albums, or years. Song/album identities include their artist.
- Song/album/year modes show key listening metrics, available listening dates, shared artist-qualified songs, monthly volume and cumulative monthly plays/minutes, with swap and metric controls.
- Year comparisons always use the full imported music history, ignoring all dashboard filters; months align January through December. Totals reflect each year's available history, not equal-duration samples.
- artist A vs artist B selector
- side-by-side overview of key metrics and cumulative listening chart
- expandable scorecard, weighted verdict and scoring settings
- expandable listening profiles, recent weekly duel and timeline/platform details

### Data used

Filtered music entries for selected artists.

### Transformations

- `calculateArtistComparison`
- summary feature vectors for each artist
- weekly duel scoring (3/1/0 style)
- overlap (shared/exclusive tracks/albums, Jaccard-like percentages)
- weighted rule-based verdict engine
- distribution quantiles for session-like daily minutes

### Insights delivered

- side-by-side listening profiles, with configurable rule-based verdicts
- album-title matches are not necessarily shared releases

### Interactivity

- random similar pair selection
- strict winner mode
- metric weight editing and reset
- race metric switching (minutes/plays/points)

## Calendar

### What user sees

- year/month/week calendar modes
- heat/intensity coloring by plays/day
- period stats ribbon
- per-day detail drawer with full event list

### Data used

Filtered dataset mapped to date-indexed aggregates.

### Transformations

- `buildDayMap`-style day aggregation in tab module
- period summaries: plays, duration, active days, unique entities
- day detail includes track/podcast names, reason start/end, durations

### Insights delivered

- calendar-native view of consistency and burst days
- high-resolution daily audit trail

### Interactivity

- prev/next/today navigation
- year/month/week toggles
- day-click detail overlay

---

## Visualization Layer

### Core library

Chart.js v4 with:

- `chartjs-plugin-datalabels`
- `chartjs-adapter-date-fns`

### Visual primitives used

- line charts (timelines, evolution curves)
- bar charts (top lists, grouped comparisons)
- doughnut charts (reason/platform distributions)
- polar area (hour clock)
- bubble chart (weekday-hour density)

### Interactivity model

- hover tooltips with computed context
- dynamic chart recreation to prevent stale instances
- clickable list/chart items feeding detail modal
- control-driven re-render (granularity, top-N, metric mode)

### Why these visual choices are useful

- bars for ranking clarity and magnitude comparison
- lines for temporal progression and trend continuity
- doughnut/polar for proportional and cyclical interpretation
- bubble matrix for quick hotspot detection in periodic behavior

---

## Data Engineering Details

### Cleaning steps

- invalid timestamps removed
- entries below minimum duration removed
- optional exclusion of podcast/offline/incognito events
- null/empty entity names filtered in entity-level ranking paths

### Missing values and null handling

- unknown platform/country/reason values mapped to fallback labels
- track/album/artist nulls excluded from relevant computations
- defensive defaults avoid divide-by-zero issues

### Noise handling

- session boundary threshold (default 30 min) reduces artificial cross-session transitions
- skip detection configurable by reason, time threshold, or union of both

### Aggregations

- daily, weekly (Monday-start), monthly, yearly rollups
- per-entity grouped stats (plays, minutes, skips, points)
- per-bucket distribution percentages

### Rolling windows and smoothing

Viewer tab supports rolling-mean mode with configurable window to smooth noisy period signals.

### Normalization

F1 scoring normalizes weekly plays and minutes before weighted blending:

- $score = w_{min} \cdot \frac{minutes}{max(minutes)} + w_{play} \cdot \frac{plays}{max(plays)}$

### Domain-specific metrics implemented

- skip rate
- active-day intensity
- streak lengths and longest absences
- year-over-year deltas
- overlap percentages and weighted comparison verdicts
- fastest-lap weekly bonus in F1 mode

---

## Machine Learning and Advanced Analytics Notes

### Current status

No predictive machine learning models are currently implemented.

### What exists instead

A robust rules-based and statistics-driven analytics layer provides:

- ranking engines
- weighted scoring systems
- distributional profiling
- sequence/session mining
- comparative scorecards

### Explicitly not implemented (today)

- regression forecasting
- clustering/PCA embeddings
- SHAP/feature attribution
- survival/churn modeling

### Recommended ML extensions (future)

- next-track recommendation baseline with Markov models
- temporal demand forecasting for listening volume
- unsupervised taste segmentation (artist/genre vectors)
- anomaly detection for unusual listening periods

---

## Forecast

The Forecast tab uses the last available listening date (not an invented current-year snapshot) and projects that year-end plus the following three years. Select artists/songs, minutes/plays/F1 points and annual/all-time totals. Finish probability is always top 5, with no selector. Forecast uses full imported history rather than dashboard filters. Upload a new ZIP to invalidate the cache.

- `js/forecast.js`: pure weekly aggregation, EWMA, seasonal volume projection, Monte Carlo and backtesting.
- `js/forecast-worker.js`: background computation and per-dataset/metric/entity/weight result cache.
- `js/tabs/forecast.js`: controls, rankings, simulation ranges, actual/predicted plays charts and validation tables.
- `tests/forecast.test.mjs`: synthetic tests; run `node --test tests/forecast.test.mjs` (Node 22+).

Artist and song detail modals have an optional, initially collapsed **Forecast - artist/song plays** section. Expanding it computes that entity's cumulative and monthly actual/predicted plays, with year and annual/all-time controls. The entity is included even when outside the main simulation candidate pool; same-named songs are distinguished by artist. Predictions use the full history's cutoff and validated model/baseline, run in a background worker, and are cached by entity and import settings. Closing or changing the detail invalidates pending UI requests without discarding reusable cached results.

Weekly buckets use local Mondays through Sundays. Short plays are retained for Forecast plays/skips, but plays under 30 seconds contribute zero minutes. Other import settings still apply. The eight latest complete weeks drive total volume, multiplied by prior-year monthly indices. Entity EWMA has a four-week half-life, brief peaks decay over eight to ten weeks, and 5,000 seeded simulations include variance, persistent shocks, obsession spikes and anonymous Q4 newcomers estimated from earlier annual top tens. Unknown future names cannot be predicted.

The simulation pool contains up to 80 known entities, including annual/all-time leaders and recent movers, plus newcomer slots. Other known entities remain a volume tail; their individual position probabilities are not simulated. Ranges are conditional P10-P90 simulations, not empirically calibrated confidence intervals. Cumulative charts show observed plays as a solid line and median predicted plays as a dashed line. Monthly charts use separate actual/predicted bars with one category per month, for the selected year or all time. Monthly predicted values are differences of cumulative medians, including observed plays in the partial cutoff month. Allocations are approximate at week boundaries; annual volume boundaries are exact. Future F1 fastest laps use historical session-size proxies.

Backtesting predicts 2023, 2024 and 2025 from data through October 1 inclusive and compares with observed December 31 rankings. Incomplete years are explicitly unavailable. Top-3/top-10 set overlap and tie-aware Spearman on the union of top tens are displayed against the frozen-current-ranking baseline. The hybrid is selected only if its average weighted score improves without reducing top-3 or top-10 overlap; otherwise the ranking and entity shares are kept at baseline, with position probabilities unavailable rather than fictitious certainty. Seasonal volume simulation still runs. This short-horizon validation does not establish three-year forecast accuracy.

## Technical Stack

### Frontend

- HTML5/CSS3/JavaScript (ES modules)
- Chart.js + plugins
- JSZip for client-side ZIP parsing
- WordCloud2.js (word cloud capability)

### Backend

- None required for browser app

### Optional/legacy analytics app

- Streamlit (`app.py`)
- pandas, matplotlib, seaborn, plotly

### Deployment model

- static-site compatible (any static file host)
- local run via lightweight static server

---

## How to Run the Project

## Option A: Main browser dashboard (recommended)

### Prerequisites

- modern browser (Chrome/Edge/Firefox)
- local static server (recommended for module/script compatibility)

### Steps

1. Clone or download this repository.
2. Start a static server from project root:

```bash
python -m http.server 8000
```

1. Open:

```text
http://localhost:8000
```

1. Upload your Spotify Account Data or Extended Streaming History ZIP from the landing screen.

## Option B: Streamlit prototype (`app.py`)

### Prerequisites

- Python 3.9+

### Install dependencies

```bash
pip install -r requirements.txt
```

### Run

```bash
streamlit run app.py
```

### Note

The Streamlit app and browser app are separate implementations. The browser app is the primary, feature-complete experience.

---

## Configuration and Tuning Parameters

Upload-time settings control ingestion semantics:

- `Minimum play time to count` (seconds)
- `Skip detection method`:
  - reason-only
  - time-only
  - both
- `Skip time threshold` (seconds)
- `Top lists size`
- `Listening streak gap` (days)
- `F1 score weight` (plays vs minutes)
- `Exclude likely background sessions` (on by default)
- `Detection intensity`:
  - light: sessions of at least 90 minutes and score 82+
  - balanced (default): sessions of at least 45 minutes and score 75+
  - strong: sessions of at least 30 minutes and score 65+
- include toggles:
  - podcasts
  - offline plays
  - incognito plays

The AFK-like detector scores playback continuity, skip rate, session duration, and dominant-artist share; sessions need at least three tracks. Stronger intensity catches more possible background sessions and can also remove real passive listening. The detector only infers background-like listening from the export; it cannot confirm whether the listener was away.

These settings materially change downstream KPIs and should be considered part of experiment/config metadata when sharing results.

---

## Performance Characteristics

### Current performance strategy

- one-time parse and normalization on upload
- in-memory filtered view for fast iterative interactions
- lazy render for heavy tabs (streaks, deep dive, F1, explorer, viewer, compare, calendar, podcasts)
- chart instance reuse policy via explicit destroy/recreate to prevent memory leaks
- paginated table rendering in Explorer

### Scaling considerations

Very large history exports can increase:

- initial parse latency
- memory footprint
- rerender cost when many filters/tabs are triggered together

### Optimization opportunities

- web worker offloading for ETL and heavy aggregations
- memoized selectors for repeated derived datasets
- incremental chart updates where feasible
- virtualized tables for very large row counts

---

## Limitations and Known Issues

- Calendar streak year extraction in `streaks` tab currently references `endTime` for year derivation; this may not exist on normalized events and can affect year toggles.
- Explorer tab includes a word-cloud function that may not be wired in all render paths.
- No automated test suite is included yet.
- No server-side persistence; all analytics reset on page refresh.

---

## Security and Privacy Notes

- Core analytics processing is client-side and local in browser memory.
- Uploaded ZIP contents are not sent to an app backend by this project.
- `index.html` contains no analytics/tracking script. Spotify history remains in browser memory and is never uploaded.

---

## Future Improvements

1. Expand integration coverage for upload-to-dashboard and browser smoke scenarios.
2. Introduce typed schema validation for Spotify event payloads.
3. Move heavy transforms to Web Workers for large datasets.
4. Add snapshot/export for dashboard state and reproducible analysis configs.
5. Add true ML modules (forecasting, clustering, recommendation prototypes).
6. Add CI checks and linting/format pipeline.
7. Provide explicit data dictionary page in-app.

---

## Project Structure Reference

```text
SpotifyStats/
├── index.html                # Main static dashboard shell
├── style.css                 # Global styles
├── js/
│   ├── main.js               # Bootstrap, upload flow, global filters, tab routing
│   ├── store.js              # ETL + analytics engine
│   ├── charts.js             # Chart rendering helpers
│   ├── ui.js                 # High-level render orchestration
│   ├── detail.js             # Detail modal and entity drill-down
│   └── tabs/
│       ├── overview.js       # KPIs + top lists + timeline
│       ├── trends.js         # Temporal and distribution analytics
│       ├── streaks.js        # Streaks, gaps, achievements, heatmap
│       ├── deepdive.js       # Behavioral insights + chains + sessions
│       ├── f1.js             # Championship ranking experience
│       ├── wrapped.js        # Annual wrapped narrative
│       ├── game.js           # Gamified quiz modes
│       ├── explorer.js       # History table + discovery + CSV export
│       ├── viewer.js         # Animated progression/race visualizer
│       ├── podcasts.js       # Podcast-specific analytics
│       ├── compare.js        # Artist-vs-artist analytics duel
│       └── calendar.js       # Calendar navigation and day detail
├── app.py                    # Streamlit alternative/prototype implementation
└── requirements.txt          # Python dependencies for Streamlit path
```

---

If you want, the next step can be a second document focused on contributor workflows (coding standards, adding a new tab, extending `store.js` safely, and writing regression tests for metric functions).
