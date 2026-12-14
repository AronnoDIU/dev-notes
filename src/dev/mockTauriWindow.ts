export class LogicalPosition {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

const currentWindow = {
  label: "main",
  listen: async () => () => undefined,
  outerPosition: async () => ({ x: 0, y: 32 }),
  scaleFactor: async () => 1,
  setPosition: async () => undefined,
  startResizeDragging: async () => undefined,
};

export function getCurrentWindow() {
  return currentWindow;
}
