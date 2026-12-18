import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GhostText, refreshGhostText } from "./extensions/ghostText";
import {
  clearIgnoredSpellWord,
  refreshSpellcheck,
  Spellcheck,
  type SpellRange,
} from "./extensions/spellcheck";
import { spellcheckCache } from "./extensions/spellcheckCache";
import { shortcutAction } from "../shortcuts/registry";
import { recordProseMirrorTransaction, recordTypingSync } from "./devPerf";
import { PerfProfiler } from "./PerfProfiler";
import { suggestionEngine } from "./suggestionEngine";
import {
  addToDictionary,
  dismissSuggestion,
  spellCheckWords,
  spellSuggestions,
} from "../store/ipc";
import type { Priority, SpellSettings, SuggestionSettings } from "../store/types";

interface TaskTextEditorProps {
  taskId: string;
  text: string;
  number: number;
  focusWhenCreated: boolean;
  initialCursorOffset: number | null;
  onTextChange: (taskId: string, text: string, persistNow?: boolean) => void;
  onAddTask: (taskId: string) => void;
  onFocused: (taskId: string) => void;
  onBlurred: (taskId: string, text: string) => void;
  suggestionIndexVersion: number;
  suggestionSettings: SuggestionSettings;
  spellSettings: SpellSettings;
  onPriorityChange: (taskId: string, priority: Priority) => void;
  onToggleDone: (taskId: string) => void;
  onMoveTask: (taskId: string, direction: "up" | "down") => void;
}

interface SpellMenuState {
  word: string;
  range: SpellRange;
  x: number;
  y: number;
  suggestions: string[];
  loading: boolean;
}

interface SyntheticTypingObservation {
  character: string;
  ghostText: string | null;
  synchronousMs: number;
}

declare global {
  interface Window {
    __DEV_PERF_EDITOR__?: {
      typeText: (text: string, intervalMs?: number) => Promise<SyntheticTypingObservation[]>;
    };
  }
}

export function TaskTextEditor({
  taskId,
  text,
  number,
  focusWhenCreated,
  initialCursorOffset,
  onTextChange,
  onAddTask,
  onFocused,
  onBlurred,
  suggestionIndexVersion,
  suggestionSettings,
  spellSettings,
  onPriorityChange,
  onToggleDone,
  onMoveTask,
}: TaskTextEditorProps) {
  const callbacks = useRef({
    taskId,
    onTextChange,
    onAddTask,
    onFocused,
    onBlurred,
    onPriorityChange,
    onToggleDone,
    onMoveTask,
  });
  callbacks.current = {
    taskId,
    onTextChange,
    onAddTask,
    onFocused,
    onBlurred,
    onPriorityChange,
    onToggleDone,
    onMoveTask,
  };
  const settings = useRef({ suggestionSettings, spellSettings });
  settings.current = { suggestionSettings, spellSettings };
  const previousSuggestionSettings = useRef(suggestionSettings);
  const previousSpellSettings = useRef(spellSettings);
  const previousSuggestionIndexVersion = useRef(suggestionIndexVersion);
  const ignoredWords = useRef(new Set<string>());
  const editorRef = useRef<Editor | null>(null);
  const lastSentText = useRef(text);
  const textTimer = useRef<number | null>(null);
  const [spellMenu, setSpellMenu] = useState<SpellMenuState | null>(null);

  const flushText = useCallback((persistNow: boolean) => {
    if (textTimer.current !== null) window.clearTimeout(textTimer.current);
    textTimer.current = null;
    const currentEditor = editorRef.current;
    if (!currentEditor) return;
    const extractionStartedAt = performance.now();
    const nextText = currentEditor.getText();
    if (import.meta.env.DEV) {
      console.debug("[DEV_PERF] editor.text_flush", {
        characters: nextText.length,
        synchronousMs: Number((performance.now() - extractionStartedAt).toFixed(3)),
        persistNow,
      });
    }
    if (nextText === lastSentText.current) return;
    lastSentText.current = nextText;
    callbacks.current.onTextChange(callbacks.current.taskId, nextText, persistNow);
  }, []);

  const scheduleTextFlush = () => {
    const startedAt = performance.now();
    if (textTimer.current !== null) window.clearTimeout(textTimer.current);
    textTimer.current = window.setTimeout(() => flushText(false), 350);
    recordTypingSync("editor-text", performance.now() - startedAt);
  };

  const extensions = useMemo(
    () => [
      StarterKit,
      GhostText.configure({
        enabled: () => settings.current.suggestionSettings.enabled,
        minimumPrefixLength: () => settings.current.suggestionSettings.minimum_prefix_length,
        request: (prefix, previousWord, requestId) =>
          suggestionEngine.suggest(prefix, previousWord, requestId),
        dismiss: (word) => {
          suggestionEngine.dismiss(word);
          void dismissSuggestion(word).catch((reason: unknown) => {
            if (import.meta.env.DEV)
              console.debug("[DEV_PERF] autocomplete.dismiss.error", String(reason));
          });
        },
      }),
      Spellcheck.configure({
        enabled: () => settings.current.spellSettings.enabled,
        language: () => settings.current.spellSettings.language,
        request: spellCheckWords,
        isIgnored: (word) => ignoredWords.current.has(word.toLowerCase()),
        onContextMenu: (word, range, x, y) => {
          setSpellMenu({ word, range, x, y, suggestions: [], loading: true });
          void spellSuggestions(word)
            .then((suggestions) =>
              setSpellMenu((current) =>
                current?.word === word ? { ...current, suggestions, loading: false } : current,
              ),
            )
            .catch((reason: unknown) => {
              setSpellMenu((current) =>
                current?.word === word ? { ...current, loading: false } : current,
              );
              if (import.meta.env.DEV) console.debug("spell suggestions failed", String(reason));
            });
        },
      }),
    ],
    [taskId],
  );

  const editor = useEditor(
    {
      extensions,
      content: text,
      editorProps: {
        attributes: {
          class: "task-text",
          "aria-label": `Task ${number} text`,
          role: "textbox",
          "aria-multiline": "false",
          spellcheck: "false",
        },
        handleKeyDown: (_view, event) => {
          if (event.isComposing) return false;
          const action = shortcutAction(event, "editor");
          if (action === "newTask") {
            event.preventDefault();
            flushText(true);
            callbacks.current.onAddTask(callbacks.current.taskId);
            return true;
          }
          if (action === "toggleDone") {
            event.preventDefault();
            callbacks.current.onToggleDone(callbacks.current.taskId);
            return true;
          }
          if (action === "moveTaskUp" || action === "moveTaskDown") {
            event.preventDefault();
            callbacks.current.onMoveTask(
              callbacks.current.taskId,
              action === "moveTaskUp" ? "up" : "down",
            );
            return true;
          }
          if (action?.startsWith("setPriority")) {
            event.preventDefault();
            callbacks.current.onPriorityChange(
              callbacks.current.taskId,
              Number(action.slice(-1)) as Priority,
            );
            return true;
          }
          return false;
        },
      },
      onUpdate: scheduleTextFlush,
      onTransaction: () => recordProseMirrorTransaction(),
      onFocus: () => callbacks.current.onFocused(callbacks.current.taskId),
      onBlur: () => {
        flushText(true);
        setSpellMenu(null);
        callbacks.current.onBlurred(callbacks.current.taskId, editorRef.current?.getText() ?? "");
      },
    },
    [taskId],
  );
  editorRef.current = editor;

  useEffect(() => {
    if (editor && editor.getText() !== text && !editor.isFocused) {
      editor.commands.setContent(text, { emitUpdate: false });
      lastSentText.current = text;
    }
  }, [editor, text]);

  useEffect(() => {
    if (!editor) return;
    const previousSuggestions = previousSuggestionSettings.current;
    const previousSpell = previousSpellSettings.current;
    const suggestionsChanged =
      previousSuggestions.enabled !== suggestionSettings.enabled ||
      previousSuggestions.minimum_prefix_length !== suggestionSettings.minimum_prefix_length;
    const spellSettingsChanged =
      previousSpell.enabled !== spellSettings.enabled ||
      previousSpell.language !== spellSettings.language;
    const suggestionIndexChanged =
      previousSuggestionIndexVersion.current !== suggestionIndexVersion;
    previousSuggestionSettings.current = suggestionSettings;
    previousSpellSettings.current = spellSettings;
    previousSuggestionIndexVersion.current = suggestionIndexVersion;
    if (suggestionsChanged || suggestionIndexChanged) refreshGhostText(editor.view);
    if (spellSettingsChanged) refreshSpellcheck(editor.view);
  }, [
    editor,
    suggestionSettings.enabled,
    suggestionSettings.minimum_prefix_length,
    spellSettings.enabled,
    spellSettings.language,
    suggestionIndexVersion,
  ]);

  useEffect(() => {
    if (!editor || !focusWhenCreated) return;
    const position =
      initialCursorOffset === null
        ? editor.state.doc.content.size - 1
        : Math.max(1, Math.min(initialCursorOffset + 1, editor.state.doc.content.size - 1));
    editor.commands.setTextSelection(position);
  }, [editor, focusWhenCreated, initialCursorOffset]);

  useEffect(() => {
    if (!editor || !(import.meta.env.DEV || import.meta.env.VITE_DEV_PERF === "1")) return;
    const controller = {
      typeText: async (text: string, intervalMs = 45) => {
        const characters = Array.from(text);
        const observations: SyntheticTypingObservation[] = [];
        editor.commands.clearContent();
        lastSentText.current = "";
        editor.view.focus();
        editor.view.dom.dispatchEvent(new FocusEvent("focus"));
        await new Promise<void>((resolve) => {
          let framesRemaining = 5;
          const waitForStableFocus = () => {
            framesRemaining -= 1;
            if (framesRemaining === 0) resolve();
            else window.requestAnimationFrame(waitForStableFocus);
          };
          window.requestAnimationFrame(waitForStableFocus);
        });
        window.__DEV_PERF__?.reset();
        return new Promise<SyntheticTypingObservation[]>((resolve) => {
          let index = 0;
          const typeNext = () => {
            if (editor.isDestroyed || index >= characters.length) {
              resolve(observations);
              return;
            }
            const character = characters[index++];
            const startedAt = performance.now();
            window.__DEV_PERF__?.recordSyntheticInput(1);
            editor.commands.insertContent(character);
            observations.push({
              character,
              ghostText: editor.view.dom.querySelector(".ghost-text")?.textContent ?? null,
              synchronousMs: Number((performance.now() - startedAt).toFixed(3)),
            });
            if (index < characters.length) window.setTimeout(typeNext, intervalMs);
            else resolve(observations);
          };
          typeNext();
        });
      },
    };
    window.__DEV_PERF_EDITOR__ = controller;
    return () => {
      if (window.__DEV_PERF_EDITOR__ === controller) delete window.__DEV_PERF_EDITOR__;
    };
  }, [editor]);

  useEffect(
    () => () => {
      if (textTimer.current !== null) window.clearTimeout(textTimer.current);
      textTimer.current = null;
      flushText(true);
    },
    [flushText],
  );

  const ignoreWord = (word: string) => {
    ignoredWords.current.add(word.toLowerCase());
    if (editor) clearIgnoredSpellWord(editor.view, word.toLowerCase());
    setSpellMenu(null);
  };

  const replaceWord = (suggestion: string) => {
    if (!editor || !spellMenu) return;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: spellMenu.range.from, to: spellMenu.range.to }, suggestion)
      .run();
    setSpellMenu(null);
  };

  const addWordToDictionary = async () => {
    if (!spellMenu) return;
    const word = spellMenu.word;
    try {
      await addToDictionary(word);
      spellcheckCache.set(settings.current.spellSettings.language, word, true);
      ignoreWord(word);
    } catch (reason) {
      if (import.meta.env.DEV) console.debug("add dictionary word failed", String(reason));
    }
  };

  return (
    <PerfProfiler id="task-editor">
      <div className="task-editor-wrap">
        <EditorContent editor={editor} />
        {spellMenu ? (
          <div
            className="spell-context-menu"
            role="menu"
            aria-label={`Spelling suggestions for ${spellMenu.word}`}
            style={{
              left: Math.max(4, Math.min(spellMenu.x, window.innerWidth - 210)),
              top: Math.max(4, Math.min(spellMenu.y, window.innerHeight - 190)),
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            {spellMenu.loading ? <span role="status">Checking…</span> : null}
            {spellMenu.suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                role="menuitem"
                onClick={() => replaceWord(suggestion)}
              >
                {suggestion}
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => void addWordToDictionary()}>
              Add “{spellMenu.word}” to dictionary
            </button>
            <button type="button" role="menuitem" onClick={() => ignoreWord(spellMenu.word)}>
              Ignore
            </button>
          </div>
        ) : null}
      </div>
    </PerfProfiler>
  );
}
