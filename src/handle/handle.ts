// The handle window is one button. It used to load the full app bundle
// (React, ProseMirror, the workspace); this entry ships only the IPC call.
import { invoke } from "@tauri-apps/api/core";
import "./handle.css";

document.querySelector("button")?.addEventListener("click", () => {
  void invoke("show_panel");
});
