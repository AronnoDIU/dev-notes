mod db;
mod models;
mod notes;
mod ordering;
mod profiles;
pub mod sync;
mod tasks;
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            use tauri::Manager;

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let database = db::Database::open(&data_dir.join("dev-notes.sqlite3"))?;
            profiles::ensure_default_profile(&database)?;
            app.manage(database);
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
            window::set_window_title
        ])
        .run(tauri::generate_context!())?;
    Ok(())
}
