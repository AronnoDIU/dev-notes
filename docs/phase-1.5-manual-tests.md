# Phase 1.5 manual test checklist

Run the desktop app from the repository root with `npm run tauri dev`. On GNOME/Wayland, confirm the console reports the active GDK backend; it should be `x11`.

## Panel and visibility

- [ ] Start the app and confirm the undecorated panel is docked to the left edge of the primary monitor.
- [ ] Hide the panel with its header button; confirm it slides left and the small handle appears.
- [ ] Click the handle and confirm the panel slides back in and the handle disappears.
- [ ] Repeat hide/show using the system tray Show and Hide actions.
- [ ] Run `dev-notes --toggle` once to hide and again to show; confirm it does not create another process/window.

## Geometry and persistence

- [ ] Resize width using the right edge; confirm it remains between 240px and 600px.
- [ ] Double-click the right edge and confirm width returns to 340px.
- [ ] Apply S, M, and L presets and confirm widths are 260px, 340px, and 460px (screen space permitting).
- [ ] Select Floating layout, drag the panel header vertically, and resize using the top and bottom edges.
- [ ] Restart the app and confirm the chosen width, height, layout, vertical position, monitor, and window level restore.
- [ ] Hide the panel, quit from the tray, restart, and confirm it starts hidden with the handle visible.
- [ ] Change the selected monitor and confirm the panel docks on that monitor; disconnect it and confirm fallback to primary.

## Window level and accessibility

- [ ] Choose Desktop widget and confirm the panel stays behind ordinary windows; restore Always on top.
- [ ] Enable `prefers-reduced-motion` in the desktop/webview environment and verify hide/show completes without a slide animation or getting stuck.
- [ ] Open Settings and confirm layout, level, monitor, width presets, and autostart controls fit within the 340px panel.
- [ ] Toggle Start at login on/off and confirm the corresponding desktop autostart entry is enabled/removed; verify autostart restores the last state.

## Tray and recovery

- [ ] Use tray Settings to show the panel and open Settings; use tray Quit to exit.
- [ ] Confirm the handle click always recovers a hidden panel after changing monitor or layout.
