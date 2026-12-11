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

pub fn apply_window_level(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    match state.window_level {
        WindowLevel::AlwaysOnTop => {
            window.set_always_on_bottom(false)?;
            window.set_always_on_top(true)?;
        }
        WindowLevel::DesktopWidget => {
            window.set_always_on_top(false)?;
            window.set_always_on_bottom(true)?;
        }
    }
    Ok(())
}
