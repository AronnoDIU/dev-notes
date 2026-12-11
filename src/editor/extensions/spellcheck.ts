import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { shortcutAction } from "../../shortcuts/registry";
import { recordTypingSync } from "../devPerf";

export interface SpellRange {
  word: string;
  from: number;
  to: number;
}

interface SpellPluginState {
  decorations: DecorationSet;
  documentVersion: number;
}

interface SpellMeta {
  requestId?: number;
  from?: number;
  to?: number;
  ranges?: SpellRange[];
  ignoreWord?: string;
  refresh?: boolean;
  clearAll?: boolean;
}

export interface SpellcheckOptions {
  enabled: () => boolean;
  request: (words: string[]) => Promise<Record<string, boolean>>;
  isIgnored: (word: string) => boolean;
  onContextMenu: (word: string, range: SpellRange, x: number, y: number) => void;
}

const spellcheckKey = new PluginKey<SpellPluginState>("spellcheck");
const SPELLCHECK_DEBOUNCE_MS = 250;
const SPELL_TOKEN_PATTERN = /[\p{L}][\p{L}\p{N}'’_#@.:/\\-]*/gu;
const PROTECTED_SPAN_PATTERN =
  /(?:https?:\/\/|www\.)\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+|(?:^|\s)[^\s]*[\\/][^\s]*/giu;

export const Spellcheck = Extension.create<SpellcheckOptions>({
  name: "spellcheck",

  addOptions() {
    return {
      enabled: () => false,
      request: async () => ({}),
      isIgnored: () => false,
      onContextMenu: () => undefined,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let activeRequestId = 0;
    return [
      new Plugin<SpellPluginState>({
        key: spellcheckKey,
        state: {
          init: () => ({ decorations: DecorationSet.empty, documentVersion: 0 }),
          apply: (transaction, previous, oldState, nextState) => {
            let decorations = previous.decorations.map(transaction.mapping, nextState.doc);
            const meta = transaction.getMeta(spellcheckKey) as SpellMeta | undefined;
            if (meta?.ignoreWord) {
              const matches = decorations.find().filter((decoration) => {
                return (
                  (decoration.spec as { word?: string }).word?.toLowerCase() === meta.ignoreWord
                );
              });
              return {
                decorations: decorations.remove(matches),
                documentVersion: previous.documentVersion,
              };
            }
            if (meta?.clearAll) {
              return {
                decorations: DecorationSet.empty,
                documentVersion: previous.documentVersion + Number(meta.refresh),
              };
            }
            if (transaction.docChanged) {
              const affected = affectedParagraphRanges(transaction, oldState, nextState);
              const stale = affected.flatMap(({ from, to }) => decorations.find(from, to));
              decorations = decorations.remove(stale);
            }
            if (meta?.ranges && meta.requestId === activeRequestId && meta.from !== undefined) {
              const currentParagraphDecorations = decorations.find(meta.from, meta.to);
              decorations = decorations.remove(currentParagraphDecorations);
              const next = meta.ranges
                .filter((range) => range.to > range.from && range.from >= 0)
                .map((range) =>
                  Decoration.inline(
                    range.from,
                    range.to,
                    {
                      class: "spell-error",
                      "data-spell-word": range.word,
                      "aria-label": `Possible spelling error: ${range.word}`,
                    },
                    { word: range.word },
                  ),
                );
              decorations = decorations.add(nextState.doc, next);
            }
            return {
              decorations,
              documentVersion: previous.documentVersion + Number(transaction.docChanged),
            };
          },
        },
        props: {
          decorations: (state) => spellcheckKey.getState(state)?.decorations ?? null,
          handleKeyDown: (view, event) => {
            if (shortcutAction(event, "editor") !== "spellContextMenu") return false;
            const position = view.state.selection.from;
            const flagged = findFlaggedAt(view, position);
            if (!flagged) return false;
            event.preventDefault();
            const coords = view.coordsAtPos(position);
            options.onContextMenu(flagged.word, flagged, coords.left, coords.bottom);
            return true;
          },
          handleDOMEvents: {
            contextmenu: (view, event) => {
              const mouseEvent = event as MouseEvent;
              const position = view.posAtCoords({
                left: mouseEvent.clientX,
                top: mouseEvent.clientY,
              });
              const flagged = position ? findFlaggedAt(view, position.pos) : null;
              if (!flagged) return false;
              options.onContextMenu(flagged.word, flagged, mouseEvent.clientX, mouseEvent.clientY);
              mouseEvent.preventDefault();
              return true;
            },
          },
        },
        view: (initialView) => {
          let view = initialView;
          let timer: number | null = null;
          let composing = false;

          const schedule = (currentView: EditorView) => {
            const schedulingStartedAt = performance.now();
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
            activeRequestId += 1;
            const requestId = activeRequestId;
            if (composing || !options.enabled() || !currentView.hasFocus()) {
              recordTypingSync("spellcheck", performance.now() - schedulingStartedAt);
              return;
            }
            const queuedAt = performance.now();
            timer = window.setTimeout(() => {
              timer = null;
              if (composing || !currentView.hasFocus() || requestId !== activeRequestId) return;
              const startedAt = performance.now();
              const paragraph = spellTokensInCurrentParagraph(currentView);
              const syncMs = performance.now() - startedAt;
              const ranges = paragraph.ranges.filter((range) => !options.isIgnored(range.word));
              const uniqueWords = [...new Set(ranges.map((range) => range.word))];
              if (uniqueWords.length === 0 || composing || requestId !== activeRequestId) return;
              const requestStartedAt = performance.now();
              void options
                .request(uniqueWords)
                .then((results) => {
                  if (requestId !== activeRequestId) return;
                  const flagged = ranges.filter((range) => results[range.word] === false);
                  currentView.dispatch(
                    currentView.state.tr.setMeta(spellcheckKey, {
                      requestId,
                      from: paragraph.from,
                      to: paragraph.to,
                      ranges: flagged,
                    } satisfies SpellMeta),
                  );
                  if (import.meta.env.DEV) {
                    console.debug("[DEV_PERF] spell.paragraph", {
                      words: uniqueWords.length,
                      synchronousMs: Number(syncMs.toFixed(3)),
                      debounceMs: Number((performance.now() - queuedAt).toFixed(3)),
                      requestMs: Number((performance.now() - requestStartedAt).toFixed(3)),
                    });
                  }
                })
                .catch((error: unknown) => {
                  if (requestId === activeRequestId && import.meta.env.DEV) {
                    console.debug("[DEV_PERF] spell.error", String(error));
                  }
                });
            }, SPELLCHECK_DEBOUNCE_MS);
            recordTypingSync("spellcheck", performance.now() - schedulingStartedAt);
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
          const onFocus = () => schedule(view);
          const onBlur = () => {
            activeRequestId += 1;
            if (timer !== null) window.clearTimeout(timer);
            timer = null;
          };
          view.dom.addEventListener("compositionstart", onCompositionStart);
          view.dom.addEventListener("compositionend", onCompositionEnd);
          view.dom.addEventListener("focus", onFocus);
          view.dom.addEventListener("blur", onBlur);
          schedule(view);

          return {
            update(nextView, previousState) {
              view = nextView;
              if (
                spellcheckKey.getState(nextView.state)?.documentVersion !==
                spellcheckKey.getState(previousState)?.documentVersion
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

export function mapSpellDecorations(decorations: DecorationSet, transaction: Transaction) {
  return decorations.map(transaction.mapping, transaction.doc);
}

export function spellTokensInCurrentParagraph(view: EditorView): {
  from: number;
  to: number;
  ranges: SpellRange[];
} {
  const { $from } = view.state.selection;
  const paragraph = $from.parent;
  const from = $from.start();
  const to = $from.end();
  const ranges: SpellRange[] = [];
  const fullText = paragraph.textBetween(0, paragraph.content.size, "\n", "\n");
  const protectedSpans = [...fullText.matchAll(PROTECTED_SPAN_PATTERN)].map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
  let protectedSpanIndex = 0;
  if (
    paragraph.type.spec.code ||
    paragraph.type.name === "codeBlock" ||
    paragraph.textContent.length === 0
  ) {
    return { from, to, ranges };
  }
  paragraph.descendants((node, offset) => {
    if (!node.isText || node.marks.some((mark) => mark.type.name === "code")) return;
    const text = node.text ?? "";
    for (const match of text.matchAll(SPELL_TOKEN_PATTERN)) {
      const word = match[0].replace(/[.,;:!?]+$/u, "");
      const localStart = match.index ?? 0;
      const paragraphOffset = offset + localStart;
      while (protectedSpans[protectedSpanIndex]?.end <= paragraphOffset) {
        protectedSpanIndex += 1;
      }
      const protectedSpan = protectedSpans[protectedSpanIndex];
      if (
        protectedSpan &&
        paragraphOffset >= protectedSpan.start &&
        paragraphOffset < protectedSpan.end
      ) {
        continue;
      }
      const before = fullText[paragraphOffset - 1] ?? "";
      if (shouldIgnoreSpellToken(word, before)) continue;
      ranges.push({
        word,
        from: from + paragraphOffset,
        to: from + paragraphOffset + word.length,
      });
    }
  });
  return { from, to, ranges };
}

export function shouldIgnoreSpellToken(
  word: string,
  precedingCharacter = "",
  paragraphText = word,
  paragraphOffset = 0,
): boolean {
  if (word.length <= 1 || /\d/u.test(word) || /[_-]/u.test(word) || /[/\\]/u.test(word))
    return true;
  if (
    precedingCharacter === "#" ||
    precedingCharacter === "@" ||
    word.startsWith("#") ||
    word.startsWith("@")
  ) {
    return true;
  }
  if (/[.@]/u.test(word) || /:\/\//u.test(word) || /^www\./iu.test(word)) return true;
  const upper = [...word].filter((character) => /\p{Lu}/u.test(character)).length;
  const lower = [...word].filter((character) => /\p{Ll}/u.test(character)).length;
  if (upper > 0 && lower === 0) return true;
  if (
    upper > 0 &&
    lower > 0 &&
    [...word].some((character, index) => index > 0 && /\p{Lu}/u.test(character))
  ) {
    return true;
  }
  for (const match of paragraphText.matchAll(PROTECTED_SPAN_PATTERN)) {
    const start = match.index ?? 0;
    if (paragraphOffset >= start && paragraphOffset < start + match[0].length) return true;
  }
  return false;
}

export function clearIgnoredSpellWord(view: EditorView, word: string) {
  view.dispatch(view.state.tr.setMeta(spellcheckKey, { ignoreWord: word } satisfies SpellMeta));
}

export function refreshSpellcheck(view: EditorView) {
  view.dispatch(
    view.state.tr.setMeta(spellcheckKey, { clearAll: true, refresh: true } satisfies SpellMeta),
  );
}

function affectedParagraphRanges(
  transaction: Transaction,
  oldState: import("@tiptap/pm/state").EditorState,
  nextState: import("@tiptap/pm/state").EditorState,
): Array<{ from: number; to: number }> {
  const positions = [
    transaction.mapping.map(oldState.selection.from, -1),
    nextState.selection.from,
  ];
  return positions.flatMap((position) => {
    const $position = nextState.doc.resolve(
      Math.max(0, Math.min(position, nextState.doc.content.size)),
    );
    const from = $position.start();
    const to = $position.end();
    return to > from ? [{ from, to }] : [];
  });
}

function findFlaggedAt(view: EditorView, position: number): SpellRange | null {
  const decorations = spellcheckKey.getState(view.state)?.decorations;
  if (!decorations) return null;
  const candidates = decorations.find(Math.max(0, position - 1), position + 1);
  const match = candidates.find((decoration) => {
    const word = (decoration.spec as { word?: string }).word;
    return Boolean(word) && decoration.from <= position && decoration.to >= position;
  });
  if (!match) return null;
  const word = (match.spec as { word?: string }).word;
  return word ? { word, from: match.from, to: match.to } : null;
}
