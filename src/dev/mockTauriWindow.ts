// Dev-only stand-in for @tauri-apps/api/window (see vite.config.ts).
type Listener = (event: { event: string; payload: unknown }) => void;

const listeners = new Map<string, Set<Listener>>();

export function emitMockWindowEvent(event: string, payload: unknown = null) {
  // Tauri delivers events asynchronously; keep that ordering.
  window.setTimeout(() =>
    listeners.get(event)?.forEach((listener) => listener({ event, payload })),
  );
}

export class LogicalPosition {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

export class LogicalSize {
  constructor(
    public width: number,
    public height: number,
  ) {}
}

const currentWindow = {
  label: "main",
  listen: async (event: string, listener: Listener) => {
    const set = listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(event, set);
    return () => set.delete(listener);
  },
  outerPosition: async () => ({ x: 0, y: 32 }),
  scaleFactor: async () => window.devicePixelRatio,
  setPosition: async () => undefined,
  setSize: async () => undefined,
  show: async () => undefined,
  startResizeDragging: async () => undefined,
};

export function getCurrentWindow() {
  return currentWindow;
}
