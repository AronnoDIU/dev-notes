import React from "react";
import ReactDOM from "react-dom/client";
import "./design/tokens.css";
import "./design/base.css";
import App from "./App";
import { initializeDevPerf, isDevPerfEnabled } from "./editor/devPerf";

// Compile-time constant: false in production builds without VITE_DEV_PERF=1, so
// every dev-only import below is dropped from the bundle.
const PERF_BUILD = import.meta.env.DEV || import.meta.env.VITE_DEV_PERF === "1";

async function boot() {
  let harnessMode = false;
  if (PERF_BUILD) {
    initializeDevPerf();
    const params = new URLSearchParams(window.location.search);
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    harnessMode =
      isDevPerfEnabled() &&
      getCurrentWindow().label === "main" &&
      (import.meta.env.VITE_DEV_PERF_RUN === "harness" || params.has("harness"));
    if (harnessMode) {
      const { seedFixture } = await import("./dev/perf/harness");
      await seedFixture();
    }
  }

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

  if (PERF_BUILD && isDevPerfEnabled()) {
    void import("./dev/perf/startup").then(({ reportStartup }) => reportStartup());
    if (harnessMode) void import("./dev/perf/autorun").then(({ autorun }) => autorun());
  }
}

void boot();
