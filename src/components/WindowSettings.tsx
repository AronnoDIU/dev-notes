import {
  setAutostartEnabled,
  setLayoutMode,
  setMonitor,
  setWidthPreset,
  setWindowLevel,
  type LayoutMode,
  type MonitorInfo,
  type WindowLevel,
  type WindowState,
} from "../store/window";

interface WindowSettingsProps {
  state: WindowState;
  monitors: MonitorInfo[];
  onClose: () => void;
  onSave: (operation: Promise<WindowState>) => void;
}

export function WindowSettings({ state, monitors, onClose, onSave }: WindowSettingsProps) {
  return (
    <main className="settings-screen">
      <header className="settings-header">
        <button
          className="icon-button settings-back"
          type="button"
          onClick={onClose}
          aria-label="Back to notes"
        >
          ‹
        </button>
        <div>
          <p className="eyebrow">PANEL</p>
          <h1>Settings</h1>
        </div>
      </header>
      <section className="settings-group" aria-label="Panel layout">
        <label className="settings-field">
          <span>Layout</span>
          <select
            value={state.layout_mode}
            onChange={(event) => onSave(setLayoutMode(event.currentTarget.value as LayoutMode))}
          >
            <option value="full_height">Full height</option>
            <option value="floating">Floating</option>
          </select>
        </label>
        <label className="settings-field">
          <span>Window level</span>
          <select
            value={state.window_level}
            onChange={(event) => onSave(setWindowLevel(event.currentTarget.value as WindowLevel))}
          >
            <option value="always_on_top">Always on top</option>
            <option value="desktop_widget">Desktop widget</option>
          </select>
        </label>
        <label className="settings-field">
          <span>Dock to monitor</span>
          <select
            value={state.monitor ?? ""}
            onChange={(event) => onSave(setMonitor(event.currentTarget.value))}
          >
            {monitors.map((monitor) => (
              <option key={monitor.id} value={monitor.id}>
                {monitor.label}
                {monitor.primary ? " · Primary" : ""}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="settings-group">
        <div className="settings-field">
          <span>Panel width</span>
          <div className="preset-group" role="group" aria-label="Panel width presets">
            {(["S", "M", "L"] as const).map((preset) => (
              <button
                className={`preset-button ${state.width === presetWidth(preset) ? "is-active" : ""}`}
                key={preset}
                type="button"
                aria-pressed={state.width === presetWidth(preset)}
                onClick={() => onSave(setWidthPreset(preset))}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
        <label className="autostart-option">
          <span>
            <strong>Start at login</strong>
            <small>Restore the last panel state when you sign in.</small>
          </span>
          <input
            type="checkbox"
            checked={state.autostart}
            onChange={(event) => onSave(setAutostartEnabled(event.currentTarget.checked))}
          />
        </label>
      </section>
      <p className="settings-footnote">Panel size and position are saved automatically.</p>
    </main>
  );
}

function presetWidth(preset: "S" | "M" | "L") {
  return { S: 260, M: 340, L: 460 }[preset];
}
