# Daymark design system

Daymark is a checklist docked to the screen edge. Its job is to capture and tick off small tasks in under a second without breaking flow. The design follows from that: dense but legible at 340 px, quiet everywhere except the one thing that identifies where you are, and never slower than the hand.

Sources: `src/design/tokens.css` (all values), `src/design/base.css` (element defaults and primitives), `src/design/Icon.tsx` (icons), `src/design/motion.ts` (motion for the Web Animations API), `src/design/color.ts` (labels on profile colors). Components use tokens only; a raw hex value or pixel size in a component stylesheet is a bug.

To review visually: `node scripts/design/shots.mjs <outDir>` captures the main screens in light and dark at 340 px from the Chrome mock with demo data (`?demo=1`).

## The one bold choice: the daymark

A daymark is a navigation marker read in daylight from a distance. The panel carries the active profile's color as a 3 px rule on its docked edge (`border-left` on `.app-shell`), so you can tell which profile you are in from the corner of your eye. Everything else is neutral gray. Spend no other boldness: no gradients, no tinted surfaces, no colored headings.

The accent appears only as a **fill**: the daymark, checked checkboxes, switches, the focus ring, search-match highlights (`--accent-subtle`). It is **never a text color**, because profile colors are user-picked and cannot guarantee text contrast. Labels drawn on an accent fill use `onAccentColor()`, which picks white or near-black by contrast.

## Tokens

| Group   | Tokens                                                                                                                       | Rule                                                                                                       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Space   | `--space-1…8` = 4, 8, 12, 16, 20, 24, 32 px                                                                                  | Every margin, padding and gap is on the 4 px grid.                                                         |
| Type    | `--text-xs` 11, `--text-sm` 12, `--text-md` 13 (body), `--text-lg` 15; weights 400 and 600                                   | system-ui only; nothing below 11 px; sentence case; no all-caps labels; tabular figures for all numbers.   |
| Fonts   | `--font-ui: system-ui, sans-serif`, `--font-mono: monospace` (keys only)                                                     | Generic families only. Named fonts that are not installed cost ~350 ms in WebKitGTK's first layout.        |
| Radii   | `--radius-sm` 4 (chips, keys, badges), `--radius-md` 6 (controls, rows), `--radius-lg` 10 (menus, overlays, groups)          | Radius follows hierarchy; never one radius for everything.                                                 |
| Targets | `--hit` 32 (inside rows), `--hit-lg` 36 (toolbars), `--row` 36                                                               | Every control is at least `--hit`; visual size can be smaller (the 16 px checkbox sits in a 32 px target). |
| Neutral | `--canvas`, `--surface`, `--raised`, `--line`, `--control`, `--faint`, `--muted`, `--text`, `--ink`                          | Light and dark via `prefers-color-scheme`; cool neutrals.                                                  |
| Meaning | `--priority-high/medium/low`, `--danger`, `--danger-subtle`, `--success`                                                     | Priority colors are text-safe on every surface.                                                            |
| Accent  | `--accent` (set per profile on `.app-shell`), `--accent-hover`, `--accent-subtle`, `--on-accent`, `--focus-ring`             | Fill only (see above).                                                                                     |
| Motion  | `--duration-micro` 120, `--duration-standard` 180, `--duration-panel` 260 ms; `--ease-enter`, `--ease-exit`, `--ease-toggle` | See Motion.                                                                                                |

`src/design/tokens.test.ts` fails the build if any text token drops below WCAG AA (4.5:1) on canvas, surface or raised, in either theme, or if `--control` drops below 3:1. Theme switches are instant: no color or background ever transitions, so following the system theme cannot flash.

## Layout and geometry

- **No layout shift, ever.** Space for things that appear on hover or state change is reserved: the priority glyph and delete button keep their 28 px slots and reveal with `opacity`; the checkbox exists in every row; ghost text is inline decoration.
- **Task row:** `[32 checkbox][number][text][28 priority][28 delete]`, minimum 36 px, text at 20 px line height so one-line rows are exactly `--row`. The number column width comes from the list's digit count (`--digits`), with tabular figures, so numbers never jiggle as they go from 9 to 10 within a list.
- **Truncation:** single-line labels (note titles, profile names, select values) truncate with an ellipsis; task text wraps (it is content).
- **Hierarchy without boxes:** lists are rows on the canvas. Selection is a white surface with a hairline (`--surface` + `inset 0 0 0 1px --line`). Groups that need a container (settings) use one hairline-bordered surface per group, not one card per field.

## Motion

Motion answers an action; nothing moves on its own.

- Animate **only `transform` and `opacity`.** Never `width`, `height`, `top`, colors, shadows or `text-decoration`.
- **Durations:** 120 ms for micro feedback (hover reveals, menus, checkbox fill), 180 ms for standard changes (overlays, toggles, done-text fade), 260 ms for panel slides and list reordering.
- **Easing:** `--ease-enter` (`cubic-bezier(0.2, 0, 0, 1)`) for things arriving, `--ease-exit` (`cubic-bezier(0.4, 0, 1, 1)`) for things leaving, `--ease-toggle` (slight overshoot) for the check and the switch knob.
- **Reordering** (done tasks to the bottom, priority re-sort) uses FLIP with `transform` (`ChecklistEditor`), and only for rows on screen before or after the move.
- **Overlays and menus** have an entrance (fade + scale from 0.985 or 0.96) and an **instant exit**, so closing never waits and input is never blocked by an animation.
- **Panel slide-in** starts two frames after the window is shown, so WebKitGTK's slow first frame after mapping lands before the motion, not inside it.
- **Reduced motion** (`prefers-reduced-motion: reduce`): a global rule in `base.css` makes every animation and transition instant, and FLIP is skipped in JS (`prefersReducedMotion()`).

## Compositing hygiene (WebKitGTK)

- No `backdrop-filter`, `filter`, `mix-blend-mode`, blur, or `transition: all`.
- Elevation is a hairline border on `--surface`, never a drop shadow. The only shadows are static 1 px insets used as borders.
- `contain: layout paint` on the shell, sidebar, note list and task text; `contain: layout` on the scroll container.
- Animate only what is on screen: FLIP skips overscan rows, which otherwise each get a compositing layer for motion nobody sees (measured on S11).
- `will-change` is not used; WebKit promotes animating elements itself, and permanent promotion costs memory.
- The task list is virtualized, so `content-visibility` is not needed.

## Components and states

Every interactive element has hover, pressed (`:active`, `scale(0.94-0.98)`), `:focus-visible` (2 px `--focus-ring` outline, offset 2 px) and disabled states where applicable. Feedback is instant: state changes paint in the next frame; no spinners for local actions.

| Component    | Notes                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Icon button  | `.icon-button`: 36 px (32 px inside rows), icon 16 px. Always has `aria-label` and `title`.                                                                                                                                                                                                                                                                                                                              |
| Icons        | `<Icon name>`: one set, 24 px grid drawn at 16 px, 1.5 px stroke, round caps. Add new icons to `Icon.tsx`; no glyphs as icons.                                                                                                                                                                                                                                                                                           |
| Checkbox     | 16 px box in a 32 px target; the fill and check enter with transform + opacity.                                                                                                                                                                                                                                                                                                                                          |
| Switch       | `.switch` on a native checkbox; knob moves with `transform`.                                                                                                                                                                                                                                                                                                                                                             |
| Segmented    | `.segmented` group of buttons with `aria-pressed`.                                                                                                                                                                                                                                                                                                                                                                       |
| Select       | `design/Select.tsx`: a button with a drawn chevron opening an in-page listbox (menu motion, check on the current option, arrows/Home/End/type-ahead, Escape closes only the menu). The choice shows at once; pass the save promise so it is held until the save settles. Not the native `<select>`: under WebKitGTK/XWayland its GTK menu took ~260 ms to open (2.8 s the first time) and ~360 ms to show the new value. |
| Menu         | Surface + hairline + `--radius-lg`, entrance motion, `role="menu"`, first item focused, Up/Down/Home/End, Escape closes.                                                                                                                                                                                                                                                                                                 |
| Overlay      | Full-panel `role="dialog"`, focus moves in on open and back on close, Escape closes.                                                                                                                                                                                                                                                                                                                                     |
| Priority     | `.priority-mark`: three bars of rising height; the filled count is the level (1 low, 2 medium, 3 high), so it reads without color (WCAG 1.4.1). The priority color reinforces it. "None" shows empty bars on hover only.                                                                                                                                                                                                 |
| High count   | `.profile-high-badge`: the high-priority glyph plus a number in `--priority-high`, no fill: quiet metadata that explains itself, not an "unread" pill.                                                                                                                                                                                                                                                                   |
| Note row     | Title, then last-edited (time today, date otherwise; it's also the sort order). The move control overlays the row's right end on hover or focus while the date fades, so the row keeps the full width.                                                                                                                                                                                                                   |
| Toast        | Errors appear at the bottom as a quiet toast with a danger dot and a dismiss button; never over the header.                                                                                                                                                                                                                                                                                                              |
| Empty states | Say what to do next: "No notes yet" + "New note".                                                                                                                                                                                                                                                                                                                                                                        |

UI chrome is not selectable (`user-select: none` on `body`); editable text and inputs opt back in.

## Writing

Plain, sentence case, named by what the user does: "New note", "Move note to trash", "Rebuild suggestions". Counts are numbers ("2 of 9 done"). Hints are short and specific ("Ctrl+Alt+1–9 switches profiles"). No eyebrows above headings, no middle-dot-joined metadata, no filler descriptions.

## Do and don't

| Do                                                   | Don't                                                |
| ---------------------------------------------------- | ---------------------------------------------------- |
| Use a token for every value                          | Hard-code a hex color or a pixel size in a component |
| Animate transform/opacity with the motion tokens     | Animate layout properties, colors, shadows or `all`  |
| Reserve space and reveal with opacity                | Insert elements on hover or toggle that push content |
| Use the accent as a fill                             | Color text with the profile accent                   |
| Use hairlines and surfaces for elevation             | Add drop shadows, blur or `backdrop-filter`          |
| Add icons to `Icon.tsx`                              | Use Unicode glyphs or a second icon set              |
| Use generic font families                            | Name fonts that may not be installed                 |
| Give every control a visible focus state and a label | Remove outlines or rely on color alone               |
| Measure with `npm run perf` after visual changes     | Assume a CSS change is free in WebKitGTK             |
