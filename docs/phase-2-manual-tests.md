# Phase 2 manual verification

Run the app with `npm run tauri dev`. These checks are local-only; Phase 2 must not make network requests.

## Autocomplete

- [ ] Enable suggestions and set minimum prefix lengths 2, 3, and 4 in Settings; restart and confirm the values persist.
- [ ] Type a prefix of at least the configured length at the end of a word; confirm one grey inline completion appears after the debounce.
- [ ] Press Tab with a visible suggestion and confirm it is inserted; press Tab with no suggestion and confirm normal editor behavior.
- [ ] Press Esc with a suggestion to dismiss it; repeat the same dismissal three times and confirm that word is suppressed.
- [ ] Confirm no suggestion appears for a selection, while unfocused, during IME composition, or inside inline code/a code block.
- [ ] Type a space after a word to exercise next-word prediction from task/note bigrams.

## Spellcheck

- [ ] Confirm native WebKit underlines are disabled and a misspelling receives a red wavy underline after about 250 ms.
- [ ] Confirm one-character words, camelCase, PascalCase, snake_case, kebab-case, ALL_CAPS, digits/hex, URLs, emails, paths, `#tags`, `@mentions`, inline code, and code blocks are not underlined.
- [ ] Right-click a flagged word and press Ctrl+. on it; confirm up to five suggestions, Add to dictionary, and Ignore are available.
- [ ] Replace a flagged word and use Undo once; the whole replacement should revert in one step.
- [ ] Add a word to the user dictionary, restart, and confirm it stays accepted; confirm the local `sync_queue` contains the dictionary write.
- [ ] Disable spellcheck and confirm underlines disappear; re-enable it and confirm the current paragraph is checked again.

## Full-text search

- [ ] Press Ctrl+K, search a task phrase and a note-title prefix, and confirm results are grouped by note with the profile color dot.
- [ ] Toggle Current profile / All profiles; verify the default is Current profile and All profiles can find another profile’s task.
- [ ] Use Up/Down/Enter/Esc to navigate, open a result, and confirm its task scrolls into view and is briefly highlighted.
- [ ] Type rapidly through several queries and confirm only the newest response appears.
- [ ] Search empty input, punctuation/quotes/FTS operators, and a string longer than 256 characters; confirm there is no FTS error.
- [ ] Soft-delete a task and note and verify they no longer appear.

## All view and shortcuts

- [ ] Exercise every priority, status, profile multi-select, and sort filter; restart and confirm the last filter state returns.
- [ ] Toggle a high-priority task done, delete one, and move a note between profiles; verify pending-high badges update for the right profile.
- [ ] Verify Ctrl+1/2/3, Ctrl+Alt+1..9, Ctrl+K, Ctrl+N, Enter/Ctrl+Enter, Ctrl+Shift+D, Alt+Up/Down, Ctrl+,, Ctrl+/, `?` outside text inputs, and Esc.
- [ ] Confirm the shortcut help overlay lists the registry entries and that `npm test` includes the shortcut-conflict assertion.

## 500-task typing and DEV_PERF capture

1. In a disposable local database, create a note, then seed 500 tasks for that note. On Ubuntu, use the app-data database path shown by your Tauri configuration:

   ```sql
   INSERT INTO notes(id, profile_id, title, created_at, updated_at, deleted_at)
   SELECT 'phase2-perf-note', id, 'Phase 2 performance (500 tasks)', unixepoch(), unixepoch(), NULL
   FROM profiles WHERE is_default = 1 AND deleted_at IS NULL;

   WITH RECURSIVE seq(n) AS (
     SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 500
   )
   INSERT INTO tasks(id, note_id, text, done, done_at, priority, position, updated_at, deleted_at)
   SELECT 'phase2-perf-' || printf('%04d', n), 'phase2-perf-note',
          'deploy service rollback endpoint ' || n, 0, NULL, n % 4, n, unixepoch(), NULL
   FROM seq;
   ```

2. Restart `npm run tauri dev`, open Settings, and click **Rebuild suggestion vocabulary** so the derived index includes the fixture. Enable both autocomplete and spellcheck, open the fixture note, and type at least 50 characters in one task, including one intentional misspelling.
3. Wait for the 250/350 ms debounces and collect the console/terminal `DEV_PERF` messages. The frontend emits batched `typing.sync` samples for `editor-text`, `autocomplete`, and `spellcheck` after 50 editor updates; request logs include debounce and backend duration.
4. Record the observed median and maximum synchronous milliseconds below. Keep the fixture’s task count at 500 during measurement; do not infer these values from build or unit-test times.

| Feature | Samples | Median synchronous ms | Maximum synchronous ms | Backend/debounce notes |
| --- | ---: | ---: | ---: | --- |
| Editor text callback |  |  |  |  |
| Autocomplete |  |  |  |  |
| Spellcheck |  |  |  |  |

- [ ] Confirm each measured frontend synchronous value is below the 16 ms target and that typing remains visually responsive. If the machine misses the target, record hardware/display scale and repeat with the feature disabled to isolate the cause.
- [ ] Remove the disposable performance note/tasks after the test; no user data should be deleted.