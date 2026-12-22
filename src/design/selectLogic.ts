// Pure decisions behind the Select primitive, kept apart so they are unit-tested.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
}

export interface MenuPlacement {
  left: number;
  top: number;
  minWidth: number;
  maxWidth: number;
  /** Which edge of the menu touches the trigger, for the entrance animation. */
  origin: "top" | "bottom";
}

/** Gap between the trigger and the menu, and between the menu and the window edge. */
export const MENU_GAP = 4;

/**
 * Places the menu under the trigger, or above it when it does not fit below
 * and fits better above. It is at least as wide as the trigger, aligned to the
 * trigger's right edge, and kept inside the window horizontally.
 */
export function placeMenu(
  trigger: Rect,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): MenuPlacement {
  const maxWidth = Math.max(0, viewport.width - MENU_GAP * 2);
  const minWidth = Math.min(trigger.width, maxWidth);
  const width = Math.min(Math.max(menu.width, minWidth), maxWidth);
  const left = Math.min(
    Math.max(MENU_GAP, trigger.right - width),
    viewport.width - MENU_GAP - width,
  );
  const spaceBelow = viewport.height - trigger.bottom - MENU_GAP;
  const spaceAbove = trigger.top - MENU_GAP;
  const below = menu.height + MENU_GAP <= spaceBelow || spaceBelow >= spaceAbove;
  const top = below
    ? trigger.bottom + MENU_GAP
    : Math.max(MENU_GAP, trigger.top - MENU_GAP - menu.height);
  return {
    left: Math.max(MENU_GAP, left),
    top,
    minWidth,
    maxWidth,
    origin: below ? "top" : "bottom",
  };
}

/**
 * The option to focus after a key press in an open menu, or null when the key
 * does not move focus. A printable character jumps to the next option whose
 * label starts with it, wrapping around.
 */
export function nextOptionIndex(
  key: string,
  current: number,
  labels: readonly string[],
): number | null {
  const count = labels.length;
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
  }
  if (key.length !== 1 || key === " ") return null;
  const letter = key.toLocaleLowerCase();
  for (let step = 1; step <= count; step += 1) {
    const index = (current + step) % count;
    if (labels[index]?.toLocaleLowerCase().startsWith(letter)) return index;
  }
  return null;
}
