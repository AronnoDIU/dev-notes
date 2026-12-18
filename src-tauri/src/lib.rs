mod db;
mod models;
mod notes;
mod ordering;
mod profiles;
mod search;
mod snap_instance;
mod spell;
mod suggest;
pub mod sync;
mod tasks;
#[path = "window/mod.rs"]
mod window;

use tauri::{AppHandle, Manager};

fn dev_perf_enabled() -> bool {
    cfg!(debug_assertions) || std::env::var("VITE_DEV_PERF").as_deref() == Ok("1")
}

/// Relays dev-only frontend performance reports to stderr for scripts/perf.
#[tauri::command]
fn dev_perf_report(report: String) {
    if dev_perf_enabled() {
        eprintln!("[DEV_PERF] frontend_report={report}");
    }
}

/// Dev-only: resizes the panel through GTK, standing in for a WM resize drag in
/// the perf harness (scenario S8). Refused outside perf-enabled builds.
#[tauri::command]
fn dev_perf_resize(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    if !dev_perf_enabled() {
        return Err("dev_perf_resize is only available in perf builds".into());
    }
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The panel window is missing".to_string())?;
    window
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|error| error.to_string())
}

/// Dev-only: clicks the button inside the handle window's own page, so the perf
/// harness exercises the real show-via-handle path (scenario S7).
#[tauri::command]
fn dev_perf_click_handle(app: AppHandle) -> Result<(), String> {
    if !dev_perf_enabled() {
        return Err("dev_perf_click_handle is only available in perf builds".into());
    }
    app.get_webview_window("handle")
        .ok_or_else(|| "The handle window is missing".to_string())?
        .eval("document.querySelector('button.handle').click()")
        .map_err(|error| error.to_string())
}

/// Shows the panel, or toggles it for `--toggle`, when the app is launched again.
fn handle_second_launch(app: &AppHandle, args: &[String]) {
    let app = app.clone();
    let toggle = args.iter().any(|argument| argument == "--toggle");
    tauri::async_runtime::spawn(async move {
        let result = if toggle {
            window::toggle_panel(app).await
        } else {
            window::show_panel(app).await
        };
        if let Err(error) = result {
            eprintln!("dev-notes: failed to handle second launch: {error}");
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let snap_listener = match snap_instance::socket_path() {
        Some(path) => {
            let args: Vec<String> = std::env::args().collect();
            match snap_instance::acquire(&path, &args) {
                Ok(snap_instance::Launch::Forwarded) => return Ok(()),
                Ok(snap_instance::Launch::Primary(listener)) => Some(listener),
                Err(error) => {
                    eprintln!(
                        "dev-notes: single-instance socket unavailable, launching normally: {error}"
                    );
                    None
                }
            }
        }
        None => None,
    };
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        Some(vec!["--autostart"]),
    ));
    if snap_listener.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            handle_second_launch(app, &args);
        }));
    }
    builder
        .on_window_event(window::on_window_event)
        .setup(move |app| {
            use tauri::Manager;

            if let Some(listener) = snap_listener {
                let app_handle = app.handle().clone();
                snap_instance::serve(listener, move |args| {
                    handle_second_launch(&app_handle, &args);
                });
            }

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let database = db::Database::open(&data_dir.join("dev-notes.sqlite3"))?;
            profiles::ensure_default_profile(&database)?;
            app.manage(database);
            app.manage(suggest::SuggestionState::default());
            app.manage(spell::SpellState::default());
            let database = app.state::<db::Database>();
            let app_handle = app.handle().clone();
            window::initialize(&app_handle, &database).map_err(std::io::Error::other)?;
            let suggestion_app = app_handle.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let database = suggestion_app.state::<db::Database>();
                let suggestion_state = suggestion_app.state::<suggest::SuggestionState>();
                if let Err(error) = suggest::initialize(database.inner(), &suggestion_state) {
                    eprintln!("dev-notes: failed to initialize suggestions: {error}");
                }
                let spell_state = suggestion_app.state::<spell::SpellState>();
                if let Err(error) = spell::initialize(database.inner(), &spell_state) {
                    eprintln!("dev-notes: failed to initialize spellcheck: {error}");
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            profiles::list_profiles,
            profiles::create_profile,
            profiles::update_profile,
            profiles::delete_profile,
            notes::list_notes,
            notes::create_note,
            notes::update_note,
            notes::move_note,
            notes::delete_note,
            tasks::list_tasks,
            tasks::create_task,
            tasks::insert_task,
            tasks::update_task,
            tasks::delete_task,
            suggest::suggest_completion,
            suggest::dismiss_suggestion,
            suggest::rebuild_suggestion_index,
            suggest::get_suggestion_index_snapshot,
            suggest::get_suggestion_settings,
            suggest::save_suggestion_settings,
            spell::spell_check_words,
            spell::spell_suggestions,
            spell::add_to_dictionary,
            spell::get_spell_settings,
            spell::save_spell_settings,
            search::search_tasks,
            search::list_all_view_notes,
            search::list_all_view_tasks,
            search::get_all_view_filters,
            search::save_all_view_filters,
            search::get_profile_pending_high_counts,
            dev_perf_report,
            dev_perf_resize,
            dev_perf_click_handle,
            window::set_window_title,
            window::get_window_state,
            window::save_window_state,
            window::get_monitors,
            window::hide_panel,
            window::show_panel,
            window::panel_ready,
            window::toggle_panel,
            window::finish_hide_panel,
            window::set_layout_mode,
            window::set_window_level,
            window::set_width_preset,
            window::set_monitor,
            window::set_autostart_enabled,
            window::set_panel_y
        ])
        .run(tauri::generate_context!())?;
    Ok(())
}
