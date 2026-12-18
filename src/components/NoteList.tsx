import { memo, type CSSProperties } from "react";
import type { Note, Profile } from "../store/types";
import { PerfProfiler } from "../editor/PerfProfiler";
import { Icon } from "../design/Icon";

interface NoteListProps {
  notes: Note[];
  profiles: Profile[];
  activeNoteId: string | null;
  onSelect: (noteId: string) => void;
  onCreate: () => void;
  onMove: (noteId: string, profileId: string) => void;
}

interface NoteListItemProps {
  note: Note;
  profile: Profile | undefined;
  active: boolean;
  profiles: Profile[];
  onSelect: (noteId: string) => void;
  onMove: (noteId: string, profileId: string) => void;
}

const NoteListItem = memo(function NoteListItem({
  note,
  profile,
  active,
  profiles,
  onSelect,
  onMove,
}: NoteListItemProps) {
  const style = { "--note-accent": profile?.color ?? "#7968f5" } as CSSProperties;
  return (
    <li className="note-list-item">
      <button
        className={`note-select ${active ? "is-active" : ""}`}
        type="button"
        onClick={() => onSelect(note.id)}
        aria-current={active ? "page" : undefined}
        style={style}
      >
        <span className="profile-dot" role="img" aria-label={profile?.name ?? "Profile"} />
        <span className="note-list-title">{note.title || "Untitled note"}</span>
        <span className="note-date">
          {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
            new Date(note.created_at * 1000),
          )}
        </span>
      </button>
      <span className="note-move" title="Move to profile">
        <Icon name="move" />
        <select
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
      </span>
    </li>
  );
});

export const NoteList = memo(function NoteList({
  notes,
  profiles,
  activeNoteId,
  onSelect,
  onCreate,
  onMove,
}: NoteListProps) {
  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));

  return (
    <PerfProfiler id="note-list">
      <section className="note-list" aria-label="Notes">
        <div className="section-heading">
          <h2 className="section-title">Notes</h2>
          <button
            className="icon-button new-note-button"
            type="button"
            onClick={onCreate}
            aria-label="Create note"
            title="New note"
          >
            <Icon name="plus" />
          </button>
        </div>
        {notes.length === 0 ? (
          <p className="empty-list">No notes in this view yet.</p>
        ) : (
          <ul>
            {notes.map((note) => (
              <NoteListItem
                key={note.id}
                note={note}
                profile={profilesById.get(note.profile_id)}
                active={activeNoteId === note.id}
                profiles={profiles}
                onSelect={onSelect}
                onMove={onMove}
              />
            ))}
          </ul>
        )}
      </section>
    </PerfProfiler>
  );
});
