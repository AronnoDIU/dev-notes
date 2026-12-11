import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChecklistEditor } from "./components/ChecklistEditor";
import { NoteList } from "./components/NoteList";
import { ProfileSwitcher } from "./components/ProfileSwitcher";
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
import "./App.css";

const profileColors = ["#7968f5", "#e17d54", "#358e80", "#c55d91", "#6687ca"];

function formatNoteTitle(): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());
}

function App() {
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

  return (
    <div className="app-shell" style={shellStyle}>
      <aside className="sidebar">
        <a className="brand" href="#workspace" aria-label="Daymark home">
          <span className="brand-mark" aria-hidden="true">
            d.
          </span>
          <span>daymark</span>
          <span className="brand-beta">LOCAL</span>
        </a>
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
          onSelect={setActiveNoteId}
          onCreate={() => void handleCreateNote()}
          onMove={(noteId, profileId) => void handleMoveNote(noteId, profileId)}
        />
        <div className="sidebar-footer">
          <span className="offline-indicator" aria-hidden="true" />
          <span>Stored on this device</span>
          <span className="footer-key">⌘</span>
        </div>
      </aside>

      <main className="workspace" id="workspace">
        <header className="topbar">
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
            <span className="saved-status">
              <span aria-hidden="true">●</span> Saved locally
            </span>
            <button className="avatar-button" type="button" aria-label="Local profile">
              A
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
              onAddTask={() => void handleCreateTask()}
              onDeleteTask={(taskId) => void handleDeleteTask(taskId)}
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
    </div>
  );
}

export default App;
