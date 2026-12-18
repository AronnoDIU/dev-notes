// The handle window is one button. It used to load the full app bundle
// (React, ProseMirror, the workspace); this entry ships only the IPC call.
import { invoke } from "@tauri-apps/api/core";
import "../design/tokens.css";
import "./handle.css";

const button = document.querySelector<HTMLButtonElement>("button.handle");
button?.addEventListener("click", () => {
  void invoke("show_panel");
});
// The page stays loaded while the window is hidden; replay the fade-in each
// time the handle is shown again.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !button) return;
  button.classList.remove("is-entering");
  void button.offsetWidth;
  button.classList.add("is-entering");
});
