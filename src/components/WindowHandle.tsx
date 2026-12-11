import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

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
