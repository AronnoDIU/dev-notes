import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { nextOptionIndex, placeMenu, type MenuPlacement } from "./selectLogic";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  value: T;
  options: readonly SelectOption<T>[];
  /** May return the save's promise: the choice shows at once and stays until it settles. */
  onChange: (value: T) => void | Promise<unknown>;
  /** Id of the visible label; otherwise give ariaLabel. */
  labelledBy?: string;
  ariaLabel?: string;
  className?: string;
  /** Replaces the trigger's text, e.g. with an icon. */
  trigger?: ReactNode;
}

/**
 * In-page dropdown. The native <select> opens a separate GTK menu window under
 * WebKitGTK/XWayland: ~260 ms to open (2.8 s the first time) and no motion.
 * This one opens in the same frame as the click and shows the choice at once.
 * The menu is portalled to <body> so row containment never clips it.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  labelledBy,
  ariaLabel,
  className = "",
  trigger,
}: SelectProps<T>) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<T | null>(null);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const shown = pending ?? value;
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === shown),
  );

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setPlacement(null);
    if (refocus) triggerRef.current?.focus();
  }, []);

  // Position before paint so the menu never appears in the wrong place.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menu = menuRef.current;
    setPlacement(
      placeMenu(
        rect,
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [open]);

  useLayoutEffect(() => {
    if (!placement) return;
    optionAt(menuRef.current, selectedIndex)?.focus({ preventScroll: true });
    // Runs once per opening (when the menu is placed), not on later changes.
  }, [placement]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) {
        return;
      }
      close(false);
    };
    const dismissNow = () => close(false);
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("resize", dismissNow);
    window.addEventListener("blur", dismissNow);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("resize", dismissNow);
      window.removeEventListener("blur", dismissNow);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [open, close]);

  const choose = (next: T) => {
    close(true);
    if (next === shown) return;
    setPending(next);
    const result = onChange(next);
    if (result instanceof Promise) {
      void result.finally(() => setPending(null));
    } else {
      setPending(null);
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      // Escape closes only this menu, not the overlay (Settings) around it.
      event.stopPropagation();
      close(true);
      return;
    }
    const current = optionIndexOf(menuRef.current, document.activeElement);
    const next = nextOptionIndex(
      event.key,
      current < 0 ? selectedIndex : current,
      options.map((option) => option.label),
    );
    if (next === null) return;
    event.preventDefault();
    optionAt(menuRef.current, next)?.focus({ preventScroll: true });
  };

  const label = options[selectedIndex]?.label ?? "";
  const listboxId = `${id}-listbox`;
  return (
    <>
      <button
        ref={triggerRef}
        id={`${id}-trigger`}
        type="button"
        className={`${trigger ? "select-icon-trigger" : "select-trigger"} ${className}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
        aria-labelledby={ariaLabel ? undefined : `${labelledBy ?? ""} ${id}-trigger`.trim()}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={handleTriggerKeyDown}
      >
        {trigger ?? <span className="select-value">{label}</span>}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              className={`select-menu origin-${placement?.origin ?? "top"}`}
              role="listbox"
              aria-labelledby={labelledBy}
              aria-label={labelledBy ? undefined : ariaLabel}
              style={
                placement
                  ? {
                      left: placement.left,
                      top: placement.top,
                      minWidth: placement.minWidth,
                      maxWidth: placement.maxWidth,
                    }
                  : { left: 0, top: 0, visibility: "hidden" }
              }
              onKeyDown={handleMenuKeyDown}
            >
              {options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={option.value === shown}
                  className="select-option"
                  onClick={() => choose(option.value)}
                >
                  <span>{option.label}</span>
                  {option.value === shown ? <Icon name="check" className="select-check" /> : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function optionAt(menu: HTMLElement | null, index: number) {
  return menu?.querySelectorAll<HTMLElement>('[role="option"]')[index];
}

function optionIndexOf(menu: HTMLElement | null, element: Element | null) {
  if (!menu || !element) return -1;
  return [...menu.querySelectorAll('[role="option"]')].indexOf(element);
}
