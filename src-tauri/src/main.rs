// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "linux")]
    if std::env::var("XDG_SESSION_TYPE").as_deref() == Ok("wayland") {
        // GTK reads this before Tauri creates worker threads or initializes GTK.
        unsafe { std::env::set_var("GDK_BACKEND", "x11") };
    }
    #[cfg(target_os = "linux")]
    eprintln!(
        "dev-notes: GTK backend = {}",
        std::env::var("GDK_BACKEND").unwrap_or_else(|_| "default".into())
    );
    dev_notes_lib::run()
}
