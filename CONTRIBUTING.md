# Contributing

Run the checks in [README.md](README.md#development-checks) before every commit; CI runs the same ones, plus a bundle-size budget and a release build. Visual work follows [docs/design-system.md](docs/design-system.md). Measurements and the reasons behind the rules below are in [docs/perf-notes.md](docs/perf-notes.md).

## Performance rules

The app has to feel instant inside WebKitGTK under XWayland, which is slower and less forgiving than Chrome. Each rule below comes from a regression we measured.

1. **Measure before and after.** Every change on a hot path (typing, toggling, reordering, opening overlays, slides, scrolling, startup) needs a number from the perf harness, before and after. A change in Chrome says little about WebKitGTK: measure `tauri-release`.
2. **No IPC on the keystroke path.** Suggestions run from the in-memory snapshot (`SuggestionEngine`); spellcheck runs on idle, only for changed paragraphs and words not in the cache. Never `invoke` from a ProseMirror transaction or a key handler.
3. **No write per event.** Task saves trail edits (`KeyedDebounce`, 400 ms) and are flushed on hide, page hide and close. Window geometry is saved once, when a resize or move ends.
4. **Zero React commits for plain typing.** Editor state lives in ProseMirror. Do not put per-keystroke values in React state or Context.
5. **Animate only `transform` and `opacity`**, with the motion tokens, and only for what is on screen. Never animate layout, colors, shadows or `all`.
6. **No `backdrop-filter`, `filter`, blur, `mix-blend-mode` or drop shadows.** Use hairline borders and solid surfaces.
7. **Never register `beforeunload`.** During Stages 1–4, merely adding the listener made WebKitGTK 2.52 throttle `requestAnimationFrame` to ~12 fps app-wide (not reproducible since 2026-12-18; kept as a precaution). Use `pagehide` and `visibilitychange`.
8. **Generic font families only** (`system-ui`, `sans-serif`, `monospace`). Each named font that is not installed costs a fontconfig search during the first layout: ~350 ms at startup on a machine with 2,000 fonts.
9. **Long lists stay virtualized.** Keep row geometry fixed, keep the scroll anchor (`virtualLayout.ts`), and FLIP only rows that are on screen.
10. **No new dependency without a reason.** Note what it adds to the gzipped bundle; `npm run check:bundle` fails past the budget in `scripts/perf/budgets.json`.

## Perf harness

The harness drives the real UI through scripted scenarios (S1 typing to S11 inserting tasks) and prints frame stats, key-to-paint latency, long tasks, IPC calls and React commits per scenario. It runs locally, not in CI, because it needs a display. It uses its own data directory under the system temp folder and never touches your notes.

```sh
npm run perf                                  # Chrome with the mock backend (headless)
npm run perf -- --headed                      # same, in a visible window
npm run perf:tauri-release -- --build         # the real app, release build (rebuild after code changes)
npm run perf:tauri-release -- --scenarios S1,S11
npm run perf:startup -- --runs 5              # cold and warm start, memory
node scripts/perf/run.mjs check results.json  # apply budgets to saved results
```

Add `--check` to fail (exit code 1) when a budget in `scripts/perf/budgets.json` is exceeded, and `--json <file>` to keep the raw results. Before merging a change to a hot path, run `npm run perf:tauri-release -- --build --check` and note the numbers in the commit message.

Budgets: key-to-paint p95 within 50 ms (search results within 100 ms at 10,000 tasks), frame p95 within one 60 Hz interval, no dropped frames during slides, overlays and settings, and no long tasks.
