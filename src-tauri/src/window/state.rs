use std::{
    io,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, State,
    Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_autostart::ManagerExt;

use crate::db::{AppError, Database};

use super::{
    geometry::{
        DEFAULT_HEIGHT, FALLBACK_TOP_BAR_HEIGHT, LayoutMode, MonitorArea, WindowLevel, WindowState,
        apply_width_preset, clamp_state_to_monitor, fallback_monitor,
    },
    handle, panel,
};

const WINDOW_STATE_KEY: &str = "window_state";
const HIDE_ANIMATION_MILLIS: u64 = 280;
const WINDOW_STATE_SAVE_DEBOUNCE_MILLIS: u64 = 180;

#[derive(Default)]
struct WindowStatePersistence {
    generation: AtomicU64,
    scheduled: AtomicBool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: String,
    pub label: String,
    pub primary: bool,
}

fn logical(value: i32, scale_factor: f64) -> i32 {
    (f64::from(value) / scale_factor).round() as i32
}

fn logical_size(value: u32, scale_factor: f64) -> u32 {
    (f64::from(value) / scale_factor).round().max(1.0) as u32
}

fn area_from_monitor(monitor: &Monitor, is_primary: bool) -> MonitorArea {
    let scale_factor = monitor.scale_factor();
    let monitor_position = monitor.position();
    let monitor_size = monitor.size();
    let work_area = monitor.work_area();
    let work_area_is_full_screen = work_area.position.x == monitor_position.x
        && work_area.position.y == monitor_position.y
        && work_area.size.width == monitor_size.width
        && work_area.size.height == monitor_size.height;
    let (x, y, width, height) =
        if work_area_is_full_screen || work_area.size.width == 0 || work_area.size.height == 0 {
            (
                monitor_position.x,
                monitor_position
                    .y
                    .saturating_add(FALLBACK_TOP_BAR_HEIGHT as i32),
                monitor_size.width,
                monitor_size.height.saturating_sub(FALLBACK_TOP_BAR_HEIGHT),
            )
        } else {
            (
                work_area.position.x,
                work_area.position.y,
                work_area.size.width,
                work_area.size.height,
            )
        };
    let id = monitor
        .name()
        .cloned()
        .unwrap_or_else(|| format!("{}:{}", monitor_position.x, monitor_position.y));
    MonitorArea {
        id,
        x: logical(x, scale_factor),
        y: logical(y, scale_factor),
        width: logical_size(width, scale_factor),
        height: logical_size(height, scale_factor),
        primary: is_primary,
    }
}

pub fn available_monitor_areas(app: &AppHandle) -> Result<Vec<MonitorArea>, String> {
    let panel_window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    let monitors = panel_window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let primary = panel_window
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .map(|monitor| area_from_monitor(&monitor, true));
    Ok(monitors
        .iter()
        .map(|monitor| {
            let area = area_from_monitor(monitor, false);
            let is_primary = primary
                .as_ref()
                .is_some_and(|primary_area| primary_area.id == area.id);
            MonitorArea {
                primary: is_primary,
                ..area
            }
        })
        .collect())
}

fn selected_area<'a>(
    areas: &'a [MonitorArea],
    requested: Option<&str>,
) -> Result<&'a MonitorArea, String> {
    fallback_monitor(areas, requested).ok_or_else(|| "No display monitor is available".to_string())
}

fn persisted_state(database: &Database) -> Result<WindowState, AppError> {
    Ok(database
        .setting(WINDOW_STATE_KEY)?
        .and_then(|json| serde_json::from_str::<WindowState>(&json).ok())
        .unwrap_or_default())
}

fn persist_state(database: &Database, state: &WindowState) -> Result<(), String> {
    let value = serde_json::to_string(state).map_err(|error| error.to_string())?;
    database
        .save_setting(WINDOW_STATE_KEY, &value)
        .map_err(|error| error.to_string())
}

fn managed_state(app: &AppHandle) -> Result<WindowState, String> {
    app.state::<Mutex<WindowState>>()
        .lock()
        .map(|state| state.clone())
        .map_err(|_| "Window state lock is unavailable".to_string())
}

fn set_managed_state(app: &AppHandle, next: WindowState) -> Result<(), String> {
    let state = app.state::<Mutex<WindowState>>();
    let mut current = state
        .lock()
        .map_err(|_| "Window state lock is unavailable".to_string())?;
    *current = next;
    Ok(())
}

fn geometry_for_state(
    app: &AppHandle,
    state: &WindowState,
) -> Result<(Vec<MonitorArea>, MonitorArea), String> {
    let areas = available_monitor_areas(app)?;
    if let Some(cache) = app.try_state::<Mutex<Vec<MonitorArea>>>()
        && let Ok(mut cached_areas) = cache.lock()
    {
        *cached_areas = areas.clone();
    }
    let area = selected_area(&areas, state.monitor.as_deref())?.clone();
    Ok((areas, area))
}

static FIRST_SHOW_DONE: AtomicBool = AtomicBool::new(false);
/// Whether a desktop-widget panel is currently lowered behind other windows.
/// Raising only when it is avoids redundant window-manager requests, which
/// themselves cause focus changes under Mutter.
static DESKTOP_WIDGET_SUNK: AtomicBool = AtomicBool::new(false);
/// If the frontend never reports ready, show the panel anyway after this long.
const FIRST_SHOW_FALLBACK: Duration = Duration::from_millis(1500);

/// Maps the panel for the first time: on `panel_ready` from the frontend, or
/// after FIRST_SHOW_FALLBACK. Later calls do nothing.
pub fn show_panel_first_time(app: &AppHandle) {
    if FIRST_SHOW_DONE.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(panel_window) = app.get_webview_window("main")
        && panel_window.show().is_ok()
    {
        log_panel_shown();
    }
}

/// Perf builds: when the panel first became visible, compared by scripts/perf
/// with the webview's first painted frame ("visible but unpainted" time).
fn log_panel_shown() {
    if cfg!(debug_assertions) || std::env::var("VITE_DEV_PERF").as_deref() == Ok("1") {
        let epoch_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default();
        eprintln!("[DEV_PERF] panel_shown_epoch_ms={epoch_ms}");
    }
}

pub fn initialize(app: &AppHandle, database: &Database) -> Result<(), String> {
    let mut state = persisted_state(database).map_err(|error| error.to_string())?;
    let force_visible = (cfg!(debug_assertions)
        || std::env::var("VITE_DEV_PERF").as_deref() == Ok("1"))
        && std::env::var_os("DEV_NOTES_PERF_VISIBLE").is_some();
    let app_handle = app.clone();
    let areas = available_monitor_areas(app)?;
    let area = selected_area(&areas, state.monitor.as_deref())?.clone();
    app.manage(Mutex::new(areas.clone()));
    clamp_state_to_monitor(&mut state, &area);
    let serialized = serde_json::to_string(&state).map_err(|error| error.to_string())?;
    database
        .save_setting(WINDOW_STATE_KEY, &serialized)
        .map_err(|error| error.to_string())?;
    app.manage(Mutex::new(state.clone()));
    app.manage(WindowStatePersistence::default());

    let panel_window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    panel::apply_geometry(&panel_window, &state, &area).map_err(|error| error.to_string())?;
    panel::apply_window_level(&panel_window, &state).map_err(|error| error.to_string())?;
    if !std::env::args().any(|argument| argument == "--autostart") {
        // Opened from the launcher: show a desktop widget in front until the
        // user moves on, instead of mapping it straight under their windows.
        panel::raise_desktop_widget(&panel_window, &state).map_err(|error| error.to_string())?;
    }
    let mut handle_state = state.clone();
    if state.window_level == WindowLevel::DesktopWidget
        && std::env::args().any(|argument| argument == "--autostart")
    {
        // Started at login, a desktop widget rests behind other windows: show
        // the handle so it can be brought forward.
        handle_state.hidden = true;
        DESKTOP_WIDGET_SUNK.store(true, Ordering::SeqCst);
    }
    if force_visible {
        handle_state.hidden = false;
    }
    handle::build(&app_handle, &handle_state, &area).map_err(|error| error.to_string())?;

    // Paint the window in the theme's canvas color from the start, and keep it
    // unmapped until the page has rendered (panel_ready), so it never appears
    // as an empty white or black rectangle.
    let canvas = match panel_window.theme() {
        Ok(tauri::Theme::Dark) => tauri::window::Color(0x16, 0x18, 0x1b, 0xff), // --canvas, dark
        _ => tauri::window::Color(0xf4, 0xf5, 0xf6, 0xff),                      // --canvas, light
    };
    let _ = panel_window.set_background_color(Some(canvas));
    if state.hidden && !force_visible {
        panel_window.hide().map_err(|error| error.to_string())?;
        FIRST_SHOW_DONE.store(true, Ordering::SeqCst);
    } else {
        let fallback_app = app_handle.clone();
        let _ = thread::spawn(move || {
            thread::sleep(FIRST_SHOW_FALLBACK);
            show_panel_first_time(&fallback_app);
        });
    }
    if force_visible {
        panel_window
            .set_size(LogicalSize::new(460.0, f64::from(state.height)))
            .map_err(|error| error.to_string())?;
        panel_window
            .set_focus()
            .map_err(|error| error.to_string())?;
        eprintln!(
            "dev-notes: perf visibility override (saved_hidden={}, visible={})",
            state.hidden,
            panel_window.is_visible().unwrap_or(false),
        );
        let panel_window = panel_window.clone();
        let _ = thread::spawn(move || {
            thread::sleep(FIRST_SHOW_FALLBACK);
            for _ in 0..10 {
                thread::sleep(Duration::from_millis(300));
                if !panel_window.is_visible().unwrap_or(false) {
                    if let Err(error) = panel_window.show() {
                        eprintln!("dev-notes: failed to show perf window: {error}");
                    }
                    continue;
                }
                if let Err(error) = panel_window.set_focus() {
                    eprintln!("dev-notes: failed to focus perf window: {error}");
                }
                return;
            }
            eprintln!("dev-notes: perf window did not become visible after retries");
        });
    }
    if state.autostart {
        app_handle
            .autolaunch()
            .enable()
            .map_err(|error| error.to_string())?;
    } else {
        app_handle
            .autolaunch()
            .disable()
            .map_err(|error| error.to_string())?;
    }
    build_tray(&app_handle).map_err(|error| error.to_string())?;
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "Hide", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &settings, &quit])?;
    let icon = app
        .default_window_icon()
        .ok_or_else(|| io::Error::other("The default application icon is missing"))?
        .clone();
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("dev-notes")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                let _ = super::state::show_panel(app);
            }
            "hide" => {
                let _ = super::state::hide_panel(app);
            }
            "settings" => {
                let _ = super::state::show_panel(app);
                let _ = app.emit_to("main", "open-settings", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

pub fn get_window_state(state: State<'_, Mutex<WindowState>>) -> Result<WindowState, String> {
    state
        .lock()
        .map(|value| value.clone())
        .map_err(|_| "Window state lock is unavailable".to_string())
}

pub fn save_window_state(
    mut next: WindowState,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let (areas, area) = geometry_for_state(&app, &next)?;
    clamp_state_to_monitor(&mut next, &area);
    apply_state(&app, &database, next.clone(), &area)?;
    let _ = areas;
    Ok(next)
}

pub fn get_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let areas = available_monitor_areas(&app)?;
    Ok(areas
        .into_iter()
        .map(|area| MonitorInfo {
            label: area.id.clone(),
            id: area.id,
            primary: area.primary,
        })
        .collect())
}

fn apply_state(
    app: &AppHandle,
    database: &Database,
    next: WindowState,
    area: &MonitorArea,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    let handle_window = app
        .get_webview_window("handle")
        .ok_or_else(|| "The handle window is missing".to_string())?;
    set_managed_state(app, next.clone())?;
    panel::apply_geometry(&window, &next, area).map_err(|error| error.to_string())?;
    panel::apply_window_level(&window, &next).map_err(|error| error.to_string())?;
    handle::apply_geometry(&handle_window, &next, area).map_err(|error| error.to_string())?;
    persist_state(database, &next)?;
    Ok(())
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    match event {
        WindowEvent::Focused(false) => {
            sink_desktop_widget_once_focus_leaves(app.clone());
            return;
        }
        WindowEvent::Focused(true) => {
            raise_desktop_widget_in_use(app);
            return;
        }
        _ => {}
    }
    let state = app.state::<Mutex<WindowState>>();
    let Ok(mut next) = state.lock() else {
        return;
    };
    let areas = app.state::<Mutex<Vec<MonitorArea>>>();
    let Ok(areas) = areas.lock() else {
        return;
    };
    let Ok(area) = selected_area(&areas, next.monitor.as_deref()) else {
        return;
    };
    let area = area.clone();
    drop(areas);
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    let mut repair_position = false;
    let mut repair_size = false;
    let requested_geometry = match event {
        WindowEvent::Resized(PhysicalSize { width, height }) => {
            next.width = (f64::from(*width) / scale_factor).round().max(1.0) as u32;
            if next.layout_mode == LayoutMode::Floating {
                next.height = (f64::from(*height) / scale_factor).round().max(1.0) as u32;
            }
            Some((next.width, next.height, next.y))
        }
        WindowEvent::Moved(PhysicalPosition { x, y }) => {
            if next.layout_mode == LayoutMode::Floating {
                next.y = logical(*y, scale_factor);
            }
            repair_position = logical(*x, scale_factor) != area.x
                || (next.layout_mode == LayoutMode::FullHeight
                    && logical(*y, scale_factor) != area.y);
            Some((next.width, next.height, next.y))
        }
        _ => return,
    };
    clamp_state_to_monitor(&mut next, &area);
    if let Some((width, height, y)) = requested_geometry {
        repair_size = width != next.width || height != next.height;
        repair_position |= y != next.y;
    }
    if let Some(panel_window) = app.get_webview_window("main") {
        if repair_size {
            let _ = panel::apply_size(&panel_window, &next, &area);
        }
        if repair_position {
            let _ = panel::apply_position(&panel_window, &next, &area);
        }
    }
    drop(next);
    schedule_window_state_persist(app);
}

/// How long to wait after a focus loss before deciding the user has moved on.
const FOCUS_SETTLE: Duration = Duration::from_millis(150);

/// Lowers a desktop-widget panel once focus has really left the app.
///
/// GTK also reports a focus loss when WebKit opens a dropdown menu (the menu
/// grabs the keyboard). Lowering then would hide the panel while the user is
/// choosing an option, so this waits while one of our own menus is open and
/// only lowers the panel if it is still unfocused once the menu has closed.
fn sink_desktop_widget_once_focus_leaves(app: AppHandle) {
    #[cfg(target_os = "linux")]
    gtk::glib::timeout_add_local_once(FOCUS_SETTLE, move || {
        let Some(panel_window) = app.get_webview_window("main") else {
            return;
        };
        if panel_window.is_focused().unwrap_or(false) {
            return;
        }
        if app_menu_is_open() {
            sink_desktop_widget_once_focus_leaves(app);
            return;
        }
        sink_desktop_widget(&app, &panel_window);
    });
    #[cfg(not(target_os = "linux"))]
    if let Some(panel_window) = app.get_webview_window("main") {
        sink_desktop_widget(&app, &panel_window);
    }
}

/// A desktop-widget panel that was clicked while resting behind other windows
/// (visible on an uncovered desktop) comes forward, and the handle goes away.
fn raise_desktop_widget_in_use(app: &AppHandle) {
    let Ok(state) = managed_state(app) else {
        return;
    };
    if state.window_level != WindowLevel::DesktopWidget || state.hidden {
        return;
    }
    if !DESKTOP_WIDGET_SUNK.swap(false, Ordering::SeqCst) {
        return;
    }
    let Some(panel_window) = app.get_webview_window("main") else {
        return;
    };
    let result = panel::raise_desktop_widget(&panel_window, &state)
        .and_then(|()| handle::show_for_panel_hidden(app, false));
    if let Err(error) = result {
        eprintln!("dev-notes: failed to raise the desktop widget: {error}");
    }
}

/// Lowers a desktop-widget panel and shows the edge handle, so a panel that is
/// now covered by other windows can be found and brought back with one click,
/// as after Hide.
fn sink_desktop_widget(app: &AppHandle, panel_window: &tauri::WebviewWindow) {
    let Ok(state) = managed_state(app) else {
        return;
    };
    if state.window_level != WindowLevel::DesktopWidget || state.hidden {
        return;
    }
    if DESKTOP_WIDGET_SUNK.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = panel::sink_desktop_widget(panel_window, &state)
        .and_then(|()| handle::show_for_panel_hidden(app, true));
    if let Err(error) = result {
        eprintln!("dev-notes: failed to lower the desktop widget: {error}");
    }
}

/// Whether one of the app's own popup windows (a dropdown menu) is showing.
#[cfg(target_os = "linux")]
fn app_menu_is_open() -> bool {
    use gtk::prelude::*;
    gtk::Window::list_toplevels().iter().any(|widget| {
        widget.downcast_ref::<gtk::Window>().is_some_and(|window| {
            window.window_type() == gtk::WindowType::Popup && window.is_visible()
        })
    })
}

fn schedule_window_state_persist(app: &AppHandle) {
    let persistence = app.state::<WindowStatePersistence>();
    persistence.generation.fetch_add(1, Ordering::AcqRel);
    if persistence.scheduled.swap(true, Ordering::AcqRel) {
        return;
    }

    let app = app.clone();
    thread::spawn(move || {
        loop {
            let persistence = app.state::<WindowStatePersistence>();
            let generation = persistence.generation.load(Ordering::Acquire);
            thread::sleep(Duration::from_millis(WINDOW_STATE_SAVE_DEBOUNCE_MILLIS));
            if persistence.generation.load(Ordering::Acquire) != generation {
                continue;
            }

            let result = managed_state(&app).and_then(|state| {
                let database = app.state::<Database>();
                persist_state(&database, &state)
            });
            if let Err(error) = result {
                eprintln!("dev-notes: failed to persist window geometry: {error}");
            }
            if persistence.generation.load(Ordering::Acquire) != generation {
                continue;
            }

            persistence.scheduled.store(false, Ordering::Release);
            if persistence.generation.load(Ordering::Acquire) == generation
                || persistence.scheduled.swap(true, Ordering::AcqRel)
            {
                break;
            }
        }
    });
}

fn complete_hide(app: &AppHandle) -> Result<(), String> {
    let panel = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    let state = app.state::<Mutex<WindowState>>();
    let state = state
        .lock()
        .map_err(|_| "Window state lock is unavailable".to_string())?
        .clone();
    if !state.hidden {
        return Ok(());
    }
    panel.hide().map_err(|error| error.to_string())?;
    handle::show_for_panel_hidden(app, true).map_err(|error| error.to_string())?;
    if let Some(handle_window) = app.get_webview_window("handle") {
        let areas = available_monitor_areas(app)?;
        let area = selected_area(&areas, state.monitor.as_deref())?;
        handle::apply_geometry(&handle_window, &state, area).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn hide_panel(app: &AppHandle) -> Result<(), String> {
    let database = app.state::<Database>();
    let mut next = managed_state(app)?;
    if next.hidden {
        return Ok(());
    }
    next.hidden = true;
    set_managed_state(app, next.clone())?;
    persist_state(&database, &next)?;
    app.emit_to("main", "panel-slide-out", ())
        .map_err(|error| error.to_string())?;
    let app_for_timeout = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(HIDE_ANIMATION_MILLIS));
        let _ = complete_hide(&app_for_timeout);
    });
    Ok(())
}

pub fn finish_hide_panel(app: AppHandle) -> Result<(), String> {
    complete_hide(&app)
}

pub fn show_panel(app: &AppHandle) -> Result<(), String> {
    let database = app.state::<Database>();
    let mut next = managed_state(app)?;
    next.hidden = false;
    let (areas, area) = geometry_for_state(app, &next)?;
    clamp_state_to_monitor(&mut next, &area);
    let panel_window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    set_managed_state(app, next.clone())?;
    panel::apply_geometry(&panel_window, &next, &area).map_err(|error| error.to_string())?;
    DESKTOP_WIDGET_SUNK.store(false, Ordering::SeqCst);
    panel::raise_desktop_widget(&panel_window, &next).map_err(|error| error.to_string())?;
    handle::show_for_panel_hidden(app, false).map_err(|error| error.to_string())?;
    panel::raise_desktop_widget(&panel_window, &next).map_err(|error| error.to_string())?;
    panel_window.show().map_err(|error| error.to_string())?;
    panel_window
        .set_focus()
        .map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    app.emit_to("main", "panel-slide-in", ())
        .map_err(|error| error.to_string())?;
    let _ = areas;
    Ok(())
}

pub fn toggle_panel(app: &AppHandle) -> Result<(), String> {
    if managed_state(app)?.hidden {
        show_panel(app)
    } else {
        hide_panel(app)
    }
}

pub fn set_layout_mode(
    layout_mode: LayoutMode,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let mut next = managed_state(&app)?;
    next.layout_mode = layout_mode;
    if layout_mode == LayoutMode::Floating && next.height == 0 {
        next.height = DEFAULT_HEIGHT;
    }
    let (areas, area) = geometry_for_state(&app, &next)?;
    clamp_state_to_monitor(&mut next, &area);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    let handle_window = app
        .get_webview_window("handle")
        .ok_or_else(|| "The handle window is missing".to_string())?;
    set_managed_state(&app, next.clone())?;
    panel::apply_geometry(&window, &next, &area).map_err(|error| error.to_string())?;
    handle::apply_geometry(&handle_window, &next, &area).map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    let _ = areas;
    Ok(next)
}

pub fn set_window_level(
    window_level: WindowLevel,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let mut next = managed_state(&app)?;
    next.window_level = window_level;
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    set_managed_state(&app, next.clone())?;
    panel::apply_window_level(&window, &next).map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    Ok(next)
}

pub fn set_width_preset(
    preset: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let mut next = managed_state(&app)?;
    let (areas, area) = geometry_for_state(&app, &next)?;
    next.width = apply_width_preset(&preset, area.width)
        .ok_or_else(|| format!("Unknown width preset: {preset}"))?;
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    set_managed_state(&app, next.clone())?;
    panel::apply_size(&window, &next, &area).map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    let _ = areas;
    Ok(next)
}

pub fn set_monitor(
    monitor_id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let mut next = managed_state(&app)?;
    next.monitor = Some(monitor_id);
    let (areas, area) = geometry_for_state(&app, &next)?;
    clamp_state_to_monitor(&mut next, &area);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    let handle_window = app
        .get_webview_window("handle")
        .ok_or_else(|| "The handle window is missing".to_string())?;
    set_managed_state(&app, next.clone())?;
    panel::apply_geometry(&window, &next, &area).map_err(|error| error.to_string())?;
    handle::apply_geometry(&handle_window, &next, &area).map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    let _ = areas;
    Ok(next)
}

pub fn set_autostart_enabled(
    enabled: bool,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    if enabled {
        app.autolaunch()
            .enable()
            .map_err(|error| error.to_string())?;
    } else {
        app.autolaunch()
            .disable()
            .map_err(|error| error.to_string())?;
    }
    let mut next = managed_state(&app)?;
    next.autostart = enabled;
    persist_state(&database, &next)?;
    set_managed_state(&app, next.clone())?;
    Ok(next)
}

pub fn set_panel_y(
    y: i32,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<WindowState, String> {
    let mut next = managed_state(&app)?;
    if next.layout_mode != LayoutMode::Floating {
        return Err("Vertical movement is available only in floating mode".into());
    }
    next.y = y;
    let (areas, area) = geometry_for_state(&app, &next)?;
    clamp_state_to_monitor(&mut next, &area);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    set_managed_state(&app, next.clone())?;
    panel::apply_position(&window, &next, &area).map_err(|error| error.to_string())?;
    persist_state(&database, &next)?;
    let _ = areas;
    Ok(next)
}
