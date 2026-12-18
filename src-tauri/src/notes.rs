use rusqlite::{Row, params};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use crate::{
    db::{AppError, now_timestamp, record_sync_op, run_blocking},
    models::Note,
    suggest::{self, SuggestionState},
    tasks::soft_delete_for_note,
};

fn note_from_row(row: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        profile_id: row.get(1)?,
        title: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
        deleted_at: row.get(5)?,
    })
}

#[tauri::command]
pub async fn list_notes(app: AppHandle, profile_id: Option<String>) -> Result<Vec<Note>, AppError> {
    run_blocking(app, move |database| {
        let connection = database.lock()?;
        let mut statement = connection.prepare_cached(
            "SELECT n.id, n.profile_id, n.title, n.created_at, n.updated_at, n.deleted_at
             FROM notes n JOIN profiles p ON p.id = n.profile_id
             WHERE n.deleted_at IS NULL AND p.deleted_at IS NULL AND (?1 IS NULL OR n.profile_id = ?1)
             ORDER BY n.updated_at DESC, n.created_at DESC",
        )?;
        let notes = statement
            .query_map([profile_id], note_from_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(notes)
    })
    .await
}

#[tauri::command]
pub async fn create_note(
    app: AppHandle,
    profile_id: String,
    title: String,
) -> Result<Note, AppError> {
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let profile_exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND deleted_at IS NULL)",
            [&profile_id],
            |row| row.get(0),
        )?;
        if !profile_exists {
            return Err(AppError::NotFound("profile"));
        }
        let now = now_timestamp();
        let note = Note {
            id: Uuid::now_v7().to_string(),
            profile_id,
            title,
            created_at: now,
            updated_at: now,
            deleted_at: None,
        };
        transaction.execute(
            "INSERT INTO notes (id, profile_id, title, created_at, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?4, NULL)",
            params![note.id, note.profile_id, note.title, now],
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("note:{}", note.id),
            &note.title,
            now,
        )?;
        record_sync_op(&transaction, "note", &note.id, "create", &note, now)?;
        transaction.commit()?;
        suggest::update_memory(
            &app_state.state::<SuggestionState>(),
            &format!("note:{}", note.id),
            &note.title,
            now,
        );
        Ok(note)
    })
    .await
}

#[tauri::command]
pub async fn update_note(app: AppHandle, note_id: String, title: String) -> Result<Note, AppError> {
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let now = now_timestamp();
        let changed = transaction.execute(
            "UPDATE notes SET title = ?1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![title, now, note_id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("note"));
        }
        let note = transaction.query_row(
            "SELECT id, profile_id, title, created_at, updated_at, deleted_at FROM notes WHERE id = ?1",
            [&note_id],
            note_from_row,
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("note:{}", note.id),
            &note.title,
            now,
        )?;
        record_sync_op(&transaction, "note", &note.id, "update", &note, now)?;
        transaction.commit()?;
        suggest::update_memory(
            &app_state.state::<SuggestionState>(),
            &format!("note:{}", note.id),
            &note.title,
            now,
        );
        Ok(note)
    })
    .await
}

#[tauri::command]
pub async fn move_note(
    app: AppHandle,
    note_id: String,
    profile_id: String,
) -> Result<Note, AppError> {
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let profile_exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND deleted_at IS NULL)",
            [&profile_id],
            |row| row.get(0),
        )?;
        if !profile_exists {
            return Err(AppError::NotFound("profile"));
        }
        let now = now_timestamp();
        let changed = transaction.execute(
            "UPDATE notes SET profile_id = ?1, updated_at = ?2 WHERE id = ?3 AND deleted_at IS NULL",
            params![profile_id, now, note_id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("note"));
        }
        let note = transaction.query_row(
            "SELECT id, profile_id, title, created_at, updated_at, deleted_at FROM notes WHERE id = ?1",
            [&note_id],
            note_from_row,
        )?;
        record_sync_op(&transaction, "note", &note.id, "update", &note, now)?;
        transaction.commit()?;
        Ok(note)
    })
    .await
}

#[tauri::command]
pub async fn delete_note(app: AppHandle, note_id: String) -> Result<(), AppError> {
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let now = now_timestamp();
        let task_ids = {
            let mut statement = transaction.prepare(
                "SELECT id FROM tasks WHERE note_id = ?1 AND deleted_at IS NULL",
            )?;
            let rows = statement.query_map([&note_id], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        soft_delete_for_note(&transaction, &note_id, now)?;
        let changed = transaction.execute(
            "UPDATE notes SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, note_id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("note"));
        }
        let note = transaction.query_row(
            "SELECT id, profile_id, title, created_at, updated_at, deleted_at FROM notes WHERE id = ?1",
            [&note_id],
            note_from_row,
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("note:{}", note.id),
            "",
            now,
        )?;
        record_sync_op(&transaction, "note", &note.id, "delete", &note, now)?;
        transaction.commit()?;
        let suggestion_state = app_state.state::<SuggestionState>();
        for task_id in task_ids {
            suggest::update_memory(
                &suggestion_state,
                &format!("task:{task_id}"),
                "",
                now,
            );
        }
        suggest::update_memory(
            &suggestion_state,
            &format!("note:{}", note.id),
            "",
            now,
        );
        Ok(())
    })
    .await
}
