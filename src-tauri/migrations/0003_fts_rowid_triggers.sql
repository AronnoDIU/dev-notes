-- Performance: key FTS rows by the source table's rowid.
--
-- FTS5 cannot index the UNINDEXED task_id/note_id columns, so the Phase 2
-- triggers' `DELETE FROM task_search WHERE task_id = ...` scanned the whole
-- index on every task update (49 scans per Enter in a 1000-task note), and a
-- note title edit re-indexed every task in the note. Rows now share the source
-- rowid (O(log n) delete), the task trigger fires only when indexed inputs
-- change, and title edits no longer touch task_search.
--
-- Note: VACUUM may renumber implicit rowids. Rebuild both FTS tables with the
-- INSERT ... SELECT statements below after any VACUUM.

DROP TRIGGER task_search_insert;
DROP TRIGGER task_search_update;
DROP TRIGGER task_search_delete;
DROP TRIGGER note_search_update;
DROP TRIGGER note_search_insert;
DROP TRIGGER note_search_delete;

DELETE FROM task_search;
INSERT INTO task_search (rowid, task_id, note_id, profile_id, text)
SELECT t.rowid, t.id, n.id, n.profile_id, t.text
FROM tasks t
JOIN notes n ON n.id = t.note_id
JOIN profiles p ON p.id = n.profile_id
WHERE t.deleted_at IS NULL AND n.deleted_at IS NULL AND p.deleted_at IS NULL;

DELETE FROM note_search;
INSERT INTO note_search (rowid, note_id, profile_id, title)
SELECT n.rowid, n.id, n.profile_id, n.title
FROM notes n JOIN profiles p ON p.id = n.profile_id
WHERE n.deleted_at IS NULL AND p.deleted_at IS NULL;

CREATE TRIGGER task_search_insert AFTER INSERT ON tasks
WHEN NEW.deleted_at IS NULL
BEGIN
    INSERT INTO task_search (rowid, task_id, note_id, profile_id, text)
    SELECT NEW.rowid, NEW.id, n.id, n.profile_id, NEW.text
    FROM notes n JOIN profiles p ON p.id = n.profile_id
    WHERE n.id = NEW.note_id AND n.deleted_at IS NULL AND p.deleted_at IS NULL;
END;

CREATE TRIGGER task_search_update AFTER UPDATE OF text, note_id, deleted_at ON tasks
BEGIN
    DELETE FROM task_search WHERE rowid = OLD.rowid;
    INSERT INTO task_search (rowid, task_id, note_id, profile_id, text)
    SELECT NEW.rowid, NEW.id, n.id, n.profile_id, NEW.text
    FROM notes n JOIN profiles p ON p.id = n.profile_id
    WHERE NEW.deleted_at IS NULL AND n.id = NEW.note_id
      AND n.deleted_at IS NULL AND p.deleted_at IS NULL;
END;

CREATE TRIGGER task_search_delete AFTER DELETE ON tasks
BEGIN
    DELETE FROM task_search WHERE rowid = OLD.rowid;
END;

-- Task rows only carry the note's profile and visibility, not its title.
CREATE TRIGGER note_search_scope AFTER UPDATE OF profile_id, deleted_at ON notes
BEGIN
    DELETE FROM task_search
    WHERE rowid IN (SELECT rowid FROM tasks WHERE note_id = OLD.id);
    INSERT INTO task_search (rowid, task_id, note_id, profile_id, text)
    SELECT t.rowid, t.id, NEW.id, NEW.profile_id, t.text
    FROM tasks t JOIN profiles p ON p.id = NEW.profile_id
    WHERE t.note_id = NEW.id AND t.deleted_at IS NULL
      AND NEW.deleted_at IS NULL AND p.deleted_at IS NULL;
END;

CREATE TRIGGER note_search_update AFTER UPDATE OF title, profile_id, deleted_at ON notes
BEGIN
    DELETE FROM note_search WHERE rowid = OLD.rowid;
    INSERT INTO note_search (rowid, note_id, profile_id, title)
    SELECT NEW.rowid, NEW.id, NEW.profile_id, NEW.title
    FROM profiles p
    WHERE NEW.deleted_at IS NULL AND p.id = NEW.profile_id AND p.deleted_at IS NULL;
END;

CREATE TRIGGER note_search_insert AFTER INSERT ON notes
WHEN NEW.deleted_at IS NULL
BEGIN
    INSERT INTO note_search (rowid, note_id, profile_id, title)
    SELECT NEW.rowid, NEW.id, NEW.profile_id, NEW.title
    FROM profiles p WHERE p.id = NEW.profile_id AND p.deleted_at IS NULL;
END;

CREATE TRIGGER note_search_delete AFTER DELETE ON notes
BEGIN
    DELETE FROM task_search
    WHERE rowid IN (SELECT rowid FROM tasks WHERE note_id = OLD.id);
    DELETE FROM note_search WHERE rowid = OLD.rowid;
END;
