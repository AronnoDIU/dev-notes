import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react()],
  build: {
    rollupOptions: {
      // The handle window gets its own tiny entry instead of the app bundle.
      input: { main: "index.html", handle: "handle.html" },
    },
  },
  resolve:
    command === "serve" && process.env.VITE_MOCK_TAURI === "1"
      ? {
          alias: [
            {
              find: "@tauri-apps/api/core",
              replacement: `${process.cwd()}/src/dev/mockTauriCore.ts`,
            },
            {
              find: "@tauri-apps/api/window",
              replacement: `${process.cwd()}/src/dev/mockTauriWindow.ts`,
            },
          ],
        }
      : undefined,

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
