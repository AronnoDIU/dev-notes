use rusqlite::{OptionalExtension, Row, Transaction, params};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use crate::{
    db::{AppError, now_timestamp, record_sync_op, run_blocking},
    models::Task,
    ordering::sort_tasks,
    suggest::{self, SuggestionState},
};

fn task_from_row(row: &Row<'_>) -> rusqlite::Result<Task> {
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
}

fn validate_priority(priority: i32) -> Result<(), AppError> {
    if (0..=3).contains(&priority) {
        Ok(())
    } else {
        Err(AppError::Invalid("priority must be between 0 and 3".into()))
    }
}

fn completion_timestamp(done: bool, previous: Option<i64>, now: i64) -> Option<i64> {
    if done {
        Some(previous.unwrap_or(now))
    } else {
        None
    }
}

pub(crate) fn soft_delete_for_note(
    transaction: &Transaction<'_>,
    note_id: &str,
    now: i64,
) -> Result<(), AppError> {
    let tasks = {
        let mut statement = transaction.prepare(
            "SELECT id, note_id, text, done, done_at, priority, position, updated_at, deleted_at
             FROM tasks WHERE note_id = ?1 AND deleted_at IS NULL",
        )?;
        statement
            .query_map([note_id], task_from_row)?
            .collect::<Result<Vec<_>, _>>()?
    };
    for mut task in tasks {
        transaction.execute(
            "UPDATE tasks SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, task.id],
        )?;
        suggest::replace_document_in_transaction(
            transaction,
            &format!("task:{}", task.id),
            "",
            now,
        )?;
        task.deleted_at = Some(now);
        task.updated_at = now;
        record_sync_op(transaction, "task", &task.id, "delete", &task, now)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn list_tasks(app: AppHandle, note_id: String) -> Result<Vec<Task>, AppError> {
    run_blocking(app, move |database| {
        let connection = database.lock()?;
        let mut statement = connection.prepare_cached(
            "SELECT id, note_id, text, done, done_at, priority, position, updated_at, deleted_at
             FROM tasks WHERE note_id = ?1 AND deleted_at IS NULL
             ORDER BY done ASC, priority DESC, position ASC",
        )?;
        let mut tasks = statement
            .query_map([note_id], task_from_row)?
            .collect::<Result<Vec<_>, _>>()?;
        sort_tasks(&mut tasks);
        Ok(tasks)
    })
    .await
}

#[tauri::command]
pub async fn create_task(
    app: AppHandle,
    note_id: String,
    text: String,
    position: i64,
    priority: Option<i32>,
) -> Result<Task, AppError> {
    let priority = priority.unwrap_or(0);
    validate_priority(priority)?;
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let note_exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
            [&note_id],
            |row| row.get(0),
        )?;
        if !note_exists {
            return Err(AppError::NotFound("note"));
        }
        let now = now_timestamp();
        let task = Task {
            id: Uuid::now_v7().to_string(),
            note_id,
            text,
            done: false,
            done_at: None,
            priority,
            position,
            updated_at: now,
            deleted_at: None,
        };
        transaction.execute(
            "INSERT INTO tasks (id, note_id, text, done, done_at, priority, position, updated_at, deleted_at) VALUES (?1, ?2, ?3, 0, NULL, ?4, ?5, ?6, NULL)",
            params![task.id, task.note_id, task.text, task.priority, task.position, now],
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("task:{}", task.id),
            &task.text,
            now,
        )?;
        record_sync_op(&transaction, "task", &task.id, "create", &task, now)?;
        transaction.commit()?;
        suggest::update_memory(
            &app_state.state::<SuggestionState>(),
            &format!("task:{}", task.id),
            &task.text,
            now,
        );
        Ok(task)
    })
    .await
}

#[tauri::command]
pub async fn update_task(
    app: AppHandle,
    task_id: String,
    text: String,
    done: bool,
    priority: i32,
    position: i64,
) -> Result<Task, AppError> {
    validate_priority(priority)?;
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let existing_done_at: Option<i64> = transaction
            .query_row(
                "SELECT done_at FROM tasks WHERE id = ?1 AND deleted_at IS NULL",
                [&task_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(AppError::NotFound("task"))?;
        let now = now_timestamp();
        let done_at = completion_timestamp(done, existing_done_at, now);
        transaction.execute(
            "UPDATE tasks SET text = ?1, done = ?2, done_at = ?3, priority = ?4, position = ?5, updated_at = ?6 WHERE id = ?7",
            params![text, done, done_at, priority, position, now, task_id],
        )?;
        let task = transaction.query_row(
            "SELECT id, note_id, text, done, done_at, priority, position, updated_at, deleted_at FROM tasks WHERE id = ?1",
            [&task_id],
            task_from_row,
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("task:{}", task.id),
            &task.text,
            now,
        )?;
        record_sync_op(&transaction, "task", &task.id, "update", &task, now)?;
        transaction.commit()?;
        suggest::update_memory(
            &app_state.state::<SuggestionState>(),
            &format!("task:{}", task.id),
            &task.text,
            now,
        );
        Ok(task)
    })
    .await
}

#[tauri::command]
pub async fn delete_task(app: AppHandle, task_id: String) -> Result<(), AppError> {
    let app_state = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let now = now_timestamp();
        let changed = transaction.execute(
            "UPDATE tasks SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, task_id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("task"));
        }
        let task = transaction.query_row(
            "SELECT id, note_id, text, done, done_at, priority, position, updated_at, deleted_at FROM tasks WHERE id = ?1",
            [&task_id],
            task_from_row,
        )?;
        suggest::replace_document_in_transaction(
            &transaction,
            &format!("task:{}", task.id),
            "",
            now,
        )?;
        record_sync_op(&transaction, "task", &task.id, "delete", &task, now)?;
        transaction.commit()?;
        suggest::update_memory(
            &app_state.state::<SuggestionState>(),
            &format!("task:{}", task.id),
            "",
            now,
        );
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{completion_timestamp, validate_priority};

    #[test]
    fn priorities_are_bounded_to_none_through_high() {
        for priority in 0..=3 {
            assert!(validate_priority(priority).is_ok());
        }
        assert!(validate_priority(-1).is_err());
        assert!(validate_priority(4).is_err());
    }

    #[test]
    fn completion_timestamp_is_set_once_and_cleared_when_reopened() {
        assert_eq!(completion_timestamp(true, None, 42), Some(42));
        assert_eq!(completion_timestamp(true, Some(21), 42), Some(21));
        assert_eq!(completion_timestamp(false, Some(21), 42), None);
    }
}
