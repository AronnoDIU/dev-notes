use rusqlite::{OptionalExtension, Row, Transaction, params};
use tauri::State;
use uuid::Uuid;

use crate::{
    db::{AppError, Database, now_timestamp, record_sync_op},
    models::Profile,
};

fn profile_from_row(row: &Row<'_>) -> rusqlite::Result<Profile> {
    Ok(Profile {
        id: row.get(0)?,
        name: row.get(1)?,
        icon: row.get(2)?,
        color: row.get(3)?,
        position: row.get(4)?,
        is_default: row.get(5)?,
        updated_at: row.get(6)?,
        deleted_at: row.get(7)?,
    })
}

fn validate_profile(name: &str, color: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::Invalid("profile name cannot be empty".into()));
    }
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].chars().all(|value| value.is_ascii_hexdigit())
    {
        return Err(AppError::Invalid(
            "profile color must be a hex color such as #4f46e5".into(),
        ));
    }
    Ok(())
}

pub fn ensure_default_profile(database: &Database) -> Result<(), AppError> {
    let mut connection = database.lock()?;
    let existing: Option<String> = connection
        .query_row(
            "SELECT id FROM profiles WHERE is_default = 1 AND deleted_at IS NULL LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if existing.is_some() {
        return Ok(());
    }

    let transaction = connection.transaction()?;
    let id = Uuid::now_v7().to_string();
    let now = now_timestamp();
    let profile = Profile {
        id: id.clone(),
        name: "Personal".into(),
        icon: "✦".into(),
        color: "#7968f5".into(),
        position: 0,
        is_default: true,
        updated_at: now,
        deleted_at: None,
    };
    insert_profile(&transaction, &profile, "create")?;
    transaction.commit()?;
    Ok(())
}

fn insert_profile(
    transaction: &Transaction<'_>,
    profile: &Profile,
    op: &str,
) -> Result<(), AppError> {
    transaction.execute(
        "INSERT INTO profiles (id, name, icon, color, position, is_default, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)",
        params![profile.id, profile.name, profile.icon, profile.color, profile.position, profile.is_default, profile.updated_at],
    )?;
    record_sync_op(
        transaction,
        "profile",
        &profile.id,
        op,
        profile,
        profile.updated_at,
    )
}

#[tauri::command]
pub async fn list_profiles(database: State<'_, Database>) -> Result<Vec<Profile>, AppError> {
    let connection = database.lock()?;
    let mut statement = connection.prepare_cached(
        "SELECT id, name, icon, color, position, is_default, updated_at, deleted_at FROM profiles WHERE deleted_at IS NULL ORDER BY position ASC, name ASC",
    )?;
    let profiles = statement
        .query_map([], profile_from_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(profiles)
}

#[tauri::command]
pub async fn create_profile(
    database: State<'_, Database>,
    name: String,
    icon: String,
    color: String,
    position: i64,
) -> Result<Profile, AppError> {
    validate_profile(&name, &color)?;
    let mut connection = database.lock()?;
    let transaction = connection.transaction()?;
    let now = now_timestamp();
    let profile = Profile {
        id: Uuid::now_v7().to_string(),
        name: name.trim().to_owned(),
        icon,
        color,
        position,
        is_default: false,
        updated_at: now,
        deleted_at: None,
    };
    insert_profile(&transaction, &profile, "create")?;
    transaction.commit()?;
    Ok(profile)
}

#[tauri::command]
pub async fn update_profile(
    database: State<'_, Database>,
    profile_id: String,
    name: String,
    icon: String,
    color: String,
    position: i64,
) -> Result<Profile, AppError> {
    validate_profile(&name, &color)?;
    let mut connection = database.lock()?;
    let transaction = connection.transaction()?;
    let now = now_timestamp();
    let changed = transaction.execute(
        "UPDATE profiles SET name = ?1, icon = ?2, color = ?3, position = ?4, updated_at = ?5 WHERE id = ?6 AND deleted_at IS NULL",
        params![name.trim(), icon, color, position, now, profile_id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("profile"));
    }
    let profile = transaction.query_row(
        "SELECT id, name, icon, color, position, is_default, updated_at, deleted_at FROM profiles WHERE id = ?1",
        [&profile_id],
        profile_from_row,
    )?;
    record_sync_op(
        &transaction,
        "profile",
        &profile.id,
        "update",
        &profile,
        now,
    )?;
    transaction.commit()?;
    Ok(profile)
}

#[tauri::command]
pub async fn delete_profile(
    database: State<'_, Database>,
    profile_id: String,
) -> Result<(), AppError> {
    let mut connection = database.lock()?;
    let transaction = connection.transaction()?;
    let profile = transaction
        .query_row(
            "SELECT id, name, icon, color, position, is_default, updated_at, deleted_at FROM profiles WHERE id = ?1 AND deleted_at IS NULL",
            [&profile_id],
            profile_from_row,
        )
        .optional()?
        .ok_or(AppError::NotFound("profile"))?;
    if profile.is_default {
        return Err(AppError::Invalid(
            "the default profile cannot be deleted".into(),
        ));
    }
    let note_count: i64 = transaction.query_row(
        "SELECT COUNT(*) FROM notes WHERE profile_id = ?1 AND deleted_at IS NULL",
        [&profile_id],
        |row| row.get(0),
    )?;
    if note_count > 0 {
        return Err(AppError::Invalid(
            "move or delete this profile's notes before deleting it".into(),
        ));
    }
    let now = now_timestamp();
    transaction.execute(
        "UPDATE profiles SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
        params![now, profile_id],
    )?;
    let mut deleted_profile = profile;
    deleted_profile.deleted_at = Some(now);
    deleted_profile.updated_at = now;
    record_sync_op(
        &transaction,
        "profile",
        &profile_id,
        "delete",
        &deleted_profile,
        now,
    )?;
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::db::Database;

    #[test]
    fn default_profile_is_created_once_and_queued() -> Result<(), Box<dyn std::error::Error>> {
        let database = Database::in_memory()?;
        super::ensure_default_profile(&database)?;
        super::ensure_default_profile(&database)?;
        let connection = database.lock()?;
        let count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM profiles WHERE is_default = 1 AND deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;
        let queued: i64 = connection.query_row(
            "SELECT COUNT(*) FROM sync_queue WHERE entity = 'profile'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(count, 1);
        assert_eq!(queued, 1);
        Ok(())
    }
}
