import type { CSSProperties } from "react";
import type { Note, Profile } from "../store/types";

interface NoteListProps {
  notes: Note[];
  profiles: Profile[];
  activeNoteId: string | null;
  onSelect: (noteId: string) => void;
  onCreate: () => void;
  onMove: (noteId: string, profileId: string) => void;
}

export function NoteList({
  notes,
  profiles,
  activeNoteId,
  onSelect,
  onCreate,
  onMove,
}: NoteListProps) {
  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));

  return (
    <section className="note-list" aria-label="Notes">
      <div className="section-heading">
        <span>YOUR NOTES</span>
        <button
          className="icon-button new-note-button"
          type="button"
          onClick={onCreate}
          aria-label="Create note"
          title="Create note"
        >
          ＋
        </button>
      </div>
      {notes.length === 0 ? (
        <p className="empty-list">Nothing here yet. Start with a new note.</p>
      ) : (
        <ul>
          {notes.map((note) => {
            const profile = profilesById.get(note.profile_id);
            const style = { "--note-accent": profile?.color ?? "#7968f5" } as CSSProperties;
            return (
              <li className="note-list-item" key={note.id}>
                <button
                  className={`note-select ${activeNoteId === note.id ? "is-active" : ""}`}
                  type="button"
                  onClick={() => onSelect(note.id)}
                  aria-current={activeNoteId === note.id ? "page" : undefined}
                  style={style}
                >
                  <span
                    className="profile-dot"
                    role="img"
                    aria-label={profile?.name ?? "Profile"}
                  />
                  <span className="note-list-title">{note.title || "Untitled note"}</span>
                  <span className="note-date">
                    {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
                      new Date(note.created_at * 1000),
                    )}
                  </span>
                </button>
                <label className="sr-only" htmlFor={`move-${note.id}`}>
                  Move note to profile
                </label>
                <select
                  id={`move-${note.id}`}
                  className="note-move-select"
                  value={note.profile_id}
                  aria-label={`Move ${note.title || "untitled note"} to profile`}
                  onChange={(event) => onMove(note.id, event.currentTarget.value)}
                >
                  {profiles.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
