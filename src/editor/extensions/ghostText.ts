import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { shortcutAction } from "../../shortcuts/registry";
import { recordTypingSync } from "../devPerf";

export interface GhostContext {
  prefix: string;
  previousWord: string | null;
  insertionPrefix: string;
}

interface GhostPluginState {
  decorations: DecorationSet;
  suggestion: string | null;
  context: GhostContext | null;
  position: number;
  requestId: number;
  documentVersion: number;
}

interface GhostResult {
  request_id: number;
  suggestion: string | null;
}

export interface GhostTextOptions {
  enabled: () => boolean;
  minimumPrefixLength: () => number;
  request: (prefix: string, previousWord: string | null, requestId: number) => Promise<GhostResult>;
  dismiss: (word: string) => void;
}

const ghostTextKey = new PluginKey<GhostPluginState>("ghostText");
const DEBOUNCE_MS = 250;

function emptyState(documentVersion = 0): GhostPluginState {
  return {
    decorations: DecorationSet.empty,
    suggestion: null,
    context: null,
    position: -1,
    requestId: 0,
    documentVersion,
  };
}

export function getGhostKeyAction(
  key: string,
  suggestionVisible: boolean,
  isComposing: boolean,
): "accept" | "dismiss" | null {
  if (!suggestionVisible || isComposing) return null;
  if (key === "Tab") return "accept";
  if (key === "Escape") return "dismiss";
  return null;
}

export function completionContextFromText(
  beforeCursor: string,
  afterCursor: string,
  minimumPrefixLength: number,
): GhostContext | null {
  if (/^[\p{L}\p{N}_-]/u.test(afterCursor)) return null;
  const prefixMatch = beforeCursor.match(/[\p{L}\p{N}_-]+$/u);
  if (prefixMatch) {
    const prefix = prefixMatch[0];
    if (Array.from(prefix).length < minimumPrefixLength) return null;
    const preceding = beforeCursor.slice(0, -prefix.length).match(/[\p{L}\p{N}_-]+$/u);
    return {
      prefix,
      previousWord: preceding?.[0] ?? null,
      insertionPrefix: "",
    };
  }
  const previous = beforeCursor.match(/[\p{L}\p{N}_-]+(?=\s*$)/u)?.[0];
  if (
    !previous ||
    Array.from(previous).length < minimumPrefixLength ||
    !/\s$/u.test(beforeCursor)
  ) {
    return null;
  }
  return { prefix: "", previousWord: previous, insertionPrefix: " " };
}

export function refreshGhostText(view: import("@tiptap/pm/view").EditorView) {
  view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true, refresh: true }));
}

export const GhostText = Extension.create<GhostTextOptions>({
  name: "ghostText",

  addOptions() {
    return {
      enabled: () => false,
      minimumPrefixLength: () => 2,
      request: async () => ({ request_id: 0, suggestion: null }),
      dismiss: () => undefined,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let activeRequestId = 0;
    return [
      new Plugin<GhostPluginState>({
        key: ghostTextKey,
        state: {
          init: () => emptyState(),
          apply: (transaction, previous, _oldState, nextState) => {
            const meta = transaction.getMeta(ghostTextKey) as
              | (Omit<GhostPluginState, "decorations"> & { clear?: boolean; refresh?: boolean })
              | undefined;
            if (meta) {
              if (meta.clear) {
                return emptyState(previous.documentVersion + Number(meta.refresh));
              }
              if (meta.requestId !== activeRequestId) {
                return emptyState(previous.documentVersion);
              }
              const suffix = ghostSuffix(meta.context, meta.suggestion);
              if (!suffix || nextState.selection.from !== meta.position) {
                return emptyState(previous.documentVersion);
              }
              const decoration = Decoration.widget(
                meta.position,
                () => {
                  const ghost = document.createElement("span");
                  ghost.className = "ghost-text";
                  ghost.setAttribute("aria-hidden", "true");
                  ghost.textContent = suffix;
                  return ghost;
                },
                { side: 1, key: `ghost-${meta.requestId}` },
              );
              return {
                decorations: DecorationSet.create(nextState.doc, [decoration]),
                suggestion: meta.suggestion,
                context: meta.context,
                position: meta.position,
                requestId: meta.requestId,
                documentVersion: previous.documentVersion,
              };
            }
            if (transaction.docChanged || transaction.selectionSet) {
              return emptyState(previous.documentVersion + Number(transaction.docChanged));
            }
            return {
              ...previous,
              decorations: previous.decorations.map(transaction.mapping, nextState.doc),
            };
          },
        },
        props: {
          decorations: (state) => ghostTextKey.getState(state)?.decorations ?? null,
          handleKeyDown: (view, event) => {
            const pluginState = ghostTextKey.getState(view.state);
            const action = getGhostKeyAction(
              event.key,
              pluginState?.suggestion !== null && pluginState?.suggestion !== undefined,
              event.isComposing,
            );
            if (!pluginState || !action) return false;
            const registryAction = shortcutAction(event, "suggestion");
            if (action === "accept" && registryAction === "acceptSuggestion") {
              const text = ghostSuffix(pluginState.context, pluginState.suggestion);
              if (!text) return false;
              event.preventDefault();
              view.dispatch(view.state.tr.insertText(text));
              return true;
            }
            if (action === "dismiss" && registryAction === "dismissSuggestion") {
              event.preventDefault();
              if (pluginState.suggestion) options.dismiss(pluginState.suggestion);
              view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true }));
              return true;
            }
            return false;
          },
          handleDOMEvents: {
            blur: (view) => {
              activeRequestId += 1;
              view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true }));
              return false;
            },
            compositionstart: (view) => {
              activeRequestId += 1;
              view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true }));
              return false;
            },
          },
        },
        view: (initialView) => {
          let view = initialView;
          let timer: number | null = null;
          let composing = false;
          const schedule = (currentView: typeof view) => {
            const schedulingStartedAt = performance.now();
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
            activeRequestId += 1;
            const requestId = activeRequestId;
            const queuedAt = performance.now();
            if (composing || !currentView.hasFocus()) {
              recordTypingSync("autocomplete", performance.now() - schedulingStartedAt);
              return;
            }
            timer = window.setTimeout(() => {
              timer = null;
              const contextStartedAt = performance.now();
              const context =
                options.enabled() && !composing && currentView.hasFocus()
                  ? getGhostContext(currentView, options.minimumPrefixLength())
                  : null;
              const syncMs = performance.now() - contextStartedAt;
              const debounceMs = performance.now() - queuedAt;
              if (!context || composing || !currentView.hasFocus()) return;
              const requestStartedAt = performance.now();
              void options
                .request(context.prefix, context.previousWord, requestId)
                .then((response) => {
                  if (requestId !== activeRequestId || response.request_id !== requestId) return;
                  const suggestion = response.suggestion;
                  if (!suggestion || suggestion === context.prefix) return;
                  const position = currentView.state.selection.from;
                  currentView.dispatch(
                    currentView.state.tr.setMeta(ghostTextKey, {
                      suggestion,
                      context,
                      position,
                      requestId,
                    }),
                  );
                  if (import.meta.env.DEV) {
                    console.debug("[DEV_PERF] autocomplete.request", {
                      syncMs: Number(syncMs.toFixed(3)),
                      debounceMs: Number(debounceMs.toFixed(3)),
                      requestMs: Number((performance.now() - requestStartedAt).toFixed(3)),
                      visible: Boolean(ghostTextKey.getState(currentView.state)?.suggestion),
                    });
                  }
                })
                .catch((error: unknown) => {
                  if (requestId === activeRequestId && import.meta.env.DEV) {
                    console.debug("[DEV_PERF] autocomplete.error", String(error));
                  }
                });
            }, DEBOUNCE_MS);
            recordTypingSync("autocomplete", performance.now() - schedulingStartedAt);
          };
          const onCompositionStart = () => {
            composing = true;
            activeRequestId += 1;
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
          };
          const onCompositionEnd = () => {
            composing = false;
            schedule(view);
          };
          const onBlur = () => {
            activeRequestId += 1;
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
          };
          const onFocus = () => schedule(view);
          view.dom.addEventListener("compositionstart", onCompositionStart);
          view.dom.addEventListener("compositionend", onCompositionEnd);
          view.dom.addEventListener("focus", onFocus);
          view.dom.addEventListener("blur", onBlur);
          return {
            update(nextView, previousState) {
              view = nextView;
              const nextPluginState = ghostTextKey.getState(nextView.state);
              const previousPluginState = ghostTextKey.getState(previousState);
              if (
                nextPluginState?.documentVersion !== previousPluginState?.documentVersion ||
                !nextView.state.selection.eq(previousState.selection)
              ) {
                schedule(nextView);
              }
            },
            destroy() {
              activeRequestId += 1;
              if (timer !== null) window.clearTimeout(timer);
              view.dom.removeEventListener("compositionstart", onCompositionStart);
              view.dom.removeEventListener("compositionend", onCompositionEnd);
              view.dom.removeEventListener("focus", onFocus);
              view.dom.removeEventListener("blur", onBlur);
            },
          };
        },
      }),
    ];
  },
});

function getGhostContext(view: import("@tiptap/pm/view").EditorView, minimumPrefixLength: number) {
  const { selection } = view.state;
  if (!selection.empty || !view.hasFocus()) return null;
  const { $from } = selection;
  if (
    $from.parent.type.spec.code ||
    $from.parent.type.name === "codeBlock" ||
    $from.marks().some((mark) => mark.type.name === "code")
  ) {
    return null;
  }
  const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
  const after = $from.parent.textBetween(
    $from.parentOffset,
    Math.min($from.parent.content.size, $from.parentOffset + 1),
    "\n",
    "\n",
  );
  return completionContextFromText(before, after, minimumPrefixLength);
}

function ghostSuffix(context: GhostContext | null, suggestion: string | null): string | null {
  if (!context || !suggestion) return null;
  if (context.prefix.length === 0) return `${context.insertionPrefix}${suggestion}`;
  const suffix = suggestion.slice(context.prefix.length);
  return suffix.length > 0 ? suffix : null;
}
