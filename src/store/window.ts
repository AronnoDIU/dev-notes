import { invoke } from "@tauri-apps/api/core";

export type LayoutMode = "full_height" | "floating";
export type WindowLevel = "always_on_top" | "desktop_widget";

export interface WindowState {
  width: number;
  height: number;
  y: number;
  layout_mode: LayoutMode;
  window_level: WindowLevel;
  monitor: string | null;
  hidden: boolean;
  handle_y: number | null;
  autostart: boolean;
}

export interface MonitorInfo {
  id: string;
  label: string;
  primary: boolean;
}

export const getWindowState = () => invoke<WindowState>("get_window_state");
export const getMonitors = () => invoke<MonitorInfo[]>("get_monitors");
export const hidePanel = () => invoke<void>("hide_panel");
export const showPanel = () => invoke<void>("show_panel");
export const finishHidePanel = () => invoke<void>("finish_hide_panel");
export const setLayoutMode = (layoutMode: LayoutMode) =>
  invoke<WindowState>("set_layout_mode", { layoutMode });
export const setWindowLevel = (windowLevel: WindowLevel) =>
  invoke<WindowState>("set_window_level", { windowLevel });
export const setWidthPreset = (preset: "S" | "M" | "L") =>
  invoke<WindowState>("set_width_preset", { preset });
export const setMonitor = (monitorId: string) => invoke<WindowState>("set_monitor", { monitorId });
export const setAutostartEnabled = (enabled: boolean) =>
  invoke<WindowState>("set_autostart_enabled", { enabled });
