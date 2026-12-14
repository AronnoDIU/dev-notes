import { useEffect } from "react";
import { invoke } from "../store/tauri";

export function WindowHandle() {
  useEffect(() => {
    document.body.classList.add("handle-window");
    return () => document.body.classList.remove("handle-window");
  }, []);

  return (
    <main className="window-handle-shell">
      <button
        type="button"
        className="window-handle-button"
        aria-label="Show notes panel"
        title="Show notes panel"
        onClick={() => void invoke("show_panel")}
      >
        <span aria-hidden="true">›</span>
      </button>
    </main>
  );
}
