# Daymark

Daymark is an offline-first desktop notes and checklist app for developers. The local SQLite database is the source of truth; the app makes no network requests and sync is intentionally not implemented in Phase 0–2.

## Install

```sh
sudo snap install daymark
```

The snap runs strictly confined and keeps its database in `~/snap/daymark/current/.local/share/com.aronno.devnotes/`.

## Requirements on Ubuntu 26.04

Install the Tauri Linux build dependencies, including WebKitGTK 4.1 and libsecret:

```sh
sudo apt update
sudo apt install -y build-essential curl file libayatana-appindicator3-dev \
  libgtk-3-dev libsecret-1-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev \
  libxdo-dev patchelf wget
```

Install Node.js 20 LTS (with npm) and the stable Rust toolchain. Rust components used by CI are `rustfmt` and `clippy`.

## Run locally

From the repository root:

```sh
npm ci
npm run tauri dev
```

When launched from a Wayland session, the Linux entry point sets `GDK_BACKEND=x11` before GTK/Tauri initialization and logs the selected backend. The sidebar currently runs under XWayland because GNOME/Wayland does not allow ordinary apps to position themselves; no screen space is reserved and maximized windows may overlap the panel. If XWayland reports the whole display as the work area, the app assumes a 32px top bar (a platform-dependent limitation).

The app creates its SQLite database in Tauri's platform app-data directory as `dev-notes.sqlite3`. On the first launch it creates the `Personal` profile. SQLite migrations are versioned in `src-tauri/migrations`; writes are transactional and also append to the local `sync_queue` outbox. The outbox is only a future integration seam—there is no sync worker or remote service in these phases.

## Development checks

```sh
npm run lint
npm test
npm run typecheck
npm run format:check
npm run build

cd src-tauri
cargo fmt --all -- --check
cargo test --locked
cargo clippy --locked --all-targets --all-features -- -D warnings
```

GitHub Actions runs these checks, a bundle-size budget (`npm run check:bundle`) and a release build on `ubuntu-latest`. Performance rules and the local perf harness are described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Current features

- Profiles with accent colors, profile shortcuts (`Ctrl+Alt+1` through `Ctrl+Alt+9`) and an All-notes view.
- All-view priority/status/profile filters, priority or updated-time sorting, and indexed pending-high badges.
- Date/time note titles using the current local locale; titles remain editable.
- TipTap task text, checkbox completion, priority chips, and `Ctrl+1`, `Ctrl+2`, `Ctrl+3` priority shortcuts.
- Offline ghost-text completion from your own note/task vocabulary and a bundled developer wordlist; Tab accepts and Esc dismisses suggestions.
- Offline en_US Hunspell spellcheck with code-like token exclusions, contextual suggestions, Ignore, and a persistent user dictionary.
- SQLite FTS5 search over task text and note titles (`Ctrl+K`), with profile scope, grouped snippets, keyboard navigation, and task highlighting.
- Central keyboard shortcut help (`Ctrl+/` or `?` outside text inputs); see the help overlay for the full registry.
- Display ordering is unfinished first, then higher priority, then position; completed tasks move to the bottom. One-based numbers are calculated at render time and are never persisted.
- CRUD changes use UUIDv7 IDs, integer Unix timestamps, soft deletes, and an outbox entry in the same SQLite transaction.
- Light and dark appearance follow the operating-system preference.
- Pinned left-edge panel with hide/handle, monitor selection, floating/full-height layouts, resizing, presets, always-on-top/desktop-widget levels, tray recovery, and optional login autostart.

## Panel controls on GNOME

The system tray provides Show, Hide, Settings, and Quit actions. The app persists panel geometry and visibility in the existing SQLite `settings` table; if a saved monitor is disconnected, it falls back to the primary display. Use the `--toggle` argument to toggle the panel from a GNOME custom keyboard shortcut:

1. Open **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**.
2. Add a shortcut with command `dev-notes --toggle` (use the full executable path if it is not on `PATH`).
3. Assign the desired key combination. Global shortcut plugins are intentionally not used because they are unreliable under Wayland.

Autostart is optional and disabled by default; enabling it restores the last saved visible/hidden state. See [`docs/phase-1.5-manual-tests.md`](docs/phase-1.5-manual-tests.md) for a desktop verification checklist.

The bundled en_US Hunspell files and their complete upstream notice are listed in [`THIRD_PARTY.md`](THIRD_PARTY.md). `@tiptap/pm` is a direct dependency because the Phase 2 extensions implement ProseMirror plugins and decorations using Tiptap's matching ProseMirror versions.

See [`docs/phase-2-manual-tests.md`](docs/phase-2-manual-tests.md) for feature and performance verification, including the 500-task typing check. Later phases include Google sign-in and sync providers.

## Snap packaging

`snap/snapcraft.yaml` builds a strictly confined core24 snap with the `gnome` extension, which provides GTK3, WebKitGTK 4.1 and the tray library from the shared `gnome-46-2404` platform snap. The binary must be built on Ubuntu 24.04, so `.github/workflows/snap.yml` builds it in CI and uploads it as an artifact. Every push to `main` (and every `v*` tag) also releases it to the Snap Store's stable channel, except a push that only changes docs, tests or repo config (the `paths-ignore` list in the workflow); a manual run can choose another channel or skip publishing. Publishing needs the `SNAPCRAFT_LOGIN_FILE` repository secret (`snapcraft export-login`).

## License

MIT, see [LICENSE](LICENSE).
