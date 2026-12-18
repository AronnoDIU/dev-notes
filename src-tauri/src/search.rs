use std::{collections::HashMap, time::Instant};

use rusqlite::{Connection, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::{
    db::{AppError, run_blocking},
    models::{Note, Task},
};

const MAX_QUERY_CHARS: usize = 256;
const MAX_QUERY_TERMS: usize = 12;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub task_id: Option<String>,
    pub note_id: String,
    pub note_title: String,
    pub task_text: String,
    pub done: bool,
    pub priority: i32,
    pub position: i64,
    pub updated_at: i64,
    pub profile_id: String,
    pub profile_name: String,
    pub profile_color: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub request_id: u64,
    pub results: Vec<SearchHit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AllViewFilters {
    pub priority: String,
    pub status: String,
    pub profile_ids: Vec<String>,
    pub sort: String,
}

impl Default for AllViewFilters {
    fn default() -> Self {
        Self {
            priority: "any".to_string(),
            status: "pending".to_string(),
            profile_ids: Vec::new(),
            sort: "priority".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AllViewNote {
    pub note: Note,
    pub profile_name: String,
    pub profile_color: String,
}

pub fn sanitize_fts_query(input: &str) -> Option<String> {
    let bounded: String = input.chars().take(MAX_QUERY_CHARS).collect();
    let mut terms = Vec::new();
    let mut current = String::new();
    for character in bounded.chars().chain(std::iter::once(' ')) {
        if character.is_alphanumeric() {
            if current.chars().count() < 64 {
                current.extend(character.to_lowercase());
            }
        } else if !current.is_empty() {
            terms.push(std::mem::take(&mut current));
            if terms.len() >= MAX_QUERY_TERMS {
                break;
            }
        }
    }
    if terms.is_empty() {
        return None;
    }
    let last = terms.len() - 1;
    Some(
        terms
            .into_iter()
            .enumerate()
            .map(|(index, term)| {
                let prefix = if index == last { "*" } else { "" };
                format!("\"{term}\"{prefix}")
            })
            .collect::<Vec<_>>()
            .join(" AND "),
    )
}

fn search_connection(
    connection: &Connection,
    query: &str,
    profile_id: Option<&str>,
) -> Result<Vec<SearchHit>, AppError> {
    let mut statement = connection.prepare_cached(
        "WITH matches AS (
           SELECT t.id AS task_id, n.id AS note_id, n.title AS note_title, t.text AS task_text,
                  t.done, t.priority, t.position, t.updated_at, p.id AS profile_id,
                  p.name AS profile_name, p.color AS profile_color,
                  snippet(task_search, 3, '⟦', '⟧', '…', 12) AS snippet,
                  bm25(task_search, 0, 0, 0, 1.0) AS rank
           FROM task_search
           JOIN tasks t ON t.id = task_search.task_id
           JOIN notes n ON n.id = t.note_id
           JOIN profiles p ON p.id = n.profile_id
           WHERE task_search MATCH ?1 AND t.deleted_at IS NULL
             AND n.deleted_at IS NULL AND p.deleted_at IS NULL
             AND (?2 IS NULL OR n.profile_id = ?2)
           UNION ALL
           SELECT NULL AS task_id, n.id AS note_id, n.title AS note_title, '' AS task_text,
                  0 AS done, 0 AS priority, 0 AS position, n.updated_at, p.id AS profile_id,
                  p.name AS profile_name, p.color AS profile_color,
                  snippet(note_search, 2, '⟦', '⟧', '…', 12) AS snippet,
                  bm25(note_search, 0, 0, 2.0) AS rank
           FROM note_search
           JOIN notes n ON n.id = note_search.note_id
           JOIN profiles p ON p.id = n.profile_id
           WHERE note_search MATCH ?1 AND n.deleted_at IS NULL AND p.deleted_at IS NULL
             AND (?2 IS NULL OR n.profile_id = ?2)
         )
         SELECT task_id, note_id, note_title, task_text, done, priority, position, updated_at,
                profile_id, profile_name, profile_color, snippet
         FROM matches ORDER BY rank, updated_at DESC LIMIT 50",
    )?;
    let results = statement
        .query_map(params![query, profile_id], |row| {
            Ok(SearchHit {
                task_id: row.get(0)?,
                note_id: row.get(1)?,
                note_title: row.get(2)?,
                task_text: row.get(3)?,
                done: row.get(4)?,
                priority: row.get(5)?,
                position: row.get(6)?,
                updated_at: row.get(7)?,
                profile_id: row.get(8)?,
                profile_name: row.get(9)?,
                profile_color: row.get(10)?,
                snippet: row.get(11)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(results)
}

#[tauri::command]
pub async fn search_tasks(
    app: AppHandle,
    query: String,
    profile_id: Option<String>,
    request_id: u64,
) -> Result<SearchResponse, String> {
    let Some(sanitized) = sanitize_fts_query(&query) else {
        return Ok(SearchResponse {
            request_id,
            results: Vec::new(),
        });
    };
    run_blocking(app, move |database| {
        let _started = Instant::now();
        let connection = database.lock()?;
        let results = search_connection(&connection, &sanitized, profile_id.as_deref())?;
        #[cfg(debug_assertions)]
        eprintln!(
            "DEV_PERF search.query chars={} results={} elapsed_us={}",
            query.chars().count(),
            results.len(),
            _started.elapsed().as_micros()
        );
        Ok(SearchResponse {
            request_id,
            results,
        })
    })
    .await
    .map_err(|error| error.to_string())
}

fn validate_filters(filters: &AllViewFilters) -> Result<(), AppError> {
    if !["any", "high", "medium", "low", "none"].contains(&filters.priority.as_str()) {
        return Err(AppError::Invalid("unsupported priority filter".to_string()));
    }
    if !["pending", "done", "all"].contains(&filters.status.as_str()) {
        return Err(AppError::Invalid("unsupported status filter".to_string()));
    }
    if !["priority", "updated"].contains(&filters.sort.as_str()) {
        return Err(AppError::Invalid("unsupported All-view sort".to_string()));
    }
    if filters.profile_ids.len() > 50
        || filters
            .profile_ids
            .iter()
            .any(|id| id.is_empty() || id.len() > 128)
    {
        return Err(AppError::Invalid("invalid profile filter list".to_string()));
    }
    Ok(())
}

fn filter_sql(filters: &AllViewFilters, note_id: Option<&str>) -> (String, Vec<Value>) {
    let mut clauses = vec!["t.deleted_at IS NULL".to_string()];
    let mut values = Vec::new();
    if let Some(note_id) = note_id {
        clauses.push("t.note_id = ?".to_string());
        values.push(Value::Text(note_id.to_string()));
    }
    if let Some(priority) = match filters.priority.as_str() {
        "high" => Some(3),
        "medium" => Some(2),
        "low" => Some(1),
        "none" => Some(0),
        _ => None,
    } {
        clauses.push("t.priority = ?".to_string());
        values.push(Value::Integer(priority));
    }
    match filters.status.as_str() {
        "pending" => clauses.push("t.done = 0".to_string()),
        "done" => clauses.push("t.done = 1".to_string()),
        _ => {}
    }
    if !filters.profile_ids.is_empty() {
        let placeholders = std::iter::repeat_n("?", filters.profile_ids.len())
            .collect::<Vec<_>>()
            .join(", ");
        clauses.push(format!("n.profile_id IN ({placeholders})"));
        values.extend(filters.profile_ids.iter().cloned().map(Value::Text));
    }
    (clauses.join(" AND "), values)
}

#[tauri::command]
pub async fn list_all_view_notes(
    app: AppHandle,
    filters: AllViewFilters,
) -> Result<Vec<AllViewNote>, String> {
    validate_filters(&filters).map_err(|error| error.to_string())?;
    run_blocking(app, move |database| {
        let _started = Instant::now();
        let connection = database.lock()?;
        let (conditions, values) = filter_sql(&filters, None);
        let order = if filters.sort == "updated" {
            "matching_tasks.updated_at DESC, n.updated_at DESC"
        } else {
            "matching_tasks.priority DESC, n.updated_at DESC"
        };
        let query = format!(
            "WITH matching_tasks AS ( \
             SELECT t.note_id, MAX(t.priority) AS priority, MAX(t.updated_at) AS updated_at \
             FROM tasks t JOIN notes n ON n.id = t.note_id WHERE {conditions} GROUP BY t.note_id \
             ) \
             SELECT n.id, n.profile_id, n.title, n.created_at, n.updated_at, n.deleted_at, p.name, p.color \
             FROM notes n JOIN profiles p ON p.id = n.profile_id \
             JOIN matching_tasks ON matching_tasks.note_id = n.id \
             WHERE n.deleted_at IS NULL AND p.deleted_at IS NULL \
             ORDER BY {order}"
        );
        let mut statement = connection.prepare_cached(&query)?;
        let rows = statement.query_map(params_from_iter(values.iter()), |row| {
            Ok(AllViewNote {
                note: Note {
                    id: row.get(0)?,
                    profile_id: row.get(1)?,
                    title: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                    deleted_at: row.get(5)?,
                },
                profile_name: row.get(6)?,
                profile_color: row.get(7)?,
            })
        })?;
        let notes = rows.collect::<Result<Vec<_>, _>>()?;
        #[cfg(debug_assertions)]
        eprintln!(
            "DEV_PERF all_view.notes count={} elapsed_us={}",
            notes.len(),
            _started.elapsed().as_micros()
        );
        Ok(notes)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_all_view_tasks(
    app: AppHandle,
    note_id: String,
    filters: AllViewFilters,
) -> Result<Vec<Task>, String> {
    validate_filters(&filters).map_err(|error| error.to_string())?;
    run_blocking(app, move |database| {
        let _started = Instant::now();
        let connection = database.lock()?;
        let (conditions, values) = filter_sql(&filters, Some(&note_id));
        let order = if filters.sort == "updated" {
            "t.updated_at DESC, t.position ASC"
        } else {
            "t.done ASC, t.priority DESC, t.position ASC"
        };
        let query = format!(
            "SELECT t.id, t.note_id, t.text, t.done, t.done_at, t.priority, t.position, t.updated_at, t.deleted_at \
             FROM tasks t JOIN notes n ON n.id = t.note_id JOIN profiles p ON p.id = n.profile_id \
             WHERE {conditions} AND n.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY {order}"
        );
        let mut statement = connection.prepare_cached(&query)?;
        let rows = statement.query_map(params_from_iter(values.iter()), |row| {
            Ok(Task {
                id: row.get(0)?,
                note_id: row.get(1)?,
                text: row.get(2)?,
                done: row.get(3)?,
                done_at: row.get(4)?,
                priority: row.get(5)?,
                position: row.get(6)?,
                updated_at: row.get(7)?,
                deleted_at: row.get(8)?,
            })
        })?;
        let tasks = rows.collect::<Result<Vec<_>, _>>()?;
        #[cfg(debug_assertions)]
        eprintln!(
            "DEV_PERF all_view.tasks count={} elapsed_us={}",
            tasks.len(),
            _started.elapsed().as_micros()
        );
        Ok(tasks)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn get_all_view_filters(app: AppHandle) -> Result<AllViewFilters, String> {
    run_blocking(app, |database| {
        let stored = database.setting("all_view_filters")?;
        let filters = stored
            .and_then(|value| serde_json::from_str::<AllViewFilters>(&value).ok())
            .unwrap_or_default();
        validate_filters(&filters)?;
        Ok(filters)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_all_view_filters(
    app: AppHandle,
    filters: AllViewFilters,
) -> Result<AllViewFilters, String> {
    validate_filters(&filters).map_err(|error| error.to_string())?;
    run_blocking(app, move |database| {
        let serialized = serde_json::to_string(&filters)?;
        database.save_setting("all_view_filters", &serialized)?;
        Ok(filters)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn get_profile_pending_high_counts(
    app: AppHandle,
) -> Result<HashMap<String, u64>, String> {
    run_blocking(app, |database| {
        let connection = database.lock()?;
        let mut statement = connection.prepare_cached(
            "SELECT n.profile_id, COUNT(*) FROM tasks t JOIN notes n ON n.id = t.note_id \
             JOIN profiles p ON p.id = n.profile_id \
             WHERE t.priority = 3 AND t.done = 0 AND t.deleted_at IS NULL \
             AND n.deleted_at IS NULL AND p.deleted_at IS NULL GROUP BY n.profile_id",
        )?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<Result<HashMap<String, u64>, _>>()?)
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;

    #[test]
    fn query_sanitizer_handles_empty_input_special_characters_and_long_text() {
        assert_eq!(sanitize_fts_query("  \n *** "), None);
        assert_eq!(
            sanitize_fts_query("deploy OR \"* (rollback)"),
            Some("\"deploy\" AND \"or\" AND \"rollback\"*".to_string())
        );
        let long = "a".repeat(10_000);
        let sanitized = sanitize_fts_query(&long).expect("long query remains bounded");
        assert!(sanitized.len() <= 67);
        assert!(sanitized.ends_with("*"));
    }

    fn task_hits(
        connection: &rusqlite::Connection,
        query: &str,
        profile: Option<&str>,
    ) -> Vec<String> {
        let sanitized = sanitize_fts_query(query).expect("query");
        let mut ids: Vec<String> = search_connection(connection, &sanitized, profile)
            .expect("search")
            .into_iter()
            .filter_map(|hit| hit.task_id)
            .collect();
        ids.sort();
        ids
    }

    #[test]
    fn fts_index_follows_task_and_note_changes() {
        let database = Database::in_memory().expect("database should migrate");
        let connection = database.lock().expect("database lock");
        connection
            .execute_batch(
                "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) VALUES ('p','P','P','#1',0,1,1),('q','Q','Q','#2',1,0,1);
                 INSERT INTO notes(id,profile_id,title,created_at,updated_at) VALUES ('n','p','Plan',1,1);
                 INSERT INTO tasks(id,note_id,text,done,priority,position,updated_at) VALUES
                   ('a','n','alpha rollout',0,0,0,1),('b','n','beta rollout',0,0,1,1);",
            )
            .expect("seed");
        assert_eq!(task_hits(&connection, "rollout", None), ["a", "b"]);
        // Position/priority/done changes keep the index intact.
        connection
            .execute_batch(
                "UPDATE tasks SET position = position + 5, priority = 3, done = 1 WHERE id = 'a';",
            )
            .expect("reorder");
        assert_eq!(task_hits(&connection, "rollout", None), ["a", "b"]);
        // Text changes re-index only that task.
        connection
            .execute_batch("UPDATE tasks SET text = 'gamma launch' WHERE id = 'a';")
            .expect("edit");
        assert_eq!(task_hits(&connection, "rollout", None), ["b"]);
        assert_eq!(task_hits(&connection, "gamma", None), ["a"]);
        // A title edit leaves task rows alone; moving the note re-scopes them.
        connection
            .execute_batch("UPDATE notes SET title = 'Renamed' WHERE id = 'n';")
            .expect("rename");
        assert_eq!(task_hits(&connection, "rollout", Some("p")), ["b"]);
        connection
            .execute_batch("UPDATE notes SET profile_id = 'q' WHERE id = 'n';")
            .expect("move");
        assert!(task_hits(&connection, "rollout", Some("p")).is_empty());
        assert_eq!(task_hits(&connection, "rollout", Some("q")), ["b"]);
        // Soft and hard deletes drop rows.
        connection
            .execute_batch("UPDATE tasks SET deleted_at = 2 WHERE id = 'b';")
            .expect("soft delete");
        assert!(task_hits(&connection, "rollout", None).is_empty());
        connection
            .execute_batch("DELETE FROM tasks WHERE id = 'a';")
            .expect("hard delete");
        assert!(task_hits(&connection, "gamma", None).is_empty());
    }

    #[test]
    fn task_fts_triggers_key_by_rowid_and_skip_non_text_updates() {
        let database = Database::in_memory().expect("database should migrate");
        let connection = database.lock().expect("database lock");
        let trigger = |name: &str| -> String {
            connection
                .query_row(
                    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?1",
                    [name],
                    |row| row.get(0),
                )
                .expect("trigger exists")
        };
        let update = trigger("task_search_update");
        assert!(
            update.contains("UPDATE OF text, note_id, deleted_at"),
            "{update}"
        );
        for name in [
            "task_search_update",
            "task_search_delete",
            "note_search_update",
        ] {
            let sql = trigger(name);
            // FTS5 cannot index task_id/note_id: deleting by them scans the table.
            assert!(!sql.contains("WHERE task_id ="), "{name}: {sql}");
            assert!(
                !sql.contains("task_search WHERE note_id ="),
                "{name}: {sql}"
            );
        }
    }

    #[test]
    fn fts_search_finds_active_tasks_and_excludes_soft_deleted_tasks() {
        let database = Database::in_memory().expect("database should migrate");
        let connection = database.lock().expect("database lock");
        connection
            .execute(
                "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) VALUES ('p','Personal','P','#123',0,1,1)",
                [],
            )
            .expect("profile insert");
        connection
            .execute(
                "INSERT INTO notes(id,profile_id,title,created_at,updated_at) VALUES ('n','p','Deployment notes',1,1)",
                [],
            )
            .expect("note insert");
        connection
            .execute(
                "INSERT INTO tasks(id,note_id,text,done,priority,position,updated_at) VALUES ('t','n','Rollback the service',0,3,0,1)",
                [],
            )
            .expect("task insert");
        let sanitized = sanitize_fts_query("deploy").expect("query");
        assert_eq!(
            search_connection(&connection, &sanitized, None)
                .expect("search")
                .len(),
            1
        );
        let rollback = sanitize_fts_query("rollback").expect("query");
        assert!(
            search_connection(&connection, &rollback, None)
                .expect("highlighted search")
                .first()
                .is_some_and(|hit| hit.snippet.contains("⟦Rollback⟧"))
        );
        connection
            .execute("UPDATE tasks SET deleted_at=2 WHERE id='t'", [])
            .expect("soft delete");
        assert!(
            search_connection(&connection, &rollback, None)
                .expect("search")
                .is_empty()
        );
        assert_eq!(
            search_connection(&connection, &sanitized, None)
                .expect("active note title remains searchable")
                .len(),
            1
        );
        connection
            .execute("UPDATE notes SET deleted_at=3 WHERE id='n'", [])
            .expect("soft-delete note");
        assert!(
            search_connection(&connection, &sanitized, None)
                .expect("deleted note title search")
                .is_empty()
        );
    }

    #[test]
    fn fts_search_finds_note_titles_without_any_tasks() {
        let database = Database::in_memory().expect("database should migrate");
        let connection = database.lock().expect("database lock");
        connection
            .execute(
                "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) VALUES ('p','Personal','P','#123',0,1,1)",
                [],
            )
            .expect("profile insert");
        connection
            .execute(
                "INSERT INTO notes(id,profile_id,title,created_at,updated_at) VALUES ('empty','p','Blank deployment plan',1,1)",
                [],
            )
            .expect("empty note insert");
        let query = sanitize_fts_query("deployment").expect("query");
        let hits = search_connection(&connection, &query, None).expect("title search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].note_id, "empty");
        assert_eq!(hits[0].task_id, None);
        connection
            .execute("UPDATE notes SET title='Release plan' WHERE id='empty'", [])
            .expect("title update");
        let updated = sanitize_fts_query("release").expect("query");
        assert_eq!(
            search_connection(&connection, &updated, None).expect("updated title search")[0]
                .note_title,
            "Release plan"
        );
    }

    #[test]
    fn fts_migration_backfills_active_rows_from_the_previous_schema() {
        let connection = Connection::open_in_memory().expect("sqlite connection");
        connection
            .execute_batch(include_str!("../migrations/0001_init.sql"))
            .expect("phase one schema");
        connection
            .execute(
                "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) VALUES ('p','Personal','P','#123',0,1,1)",
                [],
            )
            .expect("profile insert");
        connection
            .execute(
                "INSERT INTO notes(id,profile_id,title,created_at,updated_at) VALUES ('n','p','Deployment notes',1,1)",
                [],
            )
            .expect("note insert");
        connection
            .execute(
                "INSERT INTO tasks(id,note_id,text,done,priority,position,updated_at,deleted_at) VALUES \
                 ('active','n','Rollback active service',0,0,0,1,NULL), \
                 ('deleted','n','Rollback deleted service',0,0,1,1,2)",
                [],
            )
            .expect("legacy tasks insert");
        connection
            .execute_batch(include_str!("../migrations/0002_phase_2.sql"))
            .expect("phase two migration");

        let rollback = sanitize_fts_query("rollback").expect("query");
        let hits = search_connection(&connection, &rollback, None).expect("backfilled search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].task_id.as_deref(), Some("active"));
        let title = sanitize_fts_query("deployment").expect("title query");
        let title_hits = search_connection(&connection, &title, None).expect("backfilled title");
        assert_eq!(title_hits.len(), 1);
        assert_eq!(title_hits[0].task_id, None);
    }

    #[test]
    fn profile_and_status_filters_are_bound_parameters() {
        let filters = AllViewFilters {
            priority: "high".to_string(),
            status: "pending".to_string(),
            profile_ids: vec!["p1".to_string(), "p2".to_string()],
            sort: "priority".to_string(),
        };
        let (sql, values) = filter_sql(&filters, Some("note"));
        assert!(sql.contains("t.priority = ?"));
        assert!(sql.contains("t.done = 0"));
        assert!(sql.contains("n.profile_id IN (?, ?)"));
        assert_eq!(values.len(), 4);
    }
}
