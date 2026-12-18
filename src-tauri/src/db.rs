use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, Transaction};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("{0} was not found")]
    NotFound(&'static str),
    #[error("database lock is unavailable")]
    LockUnavailable,
    #[error("background operation failed: {0}")]
    BackgroundTask(String),
    #[error("unsupported database version {0}")]
    UnsupportedDatabaseVersion(i64),
}

pub async fn run_blocking<T, F>(app: AppHandle, operation: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&Database) -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let database = app.state::<Database>();
        operation(database.inner())
    })
    .await
    .map_err(|error| AppError::BackgroundTask(error.to_string()))?
}

impl serde::Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub struct Database {
    connection: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        let mut connection = Connection::open(path)?;
        Self::configure(&connection)?;
        Self::migrate(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    #[cfg(test)]
    pub fn in_memory() -> Result<Self, AppError> {
        let mut connection = Connection::open_in_memory()?;
        Self::migrate(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Connection>, AppError> {
        self.connection
            .lock()
            .map_err(|_| AppError::LockUnavailable)
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>, AppError> {
        use rusqlite::OptionalExtension;

        self.lock()?
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(AppError::from)
    }

    pub fn save_setting(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.lock()?.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )?;
        Ok(())
    }

    /// Connection tuning for a single-writer desktop database (measured in
    /// docs/perf-notes.md, Stage 1): WAL avoids rewriting the main file on
    /// every commit, synchronous=NORMAL is durable across application crashes
    /// in WAL mode (only an OS crash/power loss can drop the last commits), and
    /// the statement cache makes `prepare_cached` on hot paths free.
    fn configure(connection: &Connection) -> Result<(), AppError> {
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.pragma_update(None, "cache_size", -8000)?; // 8 MiB page cache.
        connection.pragma_update(None, "temp_store", "MEMORY")?;
        connection.set_prepared_statement_cache_capacity(64);
        Ok(())
    }

    fn migrate(connection: &mut Connection) -> Result<(), AppError> {
        const MIGRATIONS: &[&str] = &[
            include_str!("../migrations/0001_init.sql"),
            include_str!("../migrations/0002_phase_2.sql"),
            include_str!("../migrations/0003_fts_rowid_triggers.sql"),
        ];
        connection.pragma_update(None, "foreign_keys", "ON")?;
        let current_version: i64 =
            connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if current_version > MIGRATIONS.len() as i64 {
            return Err(AppError::UnsupportedDatabaseVersion(current_version));
        }

        for (index, migration) in MIGRATIONS.iter().enumerate() {
            let version = index as i64 + 1;
            if version <= current_version {
                continue;
            }
            let transaction = connection.transaction()?;
            transaction.execute_batch(migration)?;
            transaction.pragma_update(None, "user_version", version)?;
            transaction.commit()?;
        }
        Ok(())
    }
}

pub fn now_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or_default()
}

pub fn record_sync_op<T: Serialize>(
    transaction: &Transaction<'_>,
    entity: &str,
    entity_id: &str,
    operation: &str,
    payload: &T,
    created_at: i64,
) -> Result<(), AppError> {
    transaction.execute(
        "INSERT INTO sync_queue (op_id, entity, entity_id, op, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (
            Uuid::now_v7().to_string(),
            entity,
            entity_id,
            operation,
            serde_json::to_string(payload)?,
            created_at,
        ),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::Database;

    /// Hot-path queries must use indexes: no full scan of `tasks` or `notes`.
    #[test]
    fn hot_queries_use_indexes() -> Result<(), Box<dyn std::error::Error>> {
        let database = Database::in_memory()?;
        let connection = database.lock()?;
        connection.execute_batch("ANALYZE;")?;
        let hot_queries = [
            (
                "list_tasks",
                "SELECT id FROM tasks WHERE note_id = 'x' AND deleted_at IS NULL ORDER BY done ASC, priority DESC, position ASC",
            ),
            (
                "list_notes",
                "SELECT id FROM notes WHERE profile_id = 'x' AND deleted_at IS NULL ORDER BY updated_at DESC",
            ),
            (
                "badges",
                "SELECT n.profile_id, COUNT(*) FROM tasks t JOIN notes n ON n.id = t.note_id JOIN profiles p ON p.id = n.profile_id WHERE t.priority = 3 AND t.done = 0 AND t.deleted_at IS NULL AND n.deleted_at IS NULL AND p.deleted_at IS NULL GROUP BY n.profile_id",
            ),
            (
                "insert_task shift",
                "UPDATE tasks SET position = position + 1 WHERE note_id = 'x' AND priority = 3 AND done = 0 AND deleted_at IS NULL AND position >= 4",
            ),
            (
                "update_task",
                "SELECT done_at FROM tasks WHERE id = 'x' AND deleted_at IS NULL",
            ),
            (
                "all_view tasks",
                "SELECT id FROM tasks WHERE note_id = 'x' AND deleted_at IS NULL ORDER BY updated_at DESC",
            ),
        ];
        for (name, query) in hot_queries {
            let mut statement = connection.prepare(&format!("EXPLAIN QUERY PLAN {query}"))?;
            let plan = statement
                .query_map([], |row| row.get::<_, String>(3))?
                .collect::<Result<Vec<_>, _>>()?
                .join(" | ");
            for table in ["tasks", "notes"] {
                for alias in [format!("SCAN {table}"), format!("SCAN {} ", &table[..1])] {
                    let full_scan = plan.split(" | ").any(|step| {
                        (step == alias.trim() || step.starts_with(&alias))
                            && !step.contains("USING")
                    });
                    assert!(!full_scan, "{name} scans {table}: {plan}");
                }
            }
            println!("{name}: {plan}");
        }
        Ok(())
    }

    /// `cargo test --release -- --ignored --nocapture write_benchmark`
    #[test]
    #[ignore = "benchmark"]
    fn write_benchmark() -> Result<(), Box<dyn std::error::Error>> {
        fn run(tuned: bool) -> Result<std::time::Duration, Box<dyn std::error::Error>> {
            let directory = std::env::temp_dir()
                .join(format!("dev-notes-bench-{tuned}-{}", std::process::id()));
            std::fs::create_dir_all(&directory)?;
            let path = directory.join("bench.sqlite3");
            let _ = std::fs::remove_file(&path);
            let mut connection = rusqlite::Connection::open(&path)?;
            if tuned {
                Database::configure(&connection)?;
            }
            Database::migrate(&mut connection)?;
            connection.execute_batch(
                "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) VALUES ('p','P','P','#123',0,1,1);
                 INSERT INTO notes(id,profile_id,title,created_at,updated_at) VALUES ('n','p','N',1,1);",
            )?;
            for index in 0..200 {
                connection.execute(
                    "INSERT INTO tasks(id,note_id,text,done,priority,position,updated_at) VALUES (?1,'n','review the deploy checklist',0,0,?2,1)",
                    (format!("t{index}"), index),
                )?;
            }
            let started = std::time::Instant::now();
            for index in 0..2000 {
                let transaction = connection.transaction()?;
                transaction.execute(
                    "UPDATE tasks SET text = ?1, updated_at = ?2 WHERE id = ?3",
                    (
                        format!("edited text {index}"),
                        index,
                        format!("t{}", index % 200),
                    ),
                )?;
                transaction.execute(
                    "INSERT INTO sync_queue (op_id, entity, entity_id, op, payload, created_at) VALUES (?1,'task','t','update','{}',1)",
                    [format!("op{index}")],
                )?;
                transaction.commit()?;
            }
            let elapsed = started.elapsed();
            drop(connection);
            let _ = std::fs::remove_dir_all(&directory);
            Ok(elapsed)
        }
        let default = run(false)?;
        let tuned = run(true)?;
        println!(
            "2000 task-update transactions: default {:.1} ms ({:.0} us/tx), WAL+NORMAL {:.1} ms ({:.0} us/tx)",
            default.as_secs_f64() * 1e3,
            default.as_secs_f64() * 1e6 / 2000.0,
            tuned.as_secs_f64() * 1e3,
            tuned.as_secs_f64() * 1e6 / 2000.0,
        );
        Ok(())
    }

    #[test]
    fn first_migration_creates_the_expected_schema() -> Result<(), Box<dyn std::error::Error>> {
        let database = Database::in_memory()?;
        let connection = database.lock()?;
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version, 3);
        let foreign_keys_enabled: bool =
            connection.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert!(foreign_keys_enabled);

        for table in [
            "profiles",
            "notes",
            "tasks",
            "sync_queue",
            "settings",
            "suggestion_terms",
            "suggestion_bigrams",
            "user_dictionary",
            "task_search",
            "note_search",
        ] {
            let exists: bool = connection.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                [table],
                |row| row.get(0),
            )?;
            assert!(exists, "missing table {table}");
        }
        Ok(())
    }
}
