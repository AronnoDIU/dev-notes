import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { shortcutAction } from "../../shortcuts/registry";
import { recordDecorationBuild, recordTypingSync } from "../devPerf";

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
  request: (prefix: string, previousWord: string | null, requestId: number) => GhostResult;
  dismiss: (word: string) => void;
}

interface GhostMeta {
  clear?: boolean;
  refresh?: boolean;
}

const ghostTextKey = new PluginKey<GhostPluginState>("ghostText");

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
  view.dispatch(view.state.tr.setMeta(ghostTextKey, { refresh: true } satisfies GhostMeta));
}

export const GhostText = Extension.create<GhostTextOptions>({
  name: "ghostText",

  addOptions() {
    return {
      enabled: () => false,
      minimumPrefixLength: () => 2,
      request: () => ({ request_id: 0, suggestion: null }),
      dismiss: () => undefined,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let activeRequestId = 0;
    let composing = false;
    let editorFocused = false;
    return [
      new Plugin<GhostPluginState>({
        key: ghostTextKey,
        state: {
          init: () => emptyState(),
          apply: (transaction, previous, _oldState, nextState) => {
            const meta = transaction.getMeta(ghostTextKey) as GhostMeta | undefined;
            const documentVersion = previous.documentVersion + Number(transaction.docChanged);
            if (meta?.clear && !meta.refresh) return emptyState(documentVersion);
            if (!transaction.docChanged && !transaction.selectionSet && !meta?.refresh) {
              return {
                ...previous,
                decorations: previous.decorations.map(transaction.mapping, nextState.doc),
              };
            }

            const startedAt = performance.now();
            const requestId = ++activeRequestId;
            let next = emptyState(documentVersion);
            const enabled = options.enabled();
            const context =
              editorFocused && !composing && enabled
                ? getGhostContext(nextState, options.minimumPrefixLength(), editorFocused)
                : null;
            let suggestion: string | null = null;
            let suffix: string | null = null;
            if (context) {
              suggestion = options.request(
                context.prefix,
                context.previousWord,
                requestId,
              ).suggestion;
              suffix = ghostSuffix(context, suggestion);
            }
            if (context) {
              if (suffix && suggestion !== context.prefix) {
                const position = nextState.selection.from;
                const decoration = Decoration.widget(
                  position,
                  () => {
                    const ghost = document.createElement("span");
                    ghost.className = "ghost-text";
                    ghost.setAttribute("aria-hidden", "true");
                    ghost.textContent = suffix;
                    return ghost;
                  },
                  { side: 1, key: `ghost-${requestId}` },
                );
                recordDecorationBuild("ghost-text", 1);
                next = {
                  decorations: DecorationSet.create(nextState.doc, [decoration]),
                  suggestion,
                  context,
                  position,
                  requestId,
                  documentVersion,
                };
              }
            }
            recordTypingSync("autocomplete", performance.now() - startedAt);
            return next;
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
        },
        view: (initialView) => {
          let view = initialView;
          editorFocused = view.hasFocus();
          const onCompositionStart = () => {
            composing = true;
            activeRequestId += 1;
            view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true } satisfies GhostMeta));
          };
          const onCompositionEnd = () => {
            composing = false;
            view.dispatch(
              view.state.tr.setMeta(ghostTextKey, { refresh: true } satisfies GhostMeta),
            );
          };
          const onBlur = () => {
            editorFocused = false;
            activeRequestId += 1;
            view.dispatch(view.state.tr.setMeta(ghostTextKey, { clear: true } satisfies GhostMeta));
          };
          const onFocus = () => {
            editorFocused = true;
            view.dispatch(
              view.state.tr.setMeta(ghostTextKey, { refresh: true } satisfies GhostMeta),
            );
          };
          view.dom.addEventListener("compositionstart", onCompositionStart);
          view.dom.addEventListener("compositionend", onCompositionEnd);
          view.dom.addEventListener("focus", onFocus);
          view.dom.addEventListener("blur", onBlur);
          return {
            update(nextView) {
              view = nextView;
            },
            destroy() {
              activeRequestId += 1;
              composing = false;
              editorFocused = false;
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

function getGhostContext(state: EditorState, minimumPrefixLength: number, hasFocus: boolean) {
  const { selection } = state;
  if (!selection.empty || !hasFocus) return null;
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
