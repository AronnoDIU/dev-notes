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
import { AllViewFiltersPanel } from "./components/AllViewFiltersPanel";
import { ChecklistEditor } from "./components/ChecklistEditor";
import { NoteList } from "./components/NoteList";
import { ProfileSwitcher } from "./components/ProfileSwitcher";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { WindowHandle } from "./components/WindowHandle";
import { WindowSettings } from "./components/WindowSettings";
import { SearchOverlay } from "./search/SearchOverlay";
import { useWorkspace } from "./hooks/useWorkspace";
import {
  createNote,
  createProfile,
  createTask,
  deleteNote,
  deleteTask,
  getAllViewFilters,
  getProfilePendingHighCounts,
  getSpellSettings,
  getSuggestionSettings,
  listAllViewNotes,
  listAllViewTasks,
  listTasks,
  moveNote,
  rebuildSuggestionIndex,
  saveAllViewFilters,
  saveSpellSettings,
  saveSuggestionSettings,
  updateNote,
  updateTask,
} from "./store/ipc";
import { filterAndSortAllViewTasks } from "./store/allViewFilters";
import { sortTasks } from "./store/ordering";
import { isTypingTarget, shortcutAction } from "./shortcuts/registry";
import type {
  AllViewFilters,
  SearchHit,
  SpellSettings,
  SuggestionSettings,
  Task,
} from "./store/types";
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
  const [allViewFilters, setAllViewFilters] = useState<AllViewFilters>({
    priority: "any",
    status: "pending",
    profile_ids: [],
    sort: "priority",
  });
  const [suggestionSettings, setSuggestionSettings] = useState<SuggestionSettings>({
    enabled: true,
    minimum_prefix_length: 2,
  });
  const [spellSettings, setSpellSettings] = useState<SpellSettings>({
    enabled: true,
    language: "en_US",
  });
  const [pendingHighCounts, setPendingHighCounts] = useState<Record<string, number>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [pendingSearchHit, setPendingSearchHit] = useState<SearchHit | null>(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const filtersLoaded = useRef(false);
  const createNoteAction = useRef<() => void>(() => undefined);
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
  const profileByNoteId = useMemo(
    () => new Map(notes.map((note) => [note.id, note.profile_id])),
    [notes],
  );
  const accentProfile =
    profiles.find((profile) => profile.id === activeNote?.profile_id) ??
    profiles.find((profile) => profile.is_default);
  const shellStyle = { "--accent": accentProfile?.color ?? "#7968f5" } as CSSProperties;

  const orderTaskList = useCallback(
    (items: Task[]) =>
      selectedProfile === "all"
        ? filterAndSortAllViewTasks(items, profileByNoteId, allViewFilters)
        : sortTasks(items),
    [allViewFilters, profileByNoteId, selectedProfile],
  );

  const refreshPendingHighCounts = useCallback(async () => {
    try {
      setPendingHighCounts(await getProfilePendingHighCounts());
    } catch (reason) {
      setError(String(reason));
    }
  }, [setError]);

  const refreshVisibleNotes = useCallback(
    async (profileId = selectedProfile) => {
      if (profileId !== "all") return refreshNotes(profileId);
      const result = await listAllViewNotes(allViewFilters);
      const nextNotes = result.map((item) => item.note);
      setNotes(nextNotes);
      return nextNotes;
    },
    [allViewFilters, refreshNotes, selectedProfile, setNotes],
  );

  useEffect(() => {
    let active = true;
    Promise.all([getAllViewFilters(), getSuggestionSettings(), getSpellSettings()])
      .then(([filters, suggestions, spell]) => {
        if (!active) return;
        filtersLoaded.current = true;
        setAllViewFilters(filters);
        setSuggestionSettings(suggestions);
        setSpellSettings(spell);
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [setError]);

  useEffect(() => {
    if (!filtersLoaded.current) return;
    const timer = window.setTimeout(() => {
      void saveAllViewFilters(allViewFilters).catch((reason: unknown) => setError(String(reason)));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [allViewFilters, setError]);

  useEffect(() => {
    void refreshPendingHighCounts();
  }, [refreshPendingHighCounts]);

  useEffect(() => {
    let active = true;
    const operation =
      selectedProfile === "all"
        ? listAllViewNotes(allViewFilters).then((result) => result.map((item) => item.note))
        : refreshNotes(selectedProfile);
    operation
      .then((nextNotes) => {
        if (!active) return;
        setNotes(nextNotes);
        setActiveNoteId((current) =>
          current && nextNotes.some((note) => note.id === current)
            ? current
            : (nextNotes[0]?.id ?? null),
        );
        if (nextNotes.length === 0) setShowNotesList(true);
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [allViewFilters, refreshNotes, selectedProfile, setError, setNotes]);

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
    const operation =
      selectedProfile === "all"
        ? listAllViewTasks(activeNoteId, allViewFilters)
        : listTasks(activeNoteId);
    operation
      .then((nextTasks) => {
        if (active) setTasks(selectedProfile === "all" ? nextTasks : sortTasks(nextTasks));
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [activeNoteId, allViewFilters, selectedProfile, setError]);

  const persistTask = useCallback(
    async (task: Task) => {
      try {
        const savedTask = await updateTask(task);
        setTasks((previous) =>
          orderTaskList(previous.map((item) => (item.id === savedTask.id ? savedTask : item))),
        );
        return true;
      } catch (reason) {
        setError(String(reason));
        return false;
      }
    },
    [orderTaskList, setError, setTasks],
  );

  const scheduleTaskSave = useCallback(
    (task: Task, refreshCounts = false) => {
      const timer = pendingSaves.current.get(task.id);
      if (timer !== undefined) window.clearTimeout(timer);
      pendingSaves.current.set(
        task.id,
        window.setTimeout(() => {
          pendingSaves.current.delete(task.id);
          void persistTask(task).then((saved) => {
            if (saved && refreshCounts) void refreshPendingHighCounts();
          });
        }, 400),
      );
    },
    [persistTask, refreshPendingHighCounts],
  );

  const changeTask = useCallback(
    (taskId: string, patch: Partial<Task>, persistNow = false) => {
      const current = tasks.find((task) => task.id === taskId);
      if (!current) return;
      const updated = { ...current, ...patch };
      setTasks((previous) =>
        orderTaskList(previous.map((task) => (task.id === taskId ? updated : task))),
      );
      const timer = pendingSaves.current.get(taskId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        pendingSaves.current.delete(taskId);
      }
      const refreshCounts = "done" in patch || "priority" in patch;
      if (persistNow) {
        void persistTask(updated).then((saved) => {
          if (saved && refreshCounts) void refreshPendingHighCounts();
        });
      } else scheduleTaskSave(updated, refreshCounts);
    },
    [orderTaskList, persistTask, refreshPendingHighCounts, scheduleTaskSave, tasks],
  );

  const selectProfile = useCallback(
    (profileId: string) => {
      setSelectedProfile(profileId);
      setActiveNoteId(null);
      setSettingsOpen(false);
      setShowNotesList(true);
    },
    [setSelectedProfile],
  );

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const action = shortcutAction(event, "global");
      if (action === "openSearch") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (action === "newNote") {
        event.preventDefault();
        createNoteAction.current();
      } else if (action === "openSettings") {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (action === "openHelp" && (event.key !== "?" || !isTypingTarget(event.target))) {
        event.preventDefault();
        setShortcutHelpOpen(true);
      } else if (action?.startsWith("switchProfile")) {
        const index = Number(action.slice("switchProfile".length)) - 1;
        if (profiles[index]) {
          event.preventDefault();
          selectProfile(profiles[index].id);
        }
      } else if (
        shortcutAction(event, "overlay") === "closeOverlay" &&
        (searchOpen || shortcutHelpOpen || settingsOpen || sizeMenuOpen)
      ) {
        event.preventDefault();
        setSearchOpen(false);
        setShortcutHelpOpen(false);
        setSettingsOpen(false);
        setSizeMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [profiles, searchOpen, selectProfile, settingsOpen, shortcutHelpOpen, sizeMenuOpen]);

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
      const nextNotes = await refreshVisibleNotes(selectedProfile === "all" ? "all" : profile.id);
      setTasks([firstTask]);
      setActiveNoteId(note.id);
      setFocusTaskId(firstTask.id);
      setShowNotesList(false);
      setSettingsOpen(false);
      if (!nextNotes.some((item) => item.id === note.id)) setNotes([note, ...nextNotes]);
    } catch (reason) {
      setError(String(reason));
    }
  }, [profiles, refreshVisibleNotes, selectedProfile, setError, setNotes]);

  createNoteAction.current = () => {
    void handleCreateNote();
  };

  const handleCreateTask = useCallback(
    async (afterTaskId?: string) => {
      if (!activeNoteId) return;
      const currentTask = afterTaskId ? tasks.find((task) => task.id === afterTaskId) : undefined;
      const peerTasks = currentTask
        ? tasks
            .filter(
              (task) => task.priority === currentTask.priority && task.done === currentTask.done,
            )
            .sort((left, right) => left.position - right.position)
        : [];
      const position = currentTask
        ? currentTask.position + 1
        : Math.max(-1, ...tasks.map((task) => task.position)) + 1;
      const displaced = peerTasks.filter((task) => task.position >= position);
      try {
        const task = await createTask(activeNoteId, "", position, currentTask?.priority ?? 0);
        const shiftedPositions = new Map(displaced.map((item) => [item.id, item.position + 1]));
        if (displaced.length > 0) {
          await Promise.all(
            displaced.map((item) => updateTask({ ...item, position: item.position + 1 })),
          );
        }
        setTasks((previous) =>
          orderTaskList([
            ...previous.map((item) => {
              const nextPosition = shiftedPositions.get(item.id);
              return nextPosition === undefined ? item : { ...item, position: nextPosition };
            }),
            task,
          ]),
        );
        setFocusTaskId(task.id);
        if (task.priority === 3 && !task.done) void refreshPendingHighCounts();
      } catch (reason) {
        setError(String(reason));
      }
    },
    [activeNoteId, orderTaskList, refreshPendingHighCounts, setError, tasks],
  );

  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      const timer = pendingSaves.current.get(taskId);
      if (timer !== undefined) window.clearTimeout(timer);
      pendingSaves.current.delete(taskId);
      try {
        await deleteTask(taskId);
        setTasks((previous) => previous.filter((task) => task.id !== taskId));
        void refreshPendingHighCounts();
      } catch (reason) {
        setError(String(reason));
      }
    },
    [refreshPendingHighCounts, setError],
  );

  const handleTaskFocused = useCallback((taskId: string) => {
    setFocusTaskId((current) => (current === taskId ? null : current));
  }, []);

  const addTask = useCallback(
    (taskId?: string) => {
      void handleCreateTask(taskId);
    },
    [handleCreateTask],
  );

  const deleteTaskCallback = useCallback(
    (taskId: string) => {
      void handleDeleteTask(taskId);
    },
    [handleDeleteTask],
  );

  const handleMoveTask = useCallback(
    (taskId: string, direction: "up" | "down") => {
      const task = tasks.find((item) => item.id === taskId);
      if (!task) return;
      const group = orderTaskList(tasks).filter(
        (item) => item.priority === task.priority && item.done === task.done,
      );
      const index = group.findIndex((item) => item.id === taskId);
      const target = group[index + (direction === "up" ? -1 : 1)];
      if (!target) return;
      const next = new Map([
        [task.id, target.position],
        [target.id, task.position],
      ]);
      setTasks((previous) =>
        orderTaskList(
          previous.map((item) => {
            const position = next.get(item.id);
            return position === undefined ? item : { ...item, position };
          }),
        ),
      );
      const movedTask = { ...task, position: target.position };
      const swappedTask = { ...target, position: task.position };
      void Promise.all([updateTask(movedTask), updateTask(swappedTask)])
        .then((savedTasks) => {
          const savedById = new Map(savedTasks.map((savedTask) => [savedTask.id, savedTask]));
          setTasks((previous) =>
            orderTaskList(previous.map((item) => savedById.get(item.id) ?? item)),
          );
        })
        .catch((reason: unknown) => setError(String(reason)));
    },
    [orderTaskList, setError, tasks],
  );

  const handleMoveNote = useCallback(
    async (noteId: string, profileId: string) => {
      try {
        await moveNote(noteId, profileId);
        const nextNotes = await refreshVisibleNotes();
        void refreshPendingHighCounts();
        if (selectedProfile !== "all" && activeNoteId === noteId) {
          setActiveNoteId(nextNotes[0]?.id ?? null);
        }
      } catch (reason) {
        setError(String(reason));
      }
    },
    [activeNoteId, refreshPendingHighCounts, refreshVisibleNotes, selectedProfile, setError],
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

  const handleSearchOpen = useCallback(
    (hit: SearchHit) => {
      setSearchOpen(false);
      setPendingSearchHit(hit.taskId ? hit : null);
      setSelectedProfile(hit.profileId);
      setActiveNoteId(hit.noteId);
      setShowNotesList(false);
      setSettingsOpen(false);
    },
    [setSelectedProfile],
  );

  const handleSaveSuggestionSettings = useCallback(
    async (settings: SuggestionSettings) => {
      try {
        setSuggestionSettings(await saveSuggestionSettings(settings));
      } catch (reason) {
        setError(String(reason));
      }
    },
    [setError],
  );

  const handleSaveSpellSettings = useCallback(
    async (settings: SpellSettings) => {
      try {
        setSpellSettings(await saveSpellSettings(settings));
      } catch (reason) {
        setError(String(reason));
      }
    },
    [setError],
  );

  const handleRebuildSuggestionIndex = useCallback(async () => {
    try {
      await rebuildSuggestionIndex();
    } catch (reason) {
      setError(String(reason));
    }
  }, [setError]);

  useEffect(() => {
    const hit = pendingSearchHit;
    if (!hit?.taskId || hit.noteId !== activeNoteId) return;
    const taskId = hit.taskId;
    const taskExists = tasks.some((task) => task.id === taskId);
    if (!taskExists) return;
    const frame = window.requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(taskId)}"]`);
      if (!row) return;
      row.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
      setHighlightedTaskId(taskId);
      setPendingSearchHit(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeNoteId, pendingSearchHit, tasks]);

  useEffect(() => {
    if (!highlightedTaskId) return;
    const timeout = window.setTimeout(() => setHighlightedTaskId(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [highlightedTaskId]);

  const handleDeleteNote = async () => {
    if (!activeNoteId || !window.confirm("Move this note to the trash?")) return;
    try {
      await deleteNote(activeNoteId);
      const nextNotes = await refreshVisibleNotes();
      setActiveNoteId(nextNotes[0]?.id ?? null);
      void refreshPendingHighCounts();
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
              aria-label="Search tasks and notes"
              title="Search · Ctrl+K"
              onClick={() => setSearchOpen(true)}
            >
              ⌕
            </button>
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
            pendingHighCounts={pendingHighCounts}
            onSelect={(profileId) => void selectProfile(profileId)}
            onCreate={() => void handleCreateProfile()}
          />
          {selectedProfile === "all" ? (
            <AllViewFiltersPanel
              filters={allViewFilters}
              profiles={profiles}
              onChange={setAllViewFilters}
            />
          ) : null}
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
              focusTaskId={focusTaskId}
              onTaskFocused={handleTaskFocused}
              onMoveTask={handleMoveTask}
              suggestionSettings={suggestionSettings}
              spellSettings={spellSettings}
              sortMode={selectedProfile === "all" ? allViewFilters.sort : "priority"}
              highlightedTaskId={highlightedTaskId}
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
      {searchOpen ? (
        <SearchOverlay
          currentProfileId={
            selectedProfile === "all"
              ? (activeNote?.profile_id ?? profiles.find((profile) => profile.is_default)?.id ?? "")
              : selectedProfile
          }
          onClose={() => setSearchOpen(false)}
          onOpen={handleSearchOpen}
        />
      ) : null}
      {shortcutHelpOpen ? <ShortcutHelp onClose={() => setShortcutHelpOpen(false)} /> : null}
      {settingsOpen ? (
        <div className="settings-overlay">
          {windowState ? (
            <WindowSettings
              state={windowState}
              monitors={monitors}
              onClose={() => setSettingsOpen(false)}
              onSave={saveWindowState}
              suggestionSettings={suggestionSettings}
              spellSettings={spellSettings}
              onSaveSuggestionSettings={(settings) => void handleSaveSuggestionSettings(settings)}
              onSaveSpellSettings={(settings) => void handleSaveSpellSettings(settings)}
              onRebuildSuggestionIndex={() => void handleRebuildSuggestionIndex()}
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
