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

    fn migrate(connection: &mut Connection) -> Result<(), AppError> {
        const MIGRATIONS: &[&str] = &[
            include_str!("../migrations/0001_init.sql"),
            include_str!("../migrations/0002_phase_2.sql"),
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

    #[test]
    fn first_migration_creates_the_expected_schema() -> Result<(), Box<dyn std::error::Error>> {
        let database = Database::in_memory()?;
        let connection = database.lock()?;
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version, 2);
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
