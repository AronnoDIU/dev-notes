import { shortcutRegistry } from "../shortcuts/registry";
import { Icon } from "../design/Icon";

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
      <header className="overlay-header">
        <h2>Keyboard shortcuts</h2>
        <button
          className="icon-button"
          type="button"
          aria-label="Close shortcuts"
          autoFocus
          onClick={onClose}
        >
          <Icon name="close" />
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
      <p className="shortcut-help-note">In a suggestion, Tab accepts it and Esc dismisses it.</p>
    </div>
  );
}
