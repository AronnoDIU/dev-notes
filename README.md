# Daymark

Daymark is an offline-first desktop notes and checklist app for developers. The local SQLite database is the source of truth; the app makes no network requests and sync is intentionally not implemented in Phase 0/1.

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

To use the X11 backend (also useful for testing the later sidebar/window work) on a Wayland desktop:

```sh
GDK_BACKEND=x11 npm run tauri dev
```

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

GitHub Actions runs the frontend checks and Rust formatting, tests, Clippy, and build on `ubuntu-latest`.

## Current features

- Profiles with accent colors, profile shortcuts (`Ctrl+Alt+1` through `Ctrl+Alt+9`) and an All-notes view.
- Date/time note titles using the current local locale; titles remain editable.
- TipTap task text, checkbox completion, priority chips, and `Ctrl+1`, `Ctrl+2`, `Ctrl+3` priority shortcuts.
- Display ordering is unfinished first, then higher priority, then position; completed tasks move to the bottom. One-based numbers are calculated at render time and are never persisted.
- CRUD changes use UUIDv7 IDs, integer Unix timestamps, soft deletes, and an outbox entry in the same SQLite transaction.
- Light and dark appearance follow the operating-system preference.

The pinned/resizable sidebar, Google sign-in, sync providers, autocomplete, and bundled spell-check dictionary are later-phase work and are not included.
