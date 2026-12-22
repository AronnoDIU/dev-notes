use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use super::geometry::{
    HANDLE_HEIGHT, HANDLE_WIDTH, MonitorArea, WindowState, centered_handle_y, clamp_handle_y,
};

/// Delay before the handle is first shown at startup (see `build`).
const HANDLE_FIRST_SHOW_DELAY_MS: u64 = 600;

pub fn build(
    app: &AppHandle,
    state: &WindowState,
    area: &MonitorArea,
) -> tauri::Result<WebviewWindow> {
    let y = state
        .handle_y
        .unwrap_or_else(|| centered_handle_y(area.y, area.height));
    let handle = WebviewWindowBuilder::new(app, "handle", WebviewUrl::App("handle.html".into()))
        .title("dev-notes handle")
        .inner_size(f64::from(HANDLE_WIDTH), f64::from(HANDLE_HEIGHT))
        .position(f64::from(area.x), f64::from(y))
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    handle.set_min_size(Some(LogicalSize::new(
        f64::from(HANDLE_WIDTH),
        f64::from(HANDLE_HEIGHT),
    )))?;
    handle.set_max_size(Some(LogicalSize::new(
        f64::from(HANDLE_WIDTH),
        f64::from(HANDLE_HEIGHT),
    )))?;
    if state.hidden {
        // Shown once its page has settled: GTK gives a window that is mapped
        // or loading at creation its default size (200x200), and a size set
        // during that time is replaced. Showing later, as Hide does, keeps 24x64.
        let handle = handle.clone();
        let (state, area) = (state.clone(), area.clone());
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(HANDLE_FIRST_SHOW_DELAY_MS));
            let result = handle
                .show()
                .and_then(|()| apply_geometry(&handle, &state, &area));
            if let Err(error) = result {
                eprintln!("dev-notes: failed to show the handle: {error}");
            }
        });
    }
    Ok(handle)
}

pub fn apply_geometry(
    handle: &WebviewWindow,
    state: &WindowState,
    area: &MonitorArea,
) -> tauri::Result<()> {
    let y = clamp_handle_y(
        state
            .handle_y
            .unwrap_or_else(|| centered_handle_y(area.y, area.height)),
        area.y,
        area.height,
    );
    handle.set_position(LogicalPosition::new(f64::from(area.x), f64::from(y)))?;
    handle.set_size(LogicalSize::new(
        f64::from(HANDLE_WIDTH),
        f64::from(HANDLE_HEIGHT),
    ))?;
    Ok(())
}

pub fn show_for_panel_hidden(app: &AppHandle, hidden: bool) -> tauri::Result<()> {
    let handle = app
        .get_webview_window("handle")
        .ok_or(tauri::Error::WindowNotFound)?;
    if hidden {
        handle.show()?;
    } else {
        handle.hide()?;
    }
    Ok(())
}
