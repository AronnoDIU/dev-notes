import { shortcutRegistry } from "../shortcuts/registry";

interface ShortcutHelpProps {
  onClose: () => void;
}

export function ShortcutHelp({ onClose }: ShortcutHelpProps) {
  const shortcuts = shortcutRegistry.filter((shortcut) => shortcut.context !== "suggestion");
  return (
    <div
      className="phase2-overlay shortcut-help-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <header className="phase2-overlay-header">
        <div>
          <p className="eyebrow">KEYBOARD FIRST</p>
          <h2>Shortcuts</h2>
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="Close shortcuts"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <ul className="shortcut-list">
        {shortcuts.map((shortcut) => (
          <li key={`${shortcut.action}-${shortcut.combo}`}>
            <span>{shortcut.description}</span>
            <kbd>{shortcut.combo}</kbd>
          </li>
        ))}
      </ul>
      <p className="shortcut-help-note">Ghost text: Tab accepts; Esc dismisses it.</p>
    </div>
  );
}
