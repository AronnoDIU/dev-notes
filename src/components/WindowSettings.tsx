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
import type { SpellSettings, SuggestionSettings } from "../store/types";
import { Icon } from "../design/Icon";

interface WindowSettingsProps {
  state: WindowState;
  monitors: MonitorInfo[];
  onClose: () => void;
  onSave: (operation: Promise<WindowState>) => void;
  suggestionSettings: SuggestionSettings;
  spellSettings: SpellSettings;
  onSaveSuggestionSettings: (settings: SuggestionSettings) => void;
  onSaveSpellSettings: (settings: SpellSettings) => void;
  onRebuildSuggestionIndex: () => void;
}

export function WindowSettings({
  state,
  monitors,
  onClose,
  onSave,
  suggestionSettings,
  spellSettings,
  onSaveSuggestionSettings,
  onSaveSpellSettings,
  onRebuildSuggestionIndex,
}: WindowSettingsProps) {
  return (
    <main className="settings-screen">
      <header className="overlay-header">
        <button
          className="icon-button settings-back"
          type="button"
          onClick={onClose}
          aria-label="Back to notes"
          title="Back to notes"
          // Move focus into the dialog so keyboard users start here.
          autoFocus
        >
          <Icon name="back" />
        </button>
        <h1>Settings</h1>
      </header>

      <section className="settings-group" aria-labelledby="settings-panel">
        <h2 id="settings-panel">Panel</h2>
        <div className="settings-list">
          <label className="settings-row">
            <span className="settings-row-text">Layout</span>
            <select
              value={state.layout_mode}
              onChange={(event) => onSave(setLayoutMode(event.currentTarget.value as LayoutMode))}
            >
              <option value="full_height">Full height</option>
              <option value="floating">Floating</option>
            </select>
          </label>
          <label className="settings-row">
            <span className="settings-row-text">
              Window level
              {state.window_level === "desktop_widget" && (
                <small>Rests behind your windows. Click the edge handle to bring it back.</small>
              )}
            </span>
            <select
              value={state.window_level}
              onChange={(event) => onSave(setWindowLevel(event.currentTarget.value as WindowLevel))}
            >
              <option value="always_on_top">Always on top</option>
              <option value="desktop_widget">Desktop widget</option>
            </select>
          </label>
          <label className="settings-row">
            <span className="settings-row-text">Dock to monitor</span>
            <select
              value={state.monitor ?? ""}
              onChange={(event) => onSave(setMonitor(event.currentTarget.value))}
            >
              {monitors.map((monitor) => (
                <option key={monitor.id} value={monitor.id}>
                  {monitor.label}
                  {monitor.primary ? " (primary)" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="settings-row">
            <span className="settings-row-text" id="settings-width">
              Width
            </span>
            <div className="segmented" role="group" aria-labelledby="settings-width">
              {(["S", "M", "L"] as const).map((preset) => (
                <button
                  className={`preset-button ${state.width === presetWidth(preset) ? "is-active" : ""}`}
                  key={preset}
                  type="button"
                  aria-pressed={state.width === presetWidth(preset)}
                  title={`${presetWidth(preset)} px`}
                  onClick={() => onSave(setWidthPreset(preset))}
                >
                  {{ S: "Narrow", M: "Medium", L: "Wide" }[preset]}
                </button>
              ))}
            </div>
          </div>
          <label className="settings-row autostart-option">
            <span className="settings-row-text">
              Start at login
              <small>Opens the panel the way you left it.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={state.autostart}
              onChange={(event) => onSave(setAutostartEnabled(event.currentTarget.checked))}
            />
          </label>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="settings-writing">
        <h2 id="settings-writing">Writing</h2>
        <div className="settings-list">
          <label className="settings-row assistance-option">
            <span className="settings-row-text">
              Suggestions
              <small>Ghost text from your notes and a developer word list. Tab accepts.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={suggestionSettings.enabled}
              onChange={(event) =>
                onSaveSuggestionSettings({
                  ...suggestionSettings,
                  enabled: event.currentTarget.checked,
                })
              }
            />
          </label>
          <label className="settings-row">
            <span className="settings-row-text">Suggest after</span>
            <select
              value={suggestionSettings.minimum_prefix_length}
              onChange={(event) =>
                onSaveSuggestionSettings({
                  ...suggestionSettings,
                  minimum_prefix_length: Number(event.currentTarget.value),
                })
              }
            >
              {[2, 3, 4].map((length) => (
                <option key={length} value={length}>
                  {length} characters
                </option>
              ))}
            </select>
          </label>
          <label className="settings-row assistance-option">
            <span className="settings-row-text">
              Spellcheck
              <small>Checked on this device. Code-like words are skipped.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={spellSettings.enabled}
              onChange={(event) =>
                onSaveSpellSettings({
                  ...spellSettings,
                  enabled: event.currentTarget.checked,
                })
              }
            />
          </label>
          <label className="settings-row">
            <span className="settings-row-text">Dictionary</span>
            <select
              value={spellSettings.language}
              onChange={(event) =>
                onSaveSpellSettings({ ...spellSettings, language: event.currentTarget.value })
              }
            >
              <option value="en_US">English (US)</option>
            </select>
          </label>
        </div>
        <button
          className="secondary-button settings-action"
          type="button"
          onClick={onRebuildSuggestionIndex}
          title="Rebuilds the local suggestion index from your active notes and tasks"
        >
          Rebuild suggestions
        </button>
      </section>
      <p className="settings-footnote">Panel size and position save automatically.</p>
    </main>
  );
}

function presetWidth(preset: "S" | "M" | "L") {
  return { S: 260, M: 340, L: 460 }[preset];
}
