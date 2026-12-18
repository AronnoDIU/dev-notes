// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> Result<(), Box<dyn std::error::Error>> {
    if cfg!(debug_assertions) || std::env::var("VITE_DEV_PERF").as_deref() == Ok("1") {
        // Startup baseline for scripts/perf (S10): compared with the webview's
        // first-paint/interactive epoch timestamps.
        let epoch_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default();
        eprintln!("[DEV_PERF] process_start_epoch_ms={epoch_ms}");
    }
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
