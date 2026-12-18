pub mod geometry;
pub mod handle;
pub mod panel;
pub mod state;

use std::sync::Mutex;

use tauri::{AppHandle, State, WebviewWindow, Window, WindowEvent};

use crate::db::Database;

pub use geometry::{LayoutMode, WindowLevel, WindowState};
pub use state::MonitorInfo;

#[tauri::command]
pub async fn set_window_title(window: WebviewWindow, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn hide_panel(app: AppHandle) -> Result<(), String> {
    state::hide_panel(&app)
}

/// Sent once by the frontend after its first render with data, so the panel
/// is mapped already painted.
#[tauri::command]
pub fn panel_ready(app: AppHandle) {
    state::show_panel_first_time(&app);
}

#[tauri::command]
pub async fn show_panel(app: AppHandle) -> Result<(), String> {
    state::show_panel(&app)
}

#[tauri::command]
pub async fn toggle_panel(app: AppHandle) -> Result<(), String> {
    state::toggle_panel(&app)
}

#[tauri::command]
pub async fn finish_hide_panel(app: AppHandle) -> Result<(), String> {
    state::finish_hide_panel(app)
}

#[tauri::command]
pub async fn get_window_state(state: State<'_, Mutex<WindowState>>) -> Result<WindowState, String> {
    state::get_window_state(state)
}

#[tauri::command]
pub async fn save_window_state(
    window_state: WindowState,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::save_window_state(window_state, app, database)
}

#[tauri::command]
pub async fn get_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    state::get_monitors(app)
}

#[tauri::command]
pub async fn set_layout_mode(
    layout_mode: LayoutMode,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_layout_mode(layout_mode, app, database)
}

#[tauri::command]
pub async fn set_window_level(
    window_level: WindowLevel,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_window_level(window_level, app, database)
}

#[tauri::command]
pub async fn set_width_preset(
    preset: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_width_preset(preset, app, database)
}

#[tauri::command]
pub async fn set_monitor(
    monitor_id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_monitor(monitor_id, app, database)
}

#[tauri::command]
pub async fn set_autostart_enabled(
    enabled: bool,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_autostart_enabled(enabled, app, database)
}

#[tauri::command]
pub async fn set_panel_y(
    y: i32,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    state::set_panel_y(y, app, database)
}

pub fn initialize(app: &AppHandle, database: &Database) -> Result<(), String> {
    state::initialize(app, database)
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    state::on_window_event(window, event);
}
