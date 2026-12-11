import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type TransitionEvent as ReactTransitionEvent,
} from "react";
import { getCurrentWindow, LogicalPosition } from "@tauri-apps/api/window";
import { ChecklistEditor } from "./components/ChecklistEditor";
import { NoteList } from "./components/NoteList";
import { ProfileSwitcher } from "./components/ProfileSwitcher";
import { WindowHandle } from "./components/WindowHandle";
import { WindowSettings } from "./components/WindowSettings";
import { useWorkspace } from "./hooks/useWorkspace";
import {
  createNote,
  createProfile,
  createTask,
  deleteNote,
  deleteTask,
  listTasks,
  moveNote,
  updateNote,
  updateTask,
} from "./store/ipc";
import { sortTasks } from "./store/ordering";
import type { Task } from "./store/types";
import {
  finishHidePanel,
  getMonitors,
  getWindowState,
  hidePanel,
  setWidthPreset,
  type MonitorInfo,
  type WindowState,
} from "./store/window";
import "./App.css";

const profileColors = ["#7968f5", "#e17d54", "#358e80", "#c55d91", "#6687ca"];

function formatNoteTitle(): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());
}

function WorkspaceApp() {
  const {
    profiles,
    setProfiles,
    notes,
    setNotes,
    selectedProfile,
    setSelectedProfile,
    loading,
    error,
    setError,
    refreshNotes,
    refreshProfiles,
  } = useWorkspace();
  const panelWindow = useMemo(() => getCurrentWindow(), []);
  const [windowState, setWindowState] = useState<WindowState | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [showNotesList, setShowNotesList] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sizeMenuOpen, setSizeMenuOpen] = useState(false);
  const [slidingOut, setSlidingOut] = useState(false);
  const dragSession = useRef<{
    pointerId: number;
    pointerY: number;
    windowX: number;
    windowY: number;
    pendingY: number;
    frameId: number | null;
    ready: boolean;
  } | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const pendingSaves = useRef(new Map<string, number>());
  const activeNote = notes.find((note) => note.id === activeNoteId) ?? null;
  const visibleNotes =
    selectedProfile === "all" ? notes : notes.filter((note) => note.profile_id === selectedProfile);
  const accentProfile =
    profiles.find((profile) => profile.id === activeNote?.profile_id) ??
    profiles.find((profile) => profile.is_default);
  const shellStyle = { "--accent": accentProfile?.color ?? "#7968f5" } as CSSProperties;

  useEffect(() => {
    let active = true;
    Promise.all([getWindowState(), getMonitors()])
      .then(([nextState, nextMonitors]) => {
        if (!active) return;
        setWindowState(nextState);
        setMonitors(nextMonitors);
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [setError]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: Array<() => void> = [];
    const subscribe = async () => {
      const callbacks = await Promise.all([
        panelWindow.listen("panel-slide-out", () => {
          setSlidingOut(true);
          if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            void finishHidePanel().catch((reason: unknown) => setError(String(reason)));
          }
        }),
        panelWindow.listen("panel-slide-in", () => setSlidingOut(false)),
        panelWindow.listen("open-settings", () => {
          setSettingsOpen(true);
          setShowNotesList(false);
        }),
      ]);
      if (cancelled) callbacks.forEach((callback) => callback());
      else unlisten = callbacks;
    };
    void subscribe().catch((reason: unknown) => setError(String(reason)));
    return () => {
      cancelled = true;
      unlisten.forEach((callback) => callback());
    };
  }, [panelWindow, setError]);

  useEffect(() => {
    if (!activeNoteId && !loading && visibleNotes.length > 0) {
      setActiveNoteId(visibleNotes[0].id);
    }
  }, [activeNoteId, loading, visibleNotes]);

  useEffect(() => {
    if (!activeNoteId) {
      setTasks([]);
      return;
    }
    let active = true;
    listTasks(activeNoteId)
      .then((nextTasks) => {
        if (active) setTasks(nextTasks);
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [activeNoteId, setError]);

  const persistTask = useCallback(
    async (task: Task) => {
      try {
        await updateTask(task);
      } catch (reason) {
        setError(String(reason));
      }
    },
    [setError],
  );

  const scheduleTaskSave = useCallback(
    (task: Task) => {
      const timer = pendingSaves.current.get(task.id);
      if (timer !== undefined) window.clearTimeout(timer);
      pendingSaves.current.set(
        task.id,
        window.setTimeout(() => {
          pendingSaves.current.delete(task.id);
          void persistTask(task);
        }, 400),
      );
    },
    [persistTask],
  );

  const changeTask = useCallback(
    (taskId: string, patch: Partial<Task>, persistNow = false) => {
      const current = tasks.find((task) => task.id === taskId);
      if (!current) return;
      const updated = { ...current, ...patch };
      setTasks((previous) =>
        sortTasks(previous.map((task) => (task.id === taskId ? updated : task))),
      );
      const timer = pendingSaves.current.get(taskId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        pendingSaves.current.delete(taskId);
      }
      if (persistNow) void persistTask(updated);
      else scheduleTaskSave(updated);
    },
    [persistTask, scheduleTaskSave, tasks],
  );

  const commitTask = useCallback(
    (taskId: string) => {
      const task = tasks.find((item) => item.id === taskId);
      if (!task) return;
      const timer = pendingSaves.current.get(taskId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        pendingSaves.current.delete(taskId);
      }
      void persistTask(task);
    },
    [persistTask, tasks],
  );

  const selectProfile = useCallback(
    async (profileId: string) => {
      setSelectedProfile(profileId);
      const nextNotes = await refreshNotes(profileId === "all" ? null : profileId);
      setActiveNoteId(nextNotes[0]?.id ?? null);
      setSettingsOpen(false);
      setShowNotesList(nextNotes.length === 0);
    },
    [refreshNotes, setSelectedProfile],
  );

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey) return;
      const index = Number(event.key);
      if (event.key === "0") {
        event.preventDefault();
        void selectProfile("all");
      } else if (index >= 1 && index <= 9 && profiles[index - 1]) {
        event.preventDefault();
        void selectProfile(profiles[index - 1].id);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [profiles, selectProfile]);

  const handleCreateNote = useCallback(async () => {
    const profile =
      selectedProfile === "all"
        ? profiles.find((item) => item.is_default)
        : profiles.find((item) => item.id === selectedProfile);
    if (!profile) {
      setError("Create a profile before adding a note.");
      return;
    }
    try {
      const note = await createNote(profile.id, formatNoteTitle());
      const firstTask = await createTask(note.id, "", 0);
      const nextNotes = await refreshNotes(selectedProfile === "all" ? null : profile.id);
      setTasks([firstTask]);
      setActiveNoteId(note.id);
      setFocusTaskId(firstTask.id);
      setShowNotesList(false);
      setSettingsOpen(false);
      if (!nextNotes.some((item) => item.id === note.id)) setNotes([note, ...nextNotes]);
    } catch (reason) {
      setError(String(reason));
    }
  }, [profiles, refreshNotes, selectedProfile, setError, setNotes]);

  const handleCreateTask = useCallback(async () => {
    if (!activeNoteId) return;
    const position = Math.max(-1, ...tasks.map((task) => task.position)) + 1;
    try {
      const task = await createTask(activeNoteId, "", position);
      setTasks((previous) => sortTasks([...previous, task]));
      setFocusTaskId(task.id);
    } catch (reason) {
      setError(String(reason));
    }
  }, [activeNoteId, setError, tasks]);

  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      const timer = pendingSaves.current.get(taskId);
      if (timer !== undefined) window.clearTimeout(timer);
      pendingSaves.current.delete(taskId);
      try {
        await deleteTask(taskId);
        setTasks((previous) => previous.filter((task) => task.id !== taskId));
      } catch (reason) {
        setError(String(reason));
      }
    },
    [setError],
  );

  const handleTaskFocused = useCallback((taskId: string) => {
    setFocusTaskId((current) => (current === taskId ? null : current));
  }, []);

  const addTask = useCallback(() => {
    void handleCreateTask();
  }, [handleCreateTask]);

  const deleteTaskCallback = useCallback(
    (taskId: string) => {
      void handleDeleteTask(taskId);
    },
    [handleDeleteTask],
  );

  const handleMoveNote = useCallback(
    async (noteId: string, profileId: string) => {
      try {
        await moveNote(noteId, profileId);
        const nextNotes = await refreshNotes();
        if (selectedProfile !== "all" && activeNoteId === noteId) {
          setActiveNoteId(nextNotes[0]?.id ?? null);
        }
      } catch (reason) {
        setError(String(reason));
      }
    },
    [activeNoteId, refreshNotes, selectedProfile, setError],
  );

  const handleCreateProfile = useCallback(async () => {
    const name = window.prompt("Name your profile");
    if (!name?.trim()) return;
    try {
      const profile = await createProfile({
        name: name.trim(),
        icon: "◈",
        color: profileColors[profiles.length % profileColors.length],
        position: profiles.length,
      });
      const nextProfiles = await refreshProfiles();
      setProfiles(nextProfiles.length > profiles.length ? nextProfiles : [...profiles, profile]);
      await selectProfile(profile.id);
    } catch (reason) {
      setError(String(reason));
    }
  }, [profiles, refreshProfiles, selectProfile, setError, setProfiles]);

  const handleTitleChange = (title: string) => {
    if (!activeNoteId) return;
    setNotes((previous) =>
      previous.map((note) => (note.id === activeNoteId ? { ...note, title } : note)),
    );
  };

  const handleTitleBlur = async (title: string) => {
    if (!activeNoteId) return;
    try {
      const savedNote = await updateNote(activeNoteId, title);
      setNotes((previous) => previous.map((note) => (note.id === activeNoteId ? savedNote : note)));
    } catch (reason) {
      setError(String(reason));
    }
  };

  const handleDeleteNote = async () => {
    if (!activeNoteId || !window.confirm("Move this note to the trash?")) return;
    try {
      await deleteNote(activeNoteId);
      const nextNotes = await refreshNotes();
      setActiveNoteId(nextNotes[0]?.id ?? null);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const saveWindowState = (operation: Promise<WindowState>) => {
    void operation.then(setWindowState).catch((reason: unknown) => setError(String(reason)));
  };

  const handlePanelPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (windowState?.layout_mode !== "floating") return;
    if (
      (event.target as HTMLElement).closest("button, input, select, a, [contenteditable='true']")
    ) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const session = {
      pointerId: event.pointerId,
      pointerY: event.clientY,
      windowX: 0,
      windowY: 0,
      pendingY: 0,
      frameId: null,
      ready: false,
    };
    dragSession.current = session;
    void Promise.all([panelWindow.outerPosition(), panelWindow.scaleFactor()])
      .then(([position, scaleFactor]) => {
        if (dragSession.current !== session) return;
        session.windowX = position.x / scaleFactor;
        session.windowY = position.y / scaleFactor;
        session.pendingY = session.windowY;
        session.ready = true;
      })
      .catch((reason: unknown) => setError(String(reason)));
  };

  const handlePanelPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const session = dragSession.current;
    if (!session?.ready || session.pointerId !== event.pointerId) return;
    session.pendingY = session.windowY + event.clientY - session.pointerY;
    if (session.frameId !== null) return;
    session.frameId = window.requestAnimationFrame(() => {
      session.frameId = null;
      if (dragSession.current !== session) return;
      void panelWindow
        .setPosition(new LogicalPosition(session.windowX, session.pendingY))
        .catch((reason: unknown) => setError(String(reason)));
    });
  };

  const handlePanelPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const session = dragSession.current;
    if (session?.pointerId !== event.pointerId) return;
    dragSession.current = null;
    if (session.frameId !== null) {
      window.cancelAnimationFrame(session.frameId);
      if (session.ready) {
        void panelWindow
          .setPosition(new LogicalPosition(session.windowX, session.pendingY))
          .catch((reason: unknown) => setError(String(reason)));
      }
    }
  };

  const startResizeDrag =
    (direction: "East" | "North" | "South") => (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      void panelWindow
        .startResizeDragging(direction)
        .catch((reason: unknown) => setError(String(reason)));
    };

  const resetWidth = () => {
    setSizeMenuOpen(false);
    saveWindowState(setWidthPreset("M"));
  };

  const handleTransitionEnd = (event: ReactTransitionEvent<HTMLDivElement>) => {
    if (slidingOut && event.propertyName === "transform") {
      void finishHidePanel().catch((reason: unknown) => setError(String(reason)));
    }
  };

  return (
    <div
      className={`app-shell panel-app ${slidingOut ? "is-sliding-out" : ""}`}
      style={shellStyle}
      onTransitionEnd={handleTransitionEnd}
    >
      {showNotesList ? (
        <aside className="sidebar">
          <a className="brand" href="#workspace" aria-label="Daymark home">
            <span className="brand-mark" aria-hidden="true">
              d.
            </span>
            <span>daymark</span>
            <span className="brand-beta">LOCAL</span>
          </a>
          <div className="panel-toolbar-controls">
            <button
              type="button"
              className="icon-button"
              aria-label="Open settings"
              onClick={() => setSettingsOpen(true)}
            >
              ⚙
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Hide panel"
              onClick={() => void hidePanel().catch((reason: unknown) => setError(String(reason)))}
            >
              ‹
            </button>
          </div>
          <ProfileSwitcher
            profiles={profiles}
            selectedProfile={selectedProfile}
            onSelect={(profileId) => void selectProfile(profileId)}
            onCreate={() => void handleCreateProfile()}
          />
          <NoteList
            notes={visibleNotes}
            profiles={profiles}
            activeNoteId={activeNoteId}
            onSelect={(noteId) => {
              setActiveNoteId(noteId);
              setShowNotesList(false);
            }}
            onCreate={() => void handleCreateNote()}
            onMove={(noteId, profileId) => void handleMoveNote(noteId, profileId)}
          />
          <div className="sidebar-footer">
            <span className="offline-indicator" aria-hidden="true" />
            <span>Stored on this device</span>
            <span className="footer-key">⌘</span>
          </div>
        </aside>
      ) : null}

      <main className={`workspace ${showNotesList ? "workspace-hidden" : ""}`} id="workspace">
        <header
          className={`topbar ${windowState?.layout_mode === "floating" ? "is-draggable" : ""}`}
          onPointerDown={handlePanelPointerDown}
          onPointerMove={handlePanelPointerMove}
          onPointerUp={handlePanelPointerUp}
          onPointerCancel={handlePanelPointerUp}
        >
          <button
            className="icon-button notes-back"
            type="button"
            aria-label="Show notes"
            onClick={() => setShowNotesList(true)}
          >
            ‹
          </button>
          <div className="breadcrumbs">
            <span>
              {selectedProfile === "all"
                ? "All profiles"
                : profiles.find((item) => item.id === selectedProfile)?.name}
            </span>
            <span className="breadcrumb-divider">/</span>
            <span className="breadcrumb-current">{activeNote ? "Note" : "Workspace"}</span>
          </div>
          <div className="topbar-right">
            <button
              className="icon-button"
              type="button"
              aria-label="Panel size presets"
              onClick={() => setSizeMenuOpen((open) => !open)}
            >
              ↔
            </button>
            {sizeMenuOpen ? (
              <div className="size-menu" role="menu" aria-label="Panel width presets">
                {(["S", "M", "L"] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSizeMenuOpen(false);
                      saveWindowState(setWidthPreset(preset));
                    }}
                  >
                    {preset} <span>{{ S: 260, M: 340, L: 460 }[preset]} px</span>
                  </button>
                ))}
              </div>
            ) : null}
            <button
              type="button"
              className="icon-button"
              aria-label="Open settings"
              onClick={() => setSettingsOpen(true)}
            >
              ⚙
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Hide panel"
              onClick={() => void hidePanel().catch((reason: unknown) => setError(String(reason)))}
            >
              ‹
            </button>
          </div>
        </header>

        {error ? (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
              ×
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="loading-state" role="status">
            Opening your local workspace…
          </div>
        ) : activeNote ? (
          <article className="note-page">
            <div className="note-meta">
              <span className="note-meta-icon" aria-hidden="true">
                ✦
              </span>
              <span>
                {profiles.find((item) => item.id === activeNote.profile_id)?.name ?? "Personal"}
              </span>
              <span className="meta-dot">·</span>
              <span>
                Updated{" "}
                {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
                  new Date(activeNote.updated_at * 1000),
                )}
              </span>
              <button
                className="delete-note-button"
                type="button"
                onClick={() => void handleDeleteNote()}
              >
                Move to trash
              </button>
            </div>
            <input
              className="note-title"
              aria-label="Note title"
              value={activeNote.title}
              onChange={(event) => handleTitleChange(event.currentTarget.value)}
              onBlur={(event) => void handleTitleBlur(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              placeholder="Untitled note"
            />
            <p className="note-description">A small list of things worth your attention.</p>

            <div className="task-section-heading">
              <span>CHECKLIST</span>
              <span>
                {tasks.length} {tasks.length === 1 ? "TASK" : "TASKS"}
              </span>
            </div>
            <ChecklistEditor
              tasks={tasks}
              onChange={changeTask}
              onAddTask={addTask}
              onDeleteTask={deleteTaskCallback}
              onBlurTask={commitTask}
              focusTaskId={focusTaskId}
              onTaskFocused={handleTaskFocused}
            />

            <div className="editor-footnote">
              <span className="keyboard-key">Enter</span> new task
              <span className="footnote-divider">·</span>
              <span className="keyboard-key">Ctrl 1–3</span> set priority
              <span className="footnote-divider">·</span>
              <span>Changes save locally as you work</span>
            </div>
          </article>
        ) : (
          <section className="welcome-state">
            <div className="welcome-orbit" aria-hidden="true">
              <span>✦</span>
            </div>
            <p className="eyebrow">A LITTLE SPACE TO THINK</p>
            <h1>{visibleNotes.length ? "Choose a note" : "Make room for what matters."}</h1>
            <p>
              {visibleNotes.length
                ? "Select a note from the sidebar, or start a fresh one."
                : "Your notes stay on this device, ready whenever you are."}
            </p>
            <button
              className="primary-button"
              type="button"
              onClick={() => void handleCreateNote()}
            >
              <span aria-hidden="true">＋</span> Create your first note
            </button>
          </section>
        )}
      </main>
      {settingsOpen ? (
        <div className="settings-overlay">
          {windowState ? (
            <WindowSettings
              state={windowState}
              monitors={monitors}
              onClose={() => setSettingsOpen(false)}
              onSave={saveWindowState}
            />
          ) : (
            <div className="loading-state" role="status">
              Loading panel settings…
            </div>
          )}
        </div>
      ) : null}
      <button
        className="resize-grip resize-east"
        type="button"
        aria-label="Resize panel width"
        onPointerDown={startResizeDrag("East")}
        onDoubleClick={resetWidth}
      />
      {windowState?.layout_mode === "floating" ? (
        <>
          <button
            className="resize-grip resize-north"
            type="button"
            aria-label="Resize panel height"
            onPointerDown={startResizeDrag("North")}
          />
          <button
            className="resize-grip resize-south"
            type="button"
            aria-label="Resize panel height"
            onPointerDown={startResizeDrag("South")}
          />
        </>
      ) : null}
    </div>
  );
}

function App() {
  return getCurrentWindow().label === "handle" ? <WindowHandle /> : <WorkspaceApp />;
}

export default App;
