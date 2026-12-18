import { useEffect, useMemo, useRef, useState } from "react";
import { searchTasks } from "../store/ipc";
import type { SearchHit } from "../store/types";
import { Icon } from "../design/Icon";

// Results must land within ~100 ms of the last keystroke (docs/perf-notes.md).
// The FTS query costs < 1 ms; stale responses are dropped by request id.
const SEARCH_DEBOUNCE_MS = 60;

interface SearchOverlayProps {
  currentProfileId: string;
  onClose: () => void;
  onOpen: (hit: SearchHit) => void;
}

interface SearchGroup {
  noteId: string;
  title: string;
  profileName: string;
  profileColor: string;
  hits: SearchHit[];
}

export function SearchOverlay({ currentProfileId, onClose, onOpen }: SearchOverlayProps) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"current" | "all">("current");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const currentRequestId = ++requestId.current;
    if (!query.trim()) {
      setResults([]);
      setSelectedIndex(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      void searchTasks(query, scope === "current" ? currentProfileId : null, currentRequestId)
        .then((response) => {
          if (response.requestId !== requestId.current) return;
          setResults(response.results);
          setSelectedIndex(0);
        })
        .catch((reason: unknown) => {
          if (currentRequestId === requestId.current && import.meta.env.DEV) {
            console.debug("[DEV_PERF] search.error", String(reason));
          }
        })
        .finally(() => {
          if (currentRequestId === requestId.current) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      if (requestId.current === currentRequestId) requestId.current += 1;
    };
  }, [currentProfileId, query, scope]);

  const groups = useMemo(() => {
    const byNote = new Map<string, SearchGroup>();
    for (const hit of results) {
      let group = byNote.get(hit.noteId);
      if (!group) {
        group = {
          noteId: hit.noteId,
          title: hit.noteTitle,
          profileName: hit.profileName,
          profileColor: hit.profileColor,
          hits: [],
        };
        byNote.set(hit.noteId, group);
      }
      group.hits.push(hit);
    }
    return [...byNote.values()];
  }, [results]);
  const flatHits = useMemo(() => groups.flatMap((group) => group.hits), [groups]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((index) => Math.min(flatHits.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      const hit = flatHits[selectedIndex];
      if (hit) {
        event.preventDefault();
        onOpen(hit);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  let visibleIndex = -1;
  return (
    <div
      className="phase2-overlay search-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Search"
    >
      <div className="search-input-wrap">
        <Icon name="search" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search tasks and note titles"
          aria-label="Search tasks and note titles"
          aria-controls="search-results"
          aria-activedescendant={
            flatHits[selectedIndex] ? `search-hit-${selectedIndex}` : undefined
          }
        />
        <button
          className="icon-button"
          type="button"
          aria-label="Close search"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="segmented search-scope" role="group" aria-label="Search scope">
        <button
          type="button"
          className={scope === "current" ? "is-active" : ""}
          aria-pressed={scope === "current"}
          onClick={() => setScope("current")}
        >
          This profile
        </button>
        <button
          type="button"
          className={scope === "all" ? "is-active" : ""}
          aria-pressed={scope === "all"}
          onClick={() => setScope("all")}
        >
          All profiles
        </button>
      </div>
      <div
        className="search-results"
        id="search-results"
        role="listbox"
        aria-label="Search results"
      >
        {loading ? (
          <p className="search-empty" role="status">
            Searching…
          </p>
        ) : null}
        {!loading && query.trim() && results.length === 0 ? (
          <p className="search-empty">Nothing matches “{query.trim()}”.</p>
        ) : null}
        {!query.trim() ? (
          <p className="search-empty">Type to search tasks and note titles.</p>
        ) : null}
        {groups.map((group) => (
          <section className="search-group" key={group.noteId} aria-label={group.title}>
            <h3>
              <span
                className="profile-dot"
                style={{ "--note-accent": group.profileColor } as React.CSSProperties}
              />
              <span className="search-note-title">{group.title || "Untitled note"}</span>
              <span className="search-profile-name">{group.profileName}</span>
            </h3>
            {group.hits.map((hit) => {
              visibleIndex += 1;
              const index = visibleIndex;
              return (
                <button
                  className={`search-result ${selectedIndex === index ? "is-selected" : ""}`}
                  id={`search-hit-${index}`}
                  key={hit.taskId ?? `${hit.noteId}-title`}
                  type="button"
                  role="option"
                  aria-selected={selectedIndex === index}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => onOpen(hit)}
                >
                  <span>
                    {renderHighlightedSnippet(hit.snippet || hit.taskText || "Matching note title")}
                  </span>
                  <span
                    className={`search-result-priority ${hit.taskId ? `priority-${hit.priority}` : ""}`}
                  >
                    {hit.taskId ? priorityName(hit.priority) : "Title"}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
      <footer className="search-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> Move
        </span>
        <span>
          <kbd>Enter</kbd> Open
        </span>
      </footer>
    </div>
  );
}

function renderHighlightedSnippet(snippet: string) {
  const pieces = snippet.split(/(⟦|⟧)/u);
  let highlighted = false;
  return pieces.map((piece, index) => {
    if (piece === "⟦") {
      highlighted = true;
      return null;
    }
    if (piece === "⟧") {
      highlighted = false;
      return null;
    }
    return highlighted ? <mark key={index}>{piece}</mark> : piece;
  });
}

function priorityName(priority: SearchHit["priority"]) {
  return ["", "Low", "Medium", "High"][priority];
}
