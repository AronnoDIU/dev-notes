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
import { Select } from "../design/Select";

interface WindowSettingsProps {
  state: WindowState;
  monitors: MonitorInfo[];
  onClose: () => void;
  onSave: (operation: Promise<WindowState>) => Promise<unknown>;
  suggestionSettings: SuggestionSettings;
  spellSettings: SpellSettings;
  onSaveSuggestionSettings: (settings: SuggestionSettings) => Promise<unknown>;
  onSaveSpellSettings: (settings: SpellSettings) => Promise<unknown>;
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
          <div className="settings-row">
            <span className="settings-row-text" id="settings-layout">
              Layout
            </span>
            <Select<LayoutMode>
              labelledBy="settings-layout"
              value={state.layout_mode}
              options={[
                { value: "full_height", label: "Full height" },
                { value: "floating", label: "Floating" },
              ]}
              onChange={(layoutMode) => onSave(setLayoutMode(layoutMode))}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row-text" id="settings-level">
              Window level
              {state.window_level === "desktop_widget" && (
                <small>Rests behind your windows. Click the edge handle to bring it back.</small>
              )}
            </span>
            <Select<WindowLevel>
              labelledBy="settings-level"
              value={state.window_level}
              options={[
                { value: "always_on_top", label: "Always on top" },
                { value: "desktop_widget", label: "Desktop widget" },
              ]}
              onChange={(windowLevel) => onSave(setWindowLevel(windowLevel))}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row-text" id="settings-monitor">
              Dock to monitor
            </span>
            <Select
              labelledBy="settings-monitor"
              value={state.monitor ?? ""}
              options={monitors.map((monitor) => ({
                value: monitor.id,
                label: monitor.primary ? `${monitor.label} (primary)` : monitor.label,
              }))}
              onChange={(monitorId) => onSave(setMonitor(monitorId))}
            />
          </div>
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
          <div className="settings-row">
            <span className="settings-row-text" id="settings-suggest-after">
              Suggest after
            </span>
            <Select
              labelledBy="settings-suggest-after"
              value={String(suggestionSettings.minimum_prefix_length)}
              options={[2, 3, 4].map((length) => ({
                value: String(length),
                label: `${length} characters`,
              }))}
              onChange={(length) =>
                onSaveSuggestionSettings({
                  ...suggestionSettings,
                  minimum_prefix_length: Number(length),
                })
              }
            />
          </div>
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
          <div className="settings-row">
            <span className="settings-row-text" id="settings-dictionary">
              Dictionary
            </span>
            <Select
              labelledBy="settings-dictionary"
              value={spellSettings.language}
              options={[{ value: "en_US", label: "English (US)" }]}
              onChange={(language) => onSaveSpellSettings({ ...spellSettings, language })}
            />
          </div>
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
