mod db;
mod models;
mod notes;
mod ordering;
mod profiles;
pub mod sync;
mod tasks;
#[path = "window/mod.rs"]
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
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
        }))
        .on_window_event(window::on_window_event)
        .setup(|app| {
            use tauri::Manager;

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let database = db::Database::open(&data_dir.join("dev-notes.sqlite3"))?;
            profiles::ensure_default_profile(&database)?;
            app.manage(database);
            let database = app.state::<db::Database>();
            let app_handle = app.handle().clone();
            window::initialize(&app_handle, &database).map_err(std::io::Error::other)?;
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
            tasks::update_task,
            tasks::delete_task,
            window::set_window_title,
            window::get_window_state,
            window::save_window_state,
            window::get_monitors,
            window::hide_panel,
            window::show_panel,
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
