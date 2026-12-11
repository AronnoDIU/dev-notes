CREATE INDEX tasks_active_note_priority ON tasks(note_id, priority DESC, position)
    WHERE deleted_at IS NULL;
CREATE INDEX tasks_active_pending_priority ON tasks(priority DESC, note_id)
    WHERE done = 0 AND deleted_at IS NULL;
CREATE INDEX tasks_active_note_updated ON tasks(note_id, updated_at DESC)
    WHERE deleted_at IS NULL;
CREATE INDEX notes_active_profile_updated ON notes(profile_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE suggestion_terms (
    term TEXT PRIMARY KEY NOT NULL,
    frequency INTEGER NOT NULL CHECK (frequency > 0),
    updated_at INTEGER NOT NULL
);

CREATE TABLE suggestion_bigrams (
    previous_word TEXT NOT NULL,
    word TEXT NOT NULL,
    frequency INTEGER NOT NULL CHECK (frequency > 0),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (previous_word, word)
);

CREATE TABLE suggestion_document_terms (
    document_id TEXT NOT NULL,
    term TEXT NOT NULL,
    frequency INTEGER NOT NULL CHECK (frequency > 0),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (document_id, term)
);

CREATE TABLE suggestion_document_bigrams (
    document_id TEXT NOT NULL,
    previous_word TEXT NOT NULL,
    word TEXT NOT NULL,
    frequency INTEGER NOT NULL CHECK (frequency > 0),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (document_id, previous_word, word)
);

CREATE INDEX suggestion_document_terms_document ON suggestion_document_terms(document_id);
CREATE INDEX suggestion_document_terms_term ON suggestion_document_terms(term, updated_at DESC);
CREATE INDEX suggestion_document_bigrams_document ON suggestion_document_bigrams(document_id);
CREATE INDEX suggestion_document_bigrams_pair ON suggestion_document_bigrams(previous_word, word, updated_at DESC);

CREATE TABLE suggestion_dismissals (
    word TEXT PRIMARY KEY NOT NULL,
    dismiss_count INTEGER NOT NULL DEFAULT 0 CHECK (dismiss_count >= 0)
);

CREATE TABLE user_dictionary (
    word TEXT PRIMARY KEY NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);
CREATE INDEX user_dictionary_active_word ON user_dictionary(word) WHERE deleted_at IS NULL;

CREATE VIRTUAL TABLE task_search USING fts5(
    task_id UNINDEXED,
    note_id UNINDEXED,
    profile_id UNINDEXED,
    text,
    tokenize = 'unicode61'
);

INSERT INTO task_search (task_id, note_id, profile_id, text)
SELECT t.id, n.id, n.profile_id, t.text
FROM tasks t
JOIN notes n ON n.id = t.note_id
JOIN profiles p ON p.id = n.profile_id
WHERE t.deleted_at IS NULL AND n.deleted_at IS NULL AND p.deleted_at IS NULL;

CREATE VIRTUAL TABLE note_search USING fts5(
    note_id UNINDEXED,
    profile_id UNINDEXED,
    title,
    tokenize = 'unicode61'
);

INSERT INTO note_search (note_id, profile_id, title)
SELECT n.id, n.profile_id, n.title
FROM notes n JOIN profiles p ON p.id = n.profile_id
WHERE n.deleted_at IS NULL AND p.deleted_at IS NULL;

CREATE TRIGGER task_search_insert AFTER INSERT ON tasks
WHEN NEW.deleted_at IS NULL
BEGIN
    INSERT INTO task_search (task_id, note_id, profile_id, text)
    SELECT NEW.id, n.id, n.profile_id, NEW.text
    FROM notes n JOIN profiles p ON p.id = n.profile_id
    WHERE n.id = NEW.note_id AND n.deleted_at IS NULL AND p.deleted_at IS NULL;
END;

CREATE TRIGGER task_search_update AFTER UPDATE ON tasks
BEGIN
    DELETE FROM task_search WHERE task_id = OLD.id;
    INSERT INTO task_search (task_id, note_id, profile_id, text)
    SELECT NEW.id, n.id, n.profile_id, NEW.text
    FROM notes n JOIN profiles p ON p.id = n.profile_id
    WHERE NEW.deleted_at IS NULL AND n.id = NEW.note_id
      AND n.deleted_at IS NULL AND p.deleted_at IS NULL;
END;

CREATE TRIGGER task_search_delete AFTER DELETE ON tasks
BEGIN
    DELETE FROM task_search WHERE task_id = OLD.id;
END;

CREATE TRIGGER note_search_update AFTER UPDATE OF title, profile_id, deleted_at ON notes
BEGIN
    DELETE FROM task_search WHERE note_id = OLD.id;
    INSERT INTO task_search (task_id, note_id, profile_id, text)
    SELECT t.id, NEW.id, NEW.profile_id, t.text
    FROM tasks t JOIN profiles p ON p.id = NEW.profile_id
    WHERE t.note_id = NEW.id AND t.deleted_at IS NULL
      AND NEW.deleted_at IS NULL AND p.deleted_at IS NULL;
    DELETE FROM note_search WHERE note_id = OLD.id;
    INSERT INTO note_search (note_id, profile_id, title)
    SELECT NEW.id, NEW.profile_id, NEW.title
    FROM profiles p
    WHERE NEW.deleted_at IS NULL AND p.id = NEW.profile_id AND p.deleted_at IS NULL;
END;

CREATE TRIGGER note_search_insert AFTER INSERT ON notes
WHEN NEW.deleted_at IS NULL
BEGIN
    INSERT INTO note_search (note_id, profile_id, title)
    SELECT NEW.id, NEW.profile_id, NEW.title
    FROM profiles p WHERE p.id = NEW.profile_id AND p.deleted_at IS NULL;
END;

CREATE TRIGGER note_search_delete AFTER DELETE ON notes
BEGIN
    DELETE FROM task_search WHERE note_id = OLD.id;
    DELETE FROM note_search WHERE note_id = OLD.id;
END;

INSERT OR IGNORE INTO settings (key, value) VALUES
    ('suggestions_enabled', 'true'),
    ('suggestions_min_prefix', '2'),
    ('suggestion_index_v1', '0'),
    ('spellcheck_enabled', 'true'),
    ('spellcheck_language', 'en_US'),
    ('all_view_filters', '{"priority":"any","status":"pending","profile_ids":[],"sort":"priority"}');