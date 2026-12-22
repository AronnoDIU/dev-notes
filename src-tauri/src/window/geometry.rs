use serde::{Deserialize, Serialize};

pub const DEFAULT_WIDTH: u32 = 340;
pub const MIN_WIDTH: u32 = 240;
pub const MAX_WIDTH: u32 = 600;
pub const DEFAULT_HEIGHT: u32 = 680;
pub const HANDLE_WIDTH: u32 = 24;
pub const HANDLE_HEIGHT: u32 = 64;
pub const FALLBACK_TOP_BAR_HEIGHT: u32 = 32;
pub const PRESET_SMALL: u32 = 260;
pub const PRESET_MEDIUM: u32 = 340;
pub const PRESET_LARGE: u32 = 460;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum LayoutMode {
    #[default]
    FullHeight,
    Floating,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum WindowLevel {
    #[default]
    AlwaysOnTop,
    DesktopWidget,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: u32,
    pub height: u32,
    pub y: i32,
    pub layout_mode: LayoutMode,
    pub window_level: WindowLevel,
    pub monitor: Option<String>,
    pub hidden: bool,
    pub handle_y: Option<i32>,
    pub autostart: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            width: DEFAULT_WIDTH,
            height: DEFAULT_HEIGHT,
            y: 0,
            layout_mode: LayoutMode::FullHeight,
            window_level: WindowLevel::AlwaysOnTop,
            monitor: None,
            hidden: false,
            handle_y: None,
            autostart: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MonitorArea {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DockPosition {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn fallback_monitor<'a>(
    monitors: &'a [MonitorArea],
    requested: Option<&str>,
) -> Option<&'a MonitorArea> {
    requested
        .and_then(|id| monitors.iter().find(|monitor| monitor.id == id))
        .or_else(|| monitors.iter().find(|monitor| monitor.primary))
        .or_else(|| monitors.first())
}

pub fn clamp_width(width: u32, work_area_width: u32) -> u32 {
    let max = work_area_width.clamp(1, MAX_WIDTH);
    let min = work_area_width.clamp(1, MIN_WIDTH);
    width.clamp(min, max)
}

pub fn clamp_height(height: u32, work_area_height: u32) -> u32 {
    height.clamp(1, work_area_height.max(1))
}

pub fn clamp_y(y: i32, area_y: i32, area_height: u32, height: u32) -> i32 {
    let max_y = i64::from(area_y) + i64::from(area_height.saturating_sub(height));
    i64::from(y)
        .clamp(i64::from(area_y), max_y)
        .clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

pub fn centered_handle_y(area_y: i32, area_height: u32) -> i32 {
    let handle_offset = i64::from(area_height.saturating_sub(HANDLE_HEIGHT)) / 2;
    (i64::from(area_y) + handle_offset).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

pub fn clamp_handle_y(y: i32, area_y: i32, area_height: u32) -> i32 {
    clamp_y(y, area_y, area_height, HANDLE_HEIGHT)
}

pub fn apply_width_preset(preset: &str, work_area_width: u32) -> Option<u32> {
    let width = match preset {
        "S" => PRESET_SMALL,
        "M" => PRESET_MEDIUM,
        "L" => PRESET_LARGE,
        _ => return None,
    };
    Some(clamp_width(width, work_area_width))
}

pub fn dock_position(
    area: &MonitorArea,
    layout: LayoutMode,
    width: u32,
    height: u32,
    y: i32,
) -> DockPosition {
    let width = clamp_width(width, area.width);
    let height = match layout {
        LayoutMode::FullHeight => area.height.max(1),
        LayoutMode::Floating => clamp_height(height, area.height),
    };
    let y = match layout {
        LayoutMode::FullHeight => area.y,
        LayoutMode::Floating => clamp_y(y, area.y, area.height, height),
    };
    DockPosition {
        x: area.x,
        y,
        width,
        height,
    }
}

pub fn clamp_state_to_monitor(state: &mut WindowState, area: &MonitorArea) {
    state.monitor = Some(area.id.clone());
    state.width = clamp_width(state.width, area.width);
    // height and y always hold the floating geometry, also in full-height
    // mode (dock_position derives that layout from the monitor), so switching
    // back to floating restores the size and position the user chose.
    state.height = clamp_height(state.height, area.height);
    state.y = clamp_y(state.y, area.y, area.height, state.height);
    state.handle_y = Some(state.handle_y.map_or_else(
        || centered_handle_y(area.y, area.height),
        |handle_y| clamp_handle_y(handle_y, area.y, area.height),
    ));
}

#[cfg(test)]
mod tests {
    use super::{
        DEFAULT_WIDTH, LayoutMode, MonitorArea, WindowState, apply_width_preset,
        clamp_state_to_monitor, dock_position, fallback_monitor,
    };

    fn monitor(id: &str, x: i32, y: i32, width: u32, height: u32, primary: bool) -> MonitorArea {
        MonitorArea {
            id: id.into(),
            x,
            y,
            width,
            height,
            primary,
        }
    }

    #[test]
    fn dock_position_uses_selected_monitor_and_nonzero_work_area_origin() {
        let secondary = monitor("secondary", -1280, 27, 1280, 973, false);
        let position = dock_position(&secondary, LayoutMode::FullHeight, 340, 800, 0);
        assert_eq!(position.x, -1280);
        assert_eq!(position.y, 27);
        assert_eq!(position.width, 340);
        assert_eq!(position.height, 973);
    }

    #[test]
    fn saved_size_larger_than_monitor_is_clamped_inside_its_work_area() {
        let small = monitor("small", 0, 40, 200, 300, true);
        let position = dock_position(&small, LayoutMode::Floating, 900, 600, -400);
        assert_eq!(position.width, 200);
        assert_eq!(position.height, 300);
        assert_eq!(position.y, 40);
    }

    #[test]
    fn missing_saved_monitor_falls_back_to_primary_then_first_monitor() {
        let monitors = [
            monitor("left", -1920, 0, 1920, 1080, false),
            monitor("primary", 0, 32, 1920, 1048, true),
        ];
        assert_eq!(
            fallback_monitor(&monitors, Some("removed")).map(|m| m.id.as_str()),
            Some("primary")
        );
        assert_eq!(
            fallback_monitor(&monitors[..1], Some("removed")).map(|m| m.id.as_str()),
            Some("left")
        );
        assert_eq!(fallback_monitor(&[], Some("removed")), None);
    }

    #[test]
    fn width_presets_are_applied_and_screen_clamped() {
        assert_eq!(apply_width_preset("S", 1920), Some(260));
        assert_eq!(apply_width_preset("M", 1920), Some(340));
        assert_eq!(apply_width_preset("L", 1920), Some(460));
        assert_eq!(apply_width_preset("L", 300), Some(300));
        assert_eq!(apply_width_preset("unknown", 1920), None);
    }

    #[test]
    fn state_clamps_floating_y_and_centers_a_missing_handle_position() {
        let area = monitor("primary", 0, 32, 1440, 868, true);
        let mut state = WindowState {
            width: 900,
            height: 900,
            y: i32::MAX,
            layout_mode: LayoutMode::Floating,
            ..WindowState::default()
        };
        clamp_state_to_monitor(&mut state, &area);
        assert_eq!(state.width, 600);
        assert_eq!(state.height, 868);
        assert_eq!(state.y, 32);
        assert_eq!(state.handle_y, Some(434));
        assert_eq!(DEFAULT_WIDTH, 340);
    }

    #[test]
    fn full_height_keeps_the_floating_size_for_switching_back() {
        let area = monitor("primary", 0, 32, 2560, 1408, true);
        let mut state = WindowState {
            width: 460,
            height: 1000,
            y: 120,
            layout_mode: LayoutMode::FullHeight,
            ..WindowState::default()
        };
        clamp_state_to_monitor(&mut state, &area);
        assert_eq!((state.height, state.y), (1000, 120));
        let full = dock_position(&area, state.layout_mode, state.width, state.height, state.y);
        assert_eq!((full.y, full.height), (32, 1408));

        state.layout_mode = LayoutMode::Floating;
        clamp_state_to_monitor(&mut state, &area);
        let floating = dock_position(&area, state.layout_mode, state.width, state.height, state.y);
        assert_eq!((floating.y, floating.height), (120, 1000));
    }
}
