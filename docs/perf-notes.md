# Performance notes (living document)

Dedicated performance and design-quality pass, started 2026-12-18. Every change below has a number behind it. Raw harness output lives in `docs/perf-results/<stage>/*.json`; tables are generated with `node scripts/perf/table.mjs`.

## How to measure

| Command                      | What it runs                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run perf`               | Headless Chrome + in-memory mock backend, all scenarios (S1–S9)                                        |
| `npm run perf -- --headed`   | Same, in a visible Chrome app window on the real display (vsync-accurate)                              |
| `npm run perf:tauri-dev`     | Debug Tauri binary + Vite, real SQLite in an isolated `XDG_DATA_HOME`                                  |
| `npm run perf:tauri-release` | Release binary built with `VITE_DEV_PERF=1` (add `--build` to rebuild, `--env KEY=1` for WebKit flags) |
| `npm run perf:startup`       | S10: release cold/warm start and idle RAM (PSS from `/proc/*/smaps_rollup`)                            |

Add `--check` to fail on the budgets in `scripts/perf/budgets.json`, `--json <file>` to save raw results, `--scenarios S1,S5` to run a subset, `--verbose` to echo the app's output. `node scripts/perf/run.mjs check <file>` applies the budgets to saved results; `npm run check:bundle` checks gzipped bundle sizes (CI).

The instrumentation (`src/editor/devPerf.ts`, `src/dev/perf/*`, `src/dev/mock*`) is enabled only when `import.meta.env.DEV` is true or the build sets `VITE_DEV_PERF=1`, and at runtime only with `?devPerf=1` (or `VITE_DEV_PERF=1`). In a normal production build every hook body is behind a compile-time `false` and the harness, mock and startup modules are never imported.

### What the numbers mean

- **Frames**: `requestAnimationFrame` deltas during a scenario capture. `>16.7/>33/>50` count deltas over those thresholds. `dropped` counts missed vsyncs relative to the measured refresh interval. It is only meaningful when rAF is vsync-locked; see the WebKit flag results.
- **Key-to-paint**: time from the input (or the programmatic action) to the first task that runs after the next rendering update (rAF, then a `MessageChannel` message). This is the standard proxy when presentation timestamps are unavailable. For trusted physical/XTest input it starts at `event.timeStamp`.
- **Typing (S1)** is driven through ProseMirror's own text-input path (`handleTextInput` props, then `insertText`) at ~33 characters/s. That skips the DOM `beforeinput`/mutation step a physical keypress adds.
- **Long tasks**: Chrome reports them (`longtask` entry type) and the harness labels each with the overlapping spans (ProseMirror dispatch, React commit, decoration build, IPC callback). **WebKitGTK 2.52 does not support `longtask` or `long-animation-frame`**, so for Tauri the proxies are frames over 50 ms and spans over 16 ms (`slowSpans`).
- **React commits** come from `<Profiler>`. Production React disables profiling, so commit counts are reported from dev/Chrome runs only (release shows 0 by construction).

## Environment (recorded 2026-12-18)

| Fact                | Value                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS / session        | Ubuntu 26.04, GNOME on Wayland (`XDG_SESSION_TYPE=wayland`), app forced to XWayland by `GDK_BACKEND=x11` (`src-tauri/src/main.rs`)                                                                                                                                                                                     |
| GPU / renderer      | `glxinfo -B`: NVIDIA GeForce RTX 3050, driver 595.112.07, direct rendering: yes. **Hardware GL, not llvmpipe.**                                                                                                                                                                                                        |
| WebKitGTK           | `libwebkit2gtk-4.1-0` 2.52.6 (UA: AppleWebKit/605.1.15)                                                                                                                                                                                                                                                                |
| XWayland            | 24.1.10                                                                                                                                                                                                                                                                                                                |
| Display             | DP-1 2560×1440 @ **74.84 Hz** (13.36 ms frame budget), scale 100% (`devicePixelRatio` 1). Mutter features: `scale-monitor-framebuffer`, `xwayland-native-scaling`. Only one display/scale was available; 125/150/200% were not tested (changing the desktop scale is outside this task's remit).                       |
| Chrome (comparison) | 159.0, same display                                                                                                                                                                                                                                                                                                    |
| CPU / RAM           | 32 threads, 63 GB                                                                                                                                                                                                                                                                                                      |
| Machine limit found | `fs.inotify.max_user_instances=128` is exhausted by other software, so Vite and the Tauri CLI watchers fail with EMFILE. The perf runner therefore uses polling Vite and runs `cargo run`/`cargo build --release --features tauri/custom-protocol` directly (exactly what `tauri dev` / `tauri build --no-bundle` do). |

## Budgets

| Budget                                      | Target                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| Typing, toggle, priority, profile switch    | key-to-paint p95 ≤ 50 ms; frame p95 ≤ 16.7 ms; no long tasks > 50 ms, at 1000 tasks |
| Hide/show slide, settings changes, overlays | no dropped frames                                                                   |
| Resize drag                                 | no stalls; persisted only on resize end                                             |
| Cold start (release)                        | ≤ 1.0 s to first interactive, no flash                                              |
| Search                                      | results ≤ ~100 ms after last keystroke at 10k tasks                                 |

## Stage 0: baseline (commit `perf: add scripted performance harness`)

### Headline findings

1. **The duplicate autocomplete IPC no longer exists.** Typing 200 characters makes **0 IPC calls per keystroke**. The whole burst produces one debounced `update_task` (plus one `spell_check_words` when a new word appears), i.e. 0.005–0.01 IPC per character. The per-keystroke `suggest_completion` call was replaced in `70a8bba` by the in-memory `suggestionEngine` (`src/editor/suggestionEngine.ts`), called synchronously from `src/editor/extensions/ghostText.ts` plugin `apply`. The Rust `autocomplete.query` timing line no longer exists. The only remaining frontend reference was the dead `suggestCompletion` wrapper in `src/store/ipc.ts` (no callers). The "2–4 queries per keystroke" evidence predates that commit.
2. **WebKitGTK paces rAF at ~60 Hz on this 74.84 Hz display; Chrome paces at 75 Hz.** Same machine, same scenarios: Tauri frame p50 is 16 ms, headed Chrome 13.3 ms with zero deltas over 16.7 ms. Against its own 60 Hz cadence WebKit drops essentially nothing (max ≤ 21 ms in every release scenario). So the app is at most one 60 Hz frame behind on screen, and the 75 Hz cadence is unreachable in WebKitGTK/XWayland whatever the app does.
3. **Typing meets budget in the release build at 1000 tasks**: key-to-paint p95 17–18 ms, frame max 17 ms, zero frames over 33 ms, no slow spans.
4. **Misses**:
   - **Search** returns results 156–170 ms after the last keystroke (budget ~100 ms). Most of that is the 150 ms debounce in `src/search/SearchOverlay.tsx`; the backend query is sub-millisecond.
   - **First open of Settings (91 ms) and of Ctrl+K (51 ms)** in WebKit. Later opens take 5–8 ms. Chrome's first open is 6–8 ms, so this is WebKit's cold style/layout of a newly mounted subtree.
   - **Cold start ≈ 0.99 s to first paint, ≈ 1.05 s to interactive**: about 410 ms before the webview's JS starts, 80 ms for React content, then about 500 ms until the first composited frame.
   - **React still commits during typing** (Chrome dev: 0.29–0.41 commits per character on `editor` + `app-shell`). Target is 0. Investigated in Stage 2.
5. **WebKit flags change the measurement, not the smoothness.** `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `WEBKIT_DISABLE_COMPOSITING_MODE=1` each make rAF fire unsynchronized to vsync (p50 3–8 ms). That makes the paint proxy read 2–5 ms because "after paint" no longer waits for a compositor frame. Frame p95/max stay at 16–17 ms, and there's no evidence of earlier on-screen presentation. They do lower memory (web process PSS 140–158 MB vs 207 MB). **Not adopted**; see Stage 3.

### S1–S9 (dev and release Tauri, headed Chrome)

| Runtime              | Scenario                           | Frame p50/p95/p99/max ms | >16.7/>33/>50 | Key-to-paint p50/p95/max ms                                                             | IPC            | React commits  |
| -------------------- | ---------------------------------- | ------------------------ | ------------- | --------------------------------------------------------------------------------------- | -------------- | -------------- |
| chrome-headed (mock) | S1 typing (10 tasks)               | 13.3/13.4/13.5/13.6      | 0/0/0         | type 6.8/13/13.6; tab-accept 13.3/13.4/13.4                                             | 2 (0.01/char)  | 58 (0.29/char) |
| chrome-headed (mock) | S1 typing (200 tasks)              | 13.3/13.4/13.5/13.5      | 0/0/0         | type 7/13.1/13.7; tab-accept 13.4/13.6/13.6                                             | 1 (0.005/char) | 78 (0.39/char) |
| chrome-headed (mock) | S1 typing (1000 tasks)             | 13.3/13.4/13.5/13.5      | 0/0/0         | type 6.9/13.1/13.7; tab-accept 13.5/13.5/13.5                                           | 1 (0.005/char) | 82 (0.41/char) |
| chrome-headed (mock) | S2 checkbox toggle (200 tasks)     | 13.3/13.4/13.5/13.6      | 0/0/0         | checkbox 7.8/12.4/12.4                                                                  | 20             | 62             |
| chrome-headed (mock) | S3 priority change (200 tasks)     | 13.3/13.4/13.5/13.5      | 0/0/0         | priority 10.5/11.7/11.7                                                                 | 8              | 30             |
| chrome-headed (mock) | S4 profile switch + All view       | 13.3/13.4/13.5/13.5      | 0/0/0         | profile-switch 7/13.2/13.2; all-view-open 9.8/9.8/9.8; filter-change 12.5/15.1/15.1     | 32             | 166            |
| chrome-headed (mock) | S5 Ctrl+K search (10k corpus)      | 13.3/13.4/13.5/13.5      | 0/0/0         | ctrl-k-open 5.3/6/6; search-results 173.6/176.8/176.8; overlay-close 2.2/3.3/3.3        | 3              | 195            |
| chrome-headed (mock) | S6 settings open/change/close      | 13.3/13.4/13.5/13.5      | 0/0/0         | settings-open 6.5/7.8/7.8; settings-change 8.6/10.4/10.5; settings-close 10.1/10.2/10.2 | 20             | 70             |
| chrome-headed (mock) | S7 hide (slide out)                | 13.3/13.4/13.5/13.5      | 0/0/0         | –                                                                                       | 1              | 2              |
| chrome-headed (mock) | S7 show (slide in)                 | 13.3/13.4/13.5/13.5      | 0/0/0         | –                                                                                       | 1              | 2              |
| chrome-headed (mock) | S8 resize (container width)        | 13.3/13.4/13.5/13.5      | 0/0/0         | –                                                                                       | 0              | 178            |
| chrome-headed (mock) | S9 scroll (1000 tasks)             | 13.3/13.4/13.5/13.5      | 0/0/0         | –                                                                                       | 0              | 612            |
| tauri-dev            | S1 typing (10 tasks)               | 16/17/17/19              | 39/0/0        | type 8/17/17; tab-accept 17/17/17                                                       | 2 (0.01/char)  | 10 (0.05/char) |
| tauri-dev            | S1 typing (200 tasks)              | 16/17/17/17              | 40/0/0        | type 7/17/18; tab-accept 17/17/17                                                       | 1 (0.005/char) | 16 (0.08/char) |
| tauri-dev            | S1 typing (1000 tasks)             | 16/17/17/17              | 44/0/0        | type 12/17/19; tab-accept 17/17/17                                                      | 1 (0.005/char) | 16 (0.08/char) |
| tauri-dev            | S2 checkbox toggle (200 tasks)     | 16/17/18/21              | 27/0/0        | checkbox 15/23/23                                                                       | 20             | 74             |
| tauri-dev            | S3 priority change (200 tasks)     | 16/17/17/17              | 7/0/0         | priority 13/14/14                                                                       | 8              | 20             |
| tauri-dev            | S4 profile switch + All view       | 16/17/17/28              | 26/0/0        | profile-switch 7/8/8; all-view-open 14/14/14; filter-change 17/18/18                    | 32             | 154            |
| tauri-dev            | S5 Ctrl+K search (10k corpus)      | 16/17/17/17              | 22/0/0        | ctrl-k-open 7/52/52; search-results 185/187/187; overlay-close 9/9/9                    | 3              | 195            |
| tauri-dev            | S6 settings open/change/close      | 16/17/17/17              | 37/0/0        | settings-open 6/105/105; settings-change 5/8/17; settings-close 3/4/4                   | 20             | 70             |
| tauri-dev            | S7 hide (slide out)                | 16/17/17/17              | 1/0/0         | –                                                                                       | 1              | 2              |
| tauri-dev            | S7 show (slide in)                 | 16/17/20/20              | 3/0/0         | –                                                                                       | 2              | 2              |
| tauri-dev            | S8 resize (GTK set_size per frame) | 13/18/18/21              | 34/0/0        | –                                                                                       | 256            | 150            |
| tauri-dev            | S9 scroll (1000 tasks)             | 16/17/17/18              | 18/0/0        | –                                                                                       | 0              | 478            |
| tauri-release        | S1 typing (10 tasks)               | 16/17/17/17              | 34/0/0        | type 10/16/17; tab-accept 16/17/17                                                      | 2 (0.01/char)  | 0 (0/char)     |
| tauri-release        | S1 typing (200 tasks)              | 16/17/17/17              | 37/0/0        | type 11/17/18; tab-accept 17/17/17                                                      | 1 (0.005/char) | 0 (0/char)     |
| tauri-release        | S1 typing (1000 tasks)             | 16/17/17/17              | 35/0/0        | type 11/17/18; tab-accept 17/18/18                                                      | 1 (0.005/char) | 0 (0/char)     |
| tauri-release        | S2 checkbox toggle (200 tasks)     | 16/17/17/17              | 20/0/0        | checkbox 15/17/17                                                                       | 20             | 0              |
| tauri-release        | S3 priority change (200 tasks)     | 16/17/17/17              | 7/0/0         | priority 13/14/14                                                                       | 8              | 0              |
| tauri-release        | S4 profile switch + All view       | 16/17/17/18              | 27/0/0        | profile-switch 6/10/10; all-view-open 6/6/6; filter-change 16/17/17                     | 32             | 0              |
| tauri-release        | S5 Ctrl+K search (10k corpus)      | 16/17/17/17              | 20/0/0        | ctrl-k-open 8/51/51; search-results 173/186/186; overlay-close 9/10/10                  | 3              | 0              |
| tauri-release        | S6 settings open/change/close      | 16/17/17/17              | 37/0/0        | settings-open 5/91/91; settings-change 5/8/8; settings-close 3/6/6                      | 20             | 0              |
| tauri-release        | S7 hide (slide out)                | 16/21/21/21              | 3/0/0         | –                                                                                       | 1              | 0              |
| tauri-release        | S7 show (slide in)                 | 16/17/17/17              | 5/0/0         | –                                                                                       | 1              | 0              |
| tauri-release        | S8 resize (GTK set_size per frame) | 13/16/18/18              | 14/0/0        | –                                                                                       | 256            | 0              |
| tauri-release        | S9 scroll (1000 tasks)             | 16/17/17/19              | 17/0/0        | –                                                                                       | 0              | 0              |

Headless Chrome (`npm run perf`) is capped at 60 Hz; its numbers match headed Chrome's work counts and are used for CI-style regression checks, not smoothness claims.

### WebKit environment flags (release build, each flag alone)

| Variant                             | S1 1000 key-to-paint p50/p95 | S1 1000 frame p50/p95/max | S9 scroll frame p50/p95/max | Web process PSS | Notes                                         |
| ----------------------------------- | ---------------------------- | ------------------------- | --------------------------- | --------------- | --------------------------------------------- |
| defaults                            | 11/17 ms                     | 16/17/17                  | 16/17/19                    | 207 + 82 MB     | vsync-locked at 60 Hz                         |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1`  | 2/4 ms                       | 8/16/17                   | 3/16/17                     | 140 + 59 MB     | rAF unsynchronized; "dropped" counter invalid |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1` | 2/3 ms                       | 8/16/17                   | 3/16/17                     | 158 + 59 MB     | same pattern                                  |

### S10 startup and memory (release, `npm run perf:startup`, 6 runs)

| Run                | Process → first paint | Process → interactive | PSS total (dev-notes + WebKitWeb ×2 + Network) |
| ------------------ | --------------------- | --------------------- | ---------------------------------------------- |
| fresh data dir     | 992 ms                | 1043 ms               | 281 MB                                         |
| warm (median of 5) | 988 ms                | 1048 ms               | 337 MB (131 + 137 + 73 + 14)                   |

Breakdown from the startup marks: process start → webview time origin about 410 ms; → React content in DOM +80 ms; → first rAF/paint +about 500 ms. An earlier series showed two 6.5 s launches right after the first harness runs. That didn't recur in 8 later launches; it's recorded as unexplained.

Bundle (production, no perf flags): JS 721 KB raw / **225 KB gz** (one chunk), CSS 22.6 KB / **5.3 KB gz**.

## Stage 1: typing path and data flow

What Stage 0 showed already done: zero IPC on the keystroke path (local suggestion snapshot, synchronous ghost text, incremental index updates on save), paragraph-scoped spellcheck with a per-word cache, 250 ms debounce and decorations mapped through transactions, a debounced task save (350 ms editor + 400 ms store, flushed on blur), a virtualized task list with FLIP reordering, and search cancellation by request id. Stage 1 fixed what the numbers still flagged.

| Change (commit)                                                               | Metric                                                             | Before                                  | After                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------ |
| Batched `insert_task` command (`perf: insert tasks with one batched command`) | S11 Enter → new task painted, 1000 tasks, release p50/p95          | 150 / 158 ms                            | **70 / 85 ms**                                               |
|                                                                               | IPC per Enter                                                      | 1 `create_task` + 49 `update_task`      | **1 `insert_task`**                                          |
| Local badge counts (`perf: update badge counts locally…`)                     | IPC per checkbox/priority click (S2/S3)                            | 2                                       | **1**                                                        |
| Search debounce 150 → 60 ms (`perf(search): …`)                               | results after last keystroke, 10k corpus, release                  | 156–170 ms                              | **72 ms** (painted p95 89 ms)                                |
|                                                                               | `search_tasks` calls per 14-character query                        | 1                                       | ~15 (each < 1 ms in SQLite, stale ones discarded)            |
| Focus new editor in a microtask (`perf: focus a newly activated…`)            | S11 in Chrome                                                      | 50 ms                                   | 33 ms (one frame)                                            |
| WAL, `synchronous=NORMAL`, page cache, `prepare_cached` (`perf(db): …`)       | 2000 task-update transactions (`write_benchmark`)                  | 67 µs/tx                                | 47 µs/tx                                                     |
|                                                                               | Hot query plans                                                    | indexed                                 | indexed; now guarded by `db::tests::hot_queries_use_indexes` |
| Save flushing                                                                 | pending debounced saves on panel hide / pagehide / document hidden | lost if the process quit within ~750 ms | flushed                                                      |

All other scenarios are unchanged within noise (typing key-to-paint p95 16–19 ms at 10/200/1000 tasks, frame max ≤ 24 ms everywhere). Full table: `docs/perf-results/stage1/tauri-release.json`.

### Finding: `beforeunload` throttles WebKitGTK to ~12 fps (did not reproduce on 2026-12-18; see Known issues)

The first Stage 1 build ran every note-view scenario at an **80 ms rAF cadence** (S9 scroll p50 80 ms) while the settings overlay stayed at 16 ms. A baseline binary under the same desktop conditions measured 16 ms, so it was the code. Bisecting the new page-lifecycle listeners: with `pagehide` + `visibilitychange` alone, S9 is at 16 ms; **adding a `beforeunload` listener alone brings back the 80 ms cadence.** The save flush therefore uses only `pagehide`, `visibilitychange` and the panel's own slide-out event. This is a hard rule in CONTRIBUTING.

### Not changed, with reasons

- **Web Worker for suggestions**: suggestion lookup is synchronous and below 0.1 ms per keystroke; a worker would add a message hop and could not paint ghost text in the same frame.
- **Spellcheck**: one `spell_check_words` per 200-character burst, only for unseen words; nothing to remove.
- **Search debounce of 120–150 ms** (suggested in the brief) cannot meet the ~100 ms budget by construction; 60 ms does.
- **Remaining S11 cost** (70/85 ms) was first attributed to mounting a fresh TipTap editor. Per-command IPC timing added in Stage 2 showed it was a 50 ms `insert_task` (FTS triggers scanning the index); see Stage 2.
- **Chrome-mock-only outlier**: one ~50 ms frame / 74 ms keystroke in S1 at 1000 tasks with no long task or slow span. It never appears in Tauri and is attributed to GC in the mock's structured-clone store.

---

## Stage 2: React, state, bundle (and the slow write Stage 1 missed)

Captures now also record the round-trip time of every IPC command (p50/p95/max), and the harness has a phase probe that splits an interaction into React commit / wait for frame / style+layout / paint. Both found problems the Stage 0 counters could not.

| Change (commit)                                                              | Metric                                              | Before       | After          |
| ---------------------------------------------------------------------------- | --------------------------------------------------- | ------------ | -------------- |
| FTS rows keyed by rowid, re-index only on text change (`perf(db): key FTS…`) | `insert_task` round trip, 1000-task note            | 50 ms        | **2 ms**       |
|                                                                              | S11 Enter → new task, release p50/p95               | 70 / 85 ms   | **22 / 36 ms** |
|                                                                              | `update_task` round trip (typing save, toggle)      | 2–9 ms       | 1–6 ms         |
| Active row's wrap no longer re-renders the list (`perf: stop re-rendering…`) | React commits per typed character (Chrome dev)      | 0.29–0.41    | **0.08–0.10**  |
| Idle pre-warm of overlays (`perf: pre-warm overlays…`)                       | first Ctrl+K open, release                          | 51 ms        | **11 ms**      |
|                                                                              | first settings open, release                        | 95–100 ms    | **25 ms**      |
| Plain-text editor schema, StarterKit and opener removed (`perf(bundle): …`)  | JS bundle (gz)                                      | 226 KB       | **199 KB**     |
|                                                                              | TipTap editor construction (Chrome / WebKitGTK avg) | 1.5 / 4.3 ms | 0.8 / 3.9 ms   |
|                                                                              | S11 release p50/p95                                 | 22 / 36 ms   | **21 / 25 ms** |
| Handle window gets its own 1 KB entry (`perf: give the handle window…`)      | handle web process PSS at startup                   | 71 MB        | **59.5 MB**    |
|                                                                              | total warm PSS after startup (3 runs)               | 357–360 MB   | **328 MB**     |
|                                                                              | warm interactive (startup harness)                  | 1158–1202 ms | 1083–1137 ms   |

Full results: `docs/perf-results/stage2/tauri-release.json` and `chrome-headed.json`. Every S1–S11 budget is met in the release build except one frame in S7 slide-in (below).

### Finding: the first overlay frame waits ~100 ms (corrected in Stage 3)

Phase probe for the first settings open (release): React commit 2 ms, forced style+layout 1 ms, paint < 1 ms, but **97 ms between the commit and the next animation frame**. Second and later opens take 4 ms. Stage 2 attributed this to first-use GPU work and hid it with an idle pre-warm render (11 / 25 ms first opens). **Stage 3 found the real cause: font lookup** (see "Startup: the first layout was fontconfig"). After switching to generic font families, first opens without any pre-warm take 18–19 ms (Ctrl+K) and 35–38 ms (settings), so the pre-warm was removed (`perf: remove the overlay pre-warm…`).

### Finding: S7 slide-in drops one frame on every build today

S7 slide-in shows one 25–50 ms frame in most runs. Bisect: today's HEAD, HEAD with the Stage 1 S7 code, and a fresh rebuild of the Stage 1 commit itself (`4b14609`) all show it, while the Stage 1 run recorded 0 dropped frames. It is therefore not a code regression but environment-dependent: the long frame is the one in which the hidden X11 window is re-mapped. Investigated in Stage 3.

### Not changed, with reasons

- **One shared TipTap editor across rows** (planned Stage 2.1): the microbenchmark (`E1`) shows construction at 3.9 ms average in WebKitGTK versus 0.45 ms for a state swap, but S11 already meets budget at 25 ms p95; the rewrite's risk (focus, history, StrictMode remounts) is not justified by ~3 ms.
- **Code-splitting the overlays**: settings, search and shortcut help total ~16 KB source (~3 KB gz, ~1.5% of the bundle). A lazy boundary would add a network/parse step to the first open for a negligible bundle saving. React DOM (204 KB minified) and ProseMirror/TipTap (~290 KB) are the bundle; neither is replaceable without a rewrite.
- **Remaining React commits while typing**: 4–5 saves per 200-character burst, each committing the editor once (logged twice because the `app-shell` profiler wraps `editor`). They fire when typing pauses, never per keystroke.
- **Scroll commits**: the virtualized list re-renders its window on every scroll frame (306 Profiler commits in S9). Frames stay within budget (Tauri p95 17 ms, max 25 ms), so this is left for later.
- **React commit counts in release builds are always 0**: production React does not run `Profiler` callbacks; commit counts come from Chrome/dev runs.
- **StrictMode**: kept in development. Production React does not double-invoke effects; all effects that subscribe to Tauri events or timers return cleanups (checked while touching them in Stages 1–2).

---

## Stage 3: rendering engine and decision gate

### Verdict

**The budgets are met in the release build on WebKitGTK, so the Electron spike was skipped (as the brief specifies).** With defaults, every S1–S11 scenario has frame p95 ≤ 17 ms, no long tasks, and key-to-paint p95 ≤ 26 ms (`docs/perf-results/stage3/tauri-release-defaults.json`). Where WebKitGTK/XWayland is the ceiling, it is in three specific places, each measured:

| Engine/WM ceiling                                    | Evidence                                                                                                                      | What we did                                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| rAF/compositing paced at 60 Hz on a 74.84 Hz display | Tauri frame p50 16 ms in every scenario; Chrome on the same display 13.3 ms. Against 60 Hz, WebKit drops essentially nothing. | Nothing app-side can change it. Accepted: one 60 Hz frame of latency at worst.                      |
| First frame of a newly shown overlay                 | First settings open: commit 2 ms, layout 1 ms, then **97 ms idle wait** for the frame; second open 4 ms; Chrome 6–8 ms.       | Not the engine after all: fontconfig lookups (below). Generic fonts: 18–19 / 35–38 ms, no pre-warm. |
| First frame after re-mapping the X11 panel           | 25–50 ms frame right after `show()`, on every build including a rebuild of the Stage 1 commit.                                | Slide-in starts two frames after the show: motion frames max 17–23 ms, 0 dropped over 6 runs.       |

### Mitigations measured

| Mitigation                                                       | Result                                                                                                                                                                                                                                                                                                                                                 | Decision                                                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Opaque vs transparent panel                                      | The panel is already opaque (`tauri.conf.json` `transparent: false`); only the 24×64 handle is transparent.                                                                                                                                                                                                                                            | Nothing to change.                                                                                   |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` (full harness, release)       | Web process PSS **213 → 142 MB**, handle **77 → 54 MB**; web process CPU over the whole harness **12.4 → 9.9 s**; worst frame 25 → 23 ms. But rAF is no longer vsync-locked (S1/S8/S9 p50 3–9 ms), so the dropped-frame counter and the paint proxy stop being meaningful, and on-screen smoothness (tearing, pacing) cannot be proven by the harness. | **Not adopted**: the presentation probe below shows it caps CSS animation at 60 Hz.                  |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1`                              | Same rAF pattern as above; PSS 158 + 59 MB (Stage 0). Disables accelerated compositing, which the transform-only animations rely on.                                                                                                                                                                                                                   | Not adopted.                                                                                         |
| Startup with DMA-BUF disabled                                    | Interactive 949–991 ms vs 1061–1066 ms, but both timestamps come from rAF, which fires early when unsynchronized: not a trustworthy gain.                                                                                                                                                                                                              | Not counted.                                                                                         |
| 200% scale (`GDK_SCALE=2`, app only; the desktop stayed at 100%) | All scenarios within budget except S6: **changing window level** (always-on-top ↔ desktop widget) produces one 77–80 ms frame (20–26 dropped at 60 Hz); every other setting stays at 17 ms. The command makes exactly the two `set_always_on_*` calls a switch needs. At 100% the same change has no long frame.                                       | Accepted: a window-manager restack of a 2× XWayland window, only on that setting change. Documented. |
| Fractional scaling blur                                          | Mutter runs with `xwayland-native-scaling`, so XWayland clients render at native resolution; no `GDK_SCALE`/`GDK_DPI_SCALE` override is needed. 125/150% desktop scales were not tested (changing the user's desktop scale is outside this task).                                                                                                      | No override added.                                                                                   |

### Presenting frames: DMA-BUF renderer on vs off

The harness measures rAF in the page, so it can't show what the window presents. `scripts/perf/presentation/run.sh` opens a bare WebKitGTK window (same engine, `GDK_BACKEND=x11`) with two bars moving 1200 px/s. One is a CSS transform animation, like all the app's motion; the other is moved from rAF, like main-thread updates. The script records the window by X window id at 75 fps and tracks the bar in every recorded frame. Content updating at 60 Hz on the 74.84 Hz display shows as about 22% repeated frames; content updating at the display rate shows almost none. Three 6 s runs per setting:

| Setting                            | CSS animation: repeated frames / step sd | rAF animation: repeated frames / step sd | Torn frames |
| ---------------------------------- | ---------------------------------------- | ---------------------------------------- | ----------- |
| defaults                           | **6.3–9.3% / 3.9–5.6 px**                | 22.4–24.1% / 8.1–8.7 px                  | 0           |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | 22.4–22.6% / 8.1 px                      | 22.4–22.6% / 8.1 px                      | 0           |

Neither setting tears. With the defaults, CSS animations are composited at about the display rate. With the flag, everything is locked to an exact 60 Hz, which repeats every fifth frame on this display (a visible 5:4 judder). rAF updates run at 60 Hz either way. All of the app's motion (slide, FLIP, overlays, toggles) is CSS transform and opacity, so the defaults are smoother where it shows. **Decision: keep the defaults.** The flag's ~70 MB memory saving doesn't justify smoother motion being lost.

### Startup: the first layout was fontconfig

Warm start to interactive was **1.06–1.13 s** (budget 1.0 s). A main-thread probe (a chain of 0 ms timers) showed the ~500 ms before the first frame was **one blocking task**, not idle GPU setup, and timing a forced layout right after React's first commit put **509 ms in the first style+layout**. Every font stack listed families that are not installed (Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, Georgia, Times New Roman, SFMono-Regular, Menlo); each costs a fontconfig search over this machine's 2,109 fonts.

| Font stacks (release, 3 runs)                             | First layout | Warm start → interactive |
| --------------------------------------------------------- | ------------ | ------------------------ |
| Original named stacks                                     | 508–510 ms   | 1051–1130 ms             |
| Generic only (`sans-serif`, `serif`, `monospace`)         | 85–99 ms     | 588–606 ms               |
| **Adopted:** `system-ui, sans-serif` + generic serif/mono | 160–163 ms   | **650–692 ms**           |

`system-ui` costs ~70 ms but keeps the UI in the GNOME UI font (Ubuntu), which is what the old stack resolved to; screenshots before/after show identical text. **Cold start now meets the 1.0 s budget.** The rest (~410 ms before the webview's JS runs) is GTK init and spawning the WebKit processes.

---

## Stage 4: design system, motion and craft

The design system is documented in [design-system.md](design-system.md). Perf-relevant results:

| Change (commit)                                                                          | Metric                                                          | Before                        | After                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------- | --------------------------------------- |
| One panel stylesheet on tokens (`feat(design): restyle the panel…`)                      | CSS (gz, Vite)                                                  | 5.16 KB                       | **4.53 KB** (after later cleanup)       |
|                                                                                          | S1/S2/S3/S9 release                                             | within budget                 | unchanged                               |
| FLIP only for on-screen rows (`perf: animate only on-screen rows…`)                      | S11 release p50/p95, dropped frames (after the restyle)         | 22–29 / 35–41 ms, 2–3 dropped | 21–24 / 29–35 ms, 0–1 dropped           |
| Panel mapped after first render, canvas-colored window (`feat(window): show the panel…`) | window visible before its first painted frame                   | **353–362 ms, white**         | **78–118 ms, canvas color**             |
| Handle: tokens, fade-in on show (`feat(window): handle fades in…`)                       | handle JS / CSS (gz)                                            | 0.15 / 0.31 KB                | 0.23 / 0.43 KB                          |
| Scroll anchoring (`fix(list): keep the visible row still…`, Stage 5)                     | first visible row drift after jumping into unmeasured rows (S9) | **959 px** (≈25 rows)         | **0.3 px** Chrome, **0.9 px** WebKitGTK |

The S11 regression after the restyle had no slow JavaScript (no span over 16 ms). Removing `contain` on rows, the done-text transition, and the row icons did not help (A/B, 3 runs each). The cause was the shorter 36 px rows: more overscan rows got mounted, and FLIP animated each of them, giving each its own compositing layer.

The S6 window-level change (always-on-top ↔ desktop) still produces one ~80 ms frame. A pre-redesign build shows the same frame today, so it's the window manager's restack under XWayland (Stage 3), not CSS.

## Stage 5: guardrails

- **Budgets that work.** `--check` compared whole-millisecond frame stats with 16.7 ms, so every on-time 60 Hz frame (reported as 17) failed. The budget is now 17.5 ms. Slides are judged on their motion-only frames, and S11 has a budget. Check: the Stage 4 and final release results pass, and the Stage 2 results still fail on their two known misses (S7 slide-in drop, S8 p95 18 ms).
- **Bundle budget in CI.** `scripts/perf/check-bundle.mjs` fails when a gzipped entry grows past `budgets.json` (main.js 205 KB, main.css 4.7 KB, total 211 KB, about 5% headroom) or when a sourcemap ships.
- **CI** runs lint, tests, Prettier, the build and the bundle check, then cargo fmt, cargo tests and clippy, and a release build (`cargo build --release --features tauri/custom-protocol`; the Tauri CLI's watcher hits EMFILE on this machine). `cargo fmt --check` was failing on code from Stages 1–4; fixed (`style: cargo fmt`).
- **New unit tests** (54 → 63): `KeyedDebounce` (coalescing, independent keys, flush writes once, cancel), FLIP offsets (moved, unmoved, new, off-screen, entering), and scroll anchoring (keeps the visible row still while the estimate moves). The harness S9 fails if the anchor moves more than 2 px. Already covered before: suggestion engine, spell cache, decoration mapping, changed-paragraph detection, WCAG contrast of every text token.
- **CONTRIBUTING.md**: ten performance rules, each from a measured regression, and how to run the harness.

---

## Final report (2026-12-18)

### Before/after, S1–S11

Before is the Stage 0 baseline (`docs/perf-results/baseline/`), after is `docs/perf-results/final/`. Release builds are what users run. Tauri frame times are paced at 60 Hz by WebKitGTK. Chrome runs at the display's 74.84 Hz (13.3 ms). React commit counts exist only in dev builds. IPC per character applies to S1 only.

#### Tauri release

| Scenario                            | Frame p50/p95/p99 ms (before → after) | Dropped | Key-to-paint p95 ms (worst) | IPC/char      | Commits/char |
| ----------------------------------- | ------------------------------------- | ------- | --------------------------- | ------------- | ------------ |
| S1 typing (10 tasks)                | 16/17/17 → 16/17/17                   | 0 → 0   | 17 → 17                     | 0.01 → 0.01   | 0 → 0        |
| S1 typing (200 tasks)               | 16/17/17 → 16/17/17                   | 0 → 0   | 17 → 17                     | 0.005 → 0.005 | 0 → 0        |
| S1 typing (1000 tasks)              | 16/17/17 → 16/17/17                   | 0 → 0   | 18 → 17                     | 0.005 → 0.005 | 0 → 0        |
| S2 checkbox toggle (200 tasks)      | 16/17/17 → 16/17/17                   | 0 → 0   | 17 → 17                     | – → –         | – → –        |
| S3 priority change (200 tasks)      | 16/17/17 → 16/17/17                   | 0 → 0   | 14 → 14                     | – → –         | – → –        |
| S4 profile switch + All view        | 16/17/17 → 16/17/17                   | 0 → 0   | 17 → 17                     | – → –         | – → –        |
| S5 Ctrl+K search (10k corpus)       | 16/17/17 → 16/17/17                   | 0 → 0   | 186 → 89                    | – → –         | – → –        |
| S6 settings open/change/close       | 16/17/17 → 16/17/17                   | 0 → 0   | 91 → 18                     | – → –         | – → –        |
| S7 hide (slide out)                 | 16/21/21 → 16/16/16                   | 0 → 0   | – → –                       | – → –         | – → –        |
| S7 show via handle (slide in)       | 16/17/17 → 16/17/17                   | 0 → 0   | – → –                       | – → –         | – → –        |
| S8 resize (GTK set_size per frame)  | 13/16/18 → 12/16/17                   | 0 → 0   | – → –                       | – → –         | – → –        |
| S9 scroll (1000 tasks)              | 16/17/17 → 16/17/17                   | 0 → 0   | – → –                       | – → –         | – → –        |
| S11 Enter inserts task (1000 tasks) | – → 16/17/17                          | – → 0   | – → 38                      | – → –         | – → –        |

#### Tauri dev

| Scenario                            | Frame p50/p95/p99 ms (before → after) | Dropped | Key-to-paint p95 ms (worst) | IPC/char      | Commits/char |
| ----------------------------------- | ------------------------------------- | ------- | --------------------------- | ------------- | ------------ |
| S1 typing (10 tasks)                | 16/17/17 → 51/80/81                   | 0 → 82  | 17 → 85                     | 0.01 → 0.01   | 0.05 → 0.04  |
| S1 typing (200 tasks)               | 16/17/17 → 53/80/81                   | 0 → 39  | 17 → 82                     | 0.005 → 0.005 | 0.08 → 0.05  |
| S1 typing (1000 tasks)              | 16/17/17 → 53/80/81                   | 0 → 39  | 17 → 83                     | 0.005 → 0.005 | 0.08 → 0.05  |
| S2 checkbox toggle (200 tasks)      | 16/17/18 → 16/80/80                   | 0 → 176 | 23 → 63                     | – → –         | – → –        |
| S3 priority change (200 tasks)      | 16/17/17 → 16/70/80                   | 0 → 20  | 14 → 16                     | – → –         | – → –        |
| S4 profile switch + All view        | 16/17/17 → 16/79/80                   | 1 → 63  | 18 → 76                     | – → –         | – → –        |
| S5 Ctrl+K search (10k corpus)       | 16/17/17 → 16/80/81                   | 0 → 188 | 187 → 155                   | – → –         | – → –        |
| S6 settings open/change/close       | 16/17/17 → 16/79/80                   | 0 → 128 | 105 → 67                    | – → –         | – → –        |
| S7 hide (slide out)                 | 16/17/17 → 16/72/72                   | 0 → 3   | – → –                       | – → –         | – → –        |
| S7 show via handle (slide in)       | 16/17/20 → 16/41/80                   | 0 → 1   | – → –                       | – → –         | – → –        |
| S8 resize (GTK set_size per frame)  | 13/18/18 → 16/80/81                   | 1 → 156 | – → –                       | – → –         | – → –        |
| S9 scroll (1000 tasks)              | 16/17/17 → 80/81/81                   | 0 → 0   | – → –                       | – → –         | – → –        |
| S11 Enter inserts task (1000 tasks) | – → 16/83/91                          | – → 60  | – → 107                     | – → –         | – → –        |

#### Chrome (mock, headed)

| Scenario                            | Frame p50/p95/p99 ms (before → after) | Dropped | Key-to-paint p95 ms (worst) | IPC/char      | Commits/char |
| ----------------------------------- | ------------------------------------- | ------- | --------------------------- | ------------- | ------------ |
| S1 typing (10 tasks)                | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 13.4 → 13.4                 | 0.01 → 0.01   | 0.29 → 0.08  |
| S1 typing (200 tasks)               | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 13.6 → 13.5                 | 0.005 → 0.005 | 0.39 → 0.12  |
| S1 typing (1000 tasks)              | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 13.5 → 13.5                 | 0.005 → 0.005 | 0.41 → 0.12  |
| S2 checkbox toggle (200 tasks)      | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 12.4 → 14.9                 | – → –         | – → –        |
| S3 priority change (200 tasks)      | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 11.7 → 10.7                 | – → –         | – → –        |
| S4 profile switch + All view        | 13.3/13.4/13.5 → 13.3/13.4/13.4       | 0 → 0   | 15.1 → 19.4                 | – → –         | – → –        |
| S5 Ctrl+K search (10k corpus)       | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 176.8 → 85.9                | – → –         | – → –        |
| S6 settings open/change/close       | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | 10.4 → 10.3                 | – → –         | – → –        |
| S7 hide (slide out)                 | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | – → –                       | – → –         | – → –        |
| S7 show (slide in)                  | 13.3/13.4/13.5 → 13.4/13.4/13.5       | 0 → 0   | – → –                       | – → –         | – → –        |
| S8 resize (container width)         | 13.3/13.4/13.5 → 13.3/13.4/13.5       | 0 → 0   | – → –                       | – → –         | – → –        |
| S9 scroll (1000 tasks)              | 13.3/13.4/13.5 → 16.7/16.8/16.8       | 0 → 0   | – → –                       | – → –         | – → –        |
| S11 Enter inserts task (1000 tasks) | – → 16.7/16.7/16.8                    | – → 0   | – → 34.4                    | – → –         | – → –        |

### Startup, memory, bundle (release)

| Metric                                                          | Before (Stage 0)       | After                                                 | Budget          |
| --------------------------------------------------------------- | ---------------------- | ----------------------------------------------------- | --------------- |
| Process start → first paint (warm, 5 runs)                      | 988 ms (median)        | **675–699 ms**                                        |                 |
| Process start → interactive (warm)                              | 1048 ms (median)       | **691–713 ms** (fresh data dir: 671 ms)               | ≤ 1.0 s **met** |
| Window visible before first painted frame                       | 353–362 ms, white      | **84–111 ms**, in the theme's canvas color            | no flash        |
| PSS, same four processes (Rust, panel web, handle web, network) | 360.5 MB (warm sample) | **347.6 MB** (139.3 + 130.3 + 63.9 + 14.1)            |                 |
| PSS, everything spawned                                         | 360.5 MB               | 352 MB (+ 4.6 MB GTK sandboxed image loader `glycin`) |                 |
| JS bundle (gz, Vite)                                            | 225 KB, one chunk      | **200 KB** main + 0.2 KB handle                       | CI budget       |
| CSS (gz, Vite)                                                  | 5.3 KB                 | **4.5 KB** + 0.4 KB handle                            | CI budget       |

### Budgets

| Budget                                                                              | Release result                                                                                                                              | Status                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Typing / toggle / priority / profile switch, key-to-paint p95 ≤ 50 ms at 1000 tasks | 17 / 17 / 14 / 17 ms; Enter-inserts-task 38 ms                                                                                              | **met**                           |
| Frame p95 within one frame, no long tasks                                           | p95 17 ms (one 60 Hz interval) in every scenario; no frame over 50 ms in S1–S5, S7, S9, S11                                                 | **met**                           |
| Slides, settings, overlays: no dropped frames                                       | S7 motion 0 dropped; S5 0; S6 0 except the window-level change (one ~80 ms WM restack frame)                                                | **met**, one documented exception |
| Resize: no stalls, persisted on end only                                            | S8 p95 16 ms, 0–1 dropped; geometry written once, on a background thread, after resize events stop (trailing debounce in `window/state.rs`) | **met**                           |
| Cold start ≤ 1.0 s, no flash                                                        | 0.67–0.71 s; painted canvas color from the first visible frame                                                                              | **met**                           |
| Search ≤ ~100 ms after the last keystroke, 10k tasks                                | 72 ms to results, 89 ms painted (p95)                                                                                                       | **met**                           |
| 75 Hz smoothness                                                                    | WebKitGTK paces at 60 Hz on the 74.84 Hz display                                                                                            | **engine ceiling** (below)        |

Every release budget is met (`node scripts/perf/run.mjs check docs/perf-results/final/tauri-release.json`: all budgets met).

### Mitigations applied, with measured effect

| Mitigation                                                     | Effect                                                                                                                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generic font families (`system-ui`, `sans-serif`, `monospace`) | first layout 509 → 160 ms; warm start 1.06–1.13 → 0.65–0.69 s; first overlay opens 18–38 ms                                                               |
| No `beforeunload` listener                                     | prevents WebKitGTK's 80 ms (12.5 fps) rAF throttle                                                                                                        |
| Slide-in starts two frames after the window map                | S7 motion 0 dropped frames                                                                                                                                |
| Panel mapped after first render, canvas background at creation | visible-unpainted 355 → ~100 ms, never white                                                                                                              |
| FLIP only on-screen rows                                       | S11 dropped frames 2–3 → 0–1 after the restyle                                                                                                            |
| Opaque panel                                                   | already opaque; only the 24×64 handle is transparent                                                                                                      |
| WebKit env flags                                               | **none adopted**. `WEBKIT_DISABLE_DMABUF_RENDERER=1` saves ~70 MB but caps CSS animation at 60 Hz (22% repeated frames on 75 Hz vs 6–9%); decided against |
| GDK scale overrides                                            | none needed (`xwayland-native-scaling`); 125/150% untested                                                                                                |

### Engine verdict

WebKitGTK/XWayland is **not** the ceiling for the budgets: all of them are met in the release build, so the Electron spike was skipped, as the brief specifies. Where the engine or window manager is the ceiling, it's in three narrow places:

1. **60 Hz pacing** on a 74.84 Hz display: at most one frame of extra latency. Not app-fixable.
2. **Window map and restack**: the first frame after showing the X11 window is slow (worked around by starting the slide two frames later). Changing window level gives one ~80 ms restack frame.
3. **First-layout font lookup**: fontconfig cost for every named font that isn't installed (worked around with generic families).

### Known issues

1. **Dev-build 80 ms cadence: no longer reproduces; cause narrowed, not proven** (investigated 2026-12-18 after the final report):
   - The full dev suite now runs at 16/17 ms p50/p95 in every scenario (S1 typing p95 17 ms, S9 p50 16 ms).
   - **Harness flaw found and fixed.** Dev and Chrome runs reused _any_ server already on port 1420 instead of starting their own Vite, and children spawned in their own process group survived an interrupted run (Ctrl+C, `timeout`). Proof: with a second checkout's Vite on 1420, `--scenarios S9` ran that checkout's baked-in S3. The harness now refuses to start when 1420 is taken, and kills its children on SIGINT/SIGTERM/SIGHUP (port verified free after an interrupt). The earlier slow dev runs, including the "baseline commit rebuilt today", may have measured a leftover server's frontend.
   - **The `beforeunload` trigger does not reproduce today.** A page with only a `beforeunload` listener added ran S9 at 16 ms. So the 80 ms throttle needs some other condition that held during Stages 1–4 and no longer does. The CONTRIBUTING rule stays as a cheap precaution.
   - Release, which users run, was never affected.
2. **S11 in the full harness run is 36–38 ms p95** (Stage 2: 25 ms; S11-only runs: 29–35 ms). It's within the 50 ms budget but higher since the restyle; earlier scenarios in the same run leave more state behind.
3. **The S6 window-level change frame (~80 ms)** comes from the window manager and is accepted.
4. **Untested:** 125/150/200% desktop scales (only 100% and app-level `GDK_SCALE=2` were tested) and a physical-keyboard trace (S1 uses ProseMirror's input path).

### Next steps (prioritized)

1. If dev runs ever slow to 80 ms again, check `ss -ltnp | grep 1420` and the WebKit page throttling state first; the trigger is still unknown.
2. Bring S11 back to ~25 ms: profile the insert with the phase probe in the full run.
3. Test at real 125/150% desktop scale when convenient.
4. Re-render only changed rows on scroll (S9 commits about 450 per run in dev; frames are within budget, so this is optional).

---

## Archive: 2026-12-12 investigation (500-task fixture)

Measurement notes from the 500-task investigation (captured 2026-12-12; summarized 2026-12-14). These are engineering measurements, not a guarantee of interactive performance on every machine.

### Decision

Keep Tauri 2 with its system WebKitGTK webview for now. The expensive, demonstrated problem was mounting 500 TipTap/ProseMirror editors and redundant work around editor transactions—not a WebKit-only typing bottleneck. After virtualization and local suggestion lookup, the measured synchronous typing path was small, Chrome showed similar frame pacing, and neither WebKit renderer override improved the trace. The frame-pacing target is not met, but the available measurements do not justify a runtime rewrite.

### Environment and method

- Fixture: 500 tasks with ghost text and spellcheck enabled; the automated typing scenario inserts `des mispelled` (13 characters) into one task and separately samples opening and changing Settings.
- Instrumentation: `src/editor/devPerf.ts` records ProseMirror transactions, decoration builds, IPC counts/timing, React commits, browser performance entries, and `requestAnimationFrame` deltas. Tauri reports are relayed through `src-tauri/src/lib.rs` when `VITE_DEV_PERF=1` is set.
- Optimized fixture DOM: 31 visible/overscan task rows and one live editor, not 500 live editors. Tauri's measured window was driven through GTK's X11 backend (`GDK_BACKEND=x11`) inside a GNOME Wayland session (`XDG_SESSION_TYPE=wayland`, `WAYLAND_DISPLAY=wayland-0`).
- Display/graphics: 2560×1440 at 74.84 Hz; GLX reported direct rendering on an NVIDIA GeForce RTX 3050. This verifies host GLX capability, not that every WebKit frame used the GPU.
- The Tauri window is configured with `transparent: false` in `src-tauri/tauri.conf.json`; transparent-window compositing is not an active cost in this app.

### Results

| Scenario                                                          | Observed result                                                                                                                                                                                         | Interpretation                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Initial 500-row Chrome-mock fixture, before editor virtualization | 500 live TipTap editors mounted together; one mount produced a roughly 4.36 s main-thread long task. A React Profiler record for the editor also reported a 1,281.5 ms commit.                          | The cold-mount spike was real and dominated by editor count, not a keystroke.                                                      |
| Optimized 500-task typing, Chrome/Vite mock                       | 13 synthetic characters; 14 ProseMirror transactions; roughly 0.5–0.7 ms synchronous work per character; no `suggest_completion` IPC; one deferred `update_task` save.                                  | Suggestion work is local and save is debounced. This is not a physical-keyboard latency measurement.                               |
| Optimized 500-task typing, Tauri release                          | Same 14-transaction scale; 3 ghost-text and 1 spellcheck decoration builds; one `spell_check_words` call and one `update_task` call in the captured burst. WebKitGTK did not provide a long-task entry. | No repeated autocomplete IPC was observed; spellcheck is paragraph-scoped and save happens after the debounce.                     |
| Frame deltas during typing                                        | Chrome and Tauri samples generally paced near 60 Hz: p95 about 16.7–17 ms, with no samples over 33 ms in the reported bursts.                                                                           | This misses a 74.84 Hz display's nominal 13.36 ms frame budget. Frame deltas are not proof of actual presentation timing.          |
| Chrome Settings open/change                                       | 750 ms open sample: p95 16.7 ms, max 16.8 ms, 19 samples over 16.7 ms, none over 33 ms. 600 ms change sample: p95/max 16.8 ms, 13 over 16.7 ms, none over 33 ms.                                        | The explicit 16.7 ms/no-dropped-frame target is not met, even in the Chrome harness; there were no >33 ms stalls in these samples. |
| WebKit renderer overrides                                         | Separate `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `WEBKIT_DISABLE_COMPOSITING_MODE=1` runs remained around 16–17 ms p95/max; neither materially improved typing.                                          | No evidence supports changing these flags as a fix.                                                                                |

#### Measurement limitations

- Typing was driven by the development harness, not a human keyboard. The captured Tauri document was not reliably focused, and the window ran through XWayland. Its animation-frame deltas are therefore scheduling observations, not confirmed monitor-present timestamps.
- `PerformanceObserver` on the tested WebKitGTK build did not advertise `longtask` among its supported entry types. An empty WebKit `longTasks` array means “not observed,” not “proved absent.” Chrome did report the initial 500-editor long task.
- The displayed 74.84 Hz mode implies a 13.36 ms frame budget; the harness's `over16.7ms` counter only detects a 60 Hz threshold. Re-run with a focused native window and presentation-aware tracing before declaring a 75 Hz pass.
- No trustworthy key-to-paint input-latency p50/p95 was captured; the p50/p95 values above describe animation-frame deltas, not end-to-end keyboard latency.
- RAM and installed package sizes were not measured for alternative runtimes. Their relative footprint below is based on runtime packaging characteristics, not this app's RSS or installer measurements.

### Duplicate work: causes and current call paths

1. **Autocomplete repeated work during editing:** before the optimization, `GhostText`'s `view.update` scheduled an asynchronous `options.request` when document version or selection changed, then dispatched response metadata. That was the editor's `suggest_completion` IPC boundary and could reschedule work for the same prefix across separate view updates. The current `src/editor/extensions/ghostText.ts:117–173` computes the suggestion in the state application, and `src/editor/TaskTextEditor.tsx:140–150` supplies `suggestionEngine.suggest` as a synchronous local request. The 13-character traces recorded zero `suggest_completion` calls. `src/editor/suggestionEngine.ts:57–67` serves suggestions from the in-memory snapshot loaded by `src/App.tsx:258–283`.
2. **StrictMode startup reads:** `src/main.tsx:8–12` intentionally keeps React Strict Mode enabled. Its development effect replay could issue duplicate startup reads; these are distinct from per-keystroke autocomplete. `src/hooks/useWorkspace.ts:5–21` shares the initial workspace promise, while `src/store/tauri.ts:4–18,35–66` single-flights selected read commands and briefly caches completed reads. No evidence tied Strict Mode to the repeated per-character autocomplete symptom.
3. **Task persistence:** `src/editor/TaskTextEditor.tsx:115–137` skips unchanged text and delays ordinary text flushes by 350 ms; blur/explicit actions flush immediately. Thus `update_task` is not invoked for every character; one save was observed after the measured burst.
4. **Spellcheck:** `src/editor/extensions/spellcheck.ts:45–47` debounces checks by 250 ms and works on affected paragraphs. `src/editor/extensions/spellcheckCache.ts:3–57` deduplicates normalized words and shares in-flight requests. The trace showed one word-batch IPC for the edited paragraph, not a request per character.
5. **Editor fan-out:** `src/components/ChecklistEditor.tsx:18–19,37,103–110` virtualizes rows and keeps inactive rows as previews. The optimized fixture mounted one TipTap editor, preventing the original 500-instance mount spike.

The current data does not implicate multiple plugin views/listeners: only one live editor was present, and the measured autocomplete path is local. The historical trace does not preserve a pre-fix, per-event stack that attributes each reported duplicate to StrictMode versus individual view updates; it does show the old request boundary and the separate startup-read replay. The repeated per-key autocomplete symptom is no longer present in the measured path.

### CSS and compositing audit

`src/App.css` has no `backdrop-filter`, CSS `filter`, or `transition: all`. The shadows found are small status/focus/context-menu accents; the only keyframe animation is the welcome-screen orbit, which is not part of the task editor. Panel movement uses transform/opacity rather than animating layout. Combined with `transparent: false`, there is no measured evidence that blur, large shadows, or transparent-window composition is the typing bottleneck.

### Runtime options

| Option                                        | Smoothness and footprint                                                                                                                                                                                                                                                                                             | Rich-text editor and migration effort                                                                                                                                                                               | Wayland/XWayland sidebar behavior                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stay on Tauri 2 + WebKitGTK (recommended)** | Current optimized typing work is below 1 ms synchronously per character in the Chrome harness; observed frame cadence is near 60 Hz in both Chrome and WebKit. Tauri uses the system webview on Linux rather than bundling Chromium, so the app avoids a large browser payload. Memory was not directly benchmarked. | Keep React, Tiptap, and the current Rust commands; lowest migration effort. Continue optimizing measured app work.                                                                                                  | The tested GNOME Wayland session forced GTK to X11, so it validated XWayland only. A native Wayland run still needs verification; changing the web renderer does not grant compositor privileges for positioning/topmost windows.                            |
| **Tauri 3 + CEF**                             | Chromium may make web rendering more consistent, but no WebKit-only stall was demonstrated. Tauri's CEF docs warn that bundles grow by hundreds of MB, runtime memory increases, and the first build downloads about 1 GB of CEF per platform.                                                                       | React/Tiptap can remain, but this requires upgrading the app from Tauri 2 to the Tauri 3 runtime API. Tauri 3 is still documented as an alpha line at the time of this investigation.                               | CEF replaces the webview, not Wayland's compositor policy; sidebar positioning/level behavior must be tested separately.                                                                                                                                     |
| **Electron**                                  | Ships Chromium and Node.js; expect a substantially larger install and higher idle memory than the current system-webview package. No app-specific RAM or smoothness comparison was run.                                                                                                                              | React/Tiptap can be reused, but the Tauri command, packaging, tray, and window-management integrations need porting; medium-to-high effort.                                                                         | Electron 38.2+ supports native Wayland by default, but Electron documents `setPosition`, `center`, and `setAlwaysOnTop` as unsupported on native Wayland. XWayland retains more X11 behavior, subject to the window manager.                                 |
| **Native GTK4/libadwaita**                    | Avoids an embedded web runtime and offers the smallest native-style footprint in principle; not measured here.                                                                                                                                                                                                       | Highest effort: `GtkTextView`/`TextBuffer` provide native editing primitives, but not a drop-in for Tiptap's extensions, decorations, and current editor behavior. Expect to reimplement and retest those features. | Native GTK integrates well with GNOME, but standard Wayland does not allow arbitrary global positioning/topmost behavior. `gtk-layer-shell` supports selected compositors, not GNOME-on-Wayland; an XWayland panel can use X11 window-manager hints instead. |

#### Recommendation

Stay on Tauri 2 + WebKitGTK and keep the editor-side fixes. The data points to the 500-editor cold mount and redundant transaction/startup work as the actionable bottlenecks; it does not show a WebKit-specific typing regression. Do not move to CEF solely to chase the roughly 17 ms frame deltas: the tested overrides were ineffective, the Tauri 3 CEF path is alpha with a large package/memory cost, and the trace cannot confirm compositor presentation. If the remaining 75 Hz smoothness issue is reproducible in normal use, capture a focused session with real input and presentation timestamps on both native Wayland and XWayland before prototyping another runtime.

### References

- [Tauri CEF runtime and packaging notes](https://v3.tauri.app/develop/cef)
- [Tauri 2 to Tauri 3 alpha migration guide](https://v3.tauri.app/start/migrate/from-tauri-2)
- [Electron Wayland support and protocol limitations](https://electronjs.org/blog/tech-talk-wayland)
- [Electron `BrowserWindow` Wayland API support](https://electronjs.org/docs/latest/api/browser-window)
- [GTK4 `TextView`](https://docs.gtk.org/gtk4/class.TextView.html)
- [`gtk4-layer-shell` compositor support](https://github.com/wmww/gtk4-layer-shell)
- [WebKitGTK graphics/compositing architecture](https://docs.webkit.org/Ports/WebKitGTK%20and%20WPE%20WebKit/Graphics.html)
