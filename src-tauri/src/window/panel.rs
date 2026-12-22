use tauri::{LogicalPosition, LogicalSize, WebviewWindow};

use super::geometry::{DockPosition, MonitorArea, WindowLevel, WindowState, dock_position};

pub fn apply_geometry(
    window: &WebviewWindow,
    state: &WindowState,
    area: &MonitorArea,
) -> tauri::Result<DockPosition> {
    let position = dock_position(area, state.layout_mode, state.width, state.height, state.y);
    window.set_position(LogicalPosition::new(
        f64::from(position.x),
        f64::from(position.y),
    ))?;
    window.set_size(LogicalSize::new(
        f64::from(position.width),
        f64::from(position.height),
    ))?;
    window.set_min_size(Some(LogicalSize::new(
        f64::from(position.width.min(240)),
        f64::from(position.height.min(120)),
    )))?;
    Ok(position)
}

pub fn apply_position(
    window: &WebviewWindow,
    state: &WindowState,
    area: &MonitorArea,
) -> tauri::Result<DockPosition> {
    let position = dock_position(area, state.layout_mode, state.width, state.height, state.y);
    window.set_position(LogicalPosition::new(
        f64::from(position.x),
        f64::from(position.y),
    ))?;
    Ok(position)
}

pub fn apply_size(
    window: &WebviewWindow,
    state: &WindowState,
    area: &MonitorArea,
) -> tauri::Result<DockPosition> {
    let position = dock_position(area, state.layout_mode, state.width, state.height, state.y);
    window.set_size(LogicalSize::new(
        f64::from(position.width),
        f64::from(position.height),
    ))?;
    Ok(position)
}

/// Applies the saved window level.
///
/// A desktop widget rests below other windows, but only while it is not in
/// use: when the panel has focus it stays where it is, and
/// [`sink_desktop_widget`] lowers it once focus moves elsewhere. Lowering a
/// focused panel would make it vanish under the cursor, with the settings that
/// could undo it inside the hidden window.
pub fn apply_window_level(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    match state.window_level {
        WindowLevel::AlwaysOnTop => {
            window.set_always_on_bottom(false)?;
            window.set_always_on_top(true)?;
        }
        WindowLevel::DesktopWidget => {
            window.set_always_on_top(false)?;
            window.set_always_on_bottom(!window.is_focused().unwrap_or(false))?;
        }
    }
    Ok(())
}

/// Brings a desktop-widget panel above other windows for a deliberate show
/// (tray, launcher, handle, toggle). It sinks again when it loses focus.
pub fn raise_desktop_widget(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    if state.window_level == WindowLevel::DesktopWidget {
        window.set_always_on_bottom(false)?;
    }
    Ok(())
}

/// Returns a desktop-widget panel to its resting place below other windows.
pub fn sink_desktop_widget(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    if state.window_level == WindowLevel::DesktopWidget {
        window.set_always_on_bottom(true)?;
    }
    Ok(())
}
