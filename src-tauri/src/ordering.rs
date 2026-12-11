use crate::models::Task;

pub fn sort_tasks(tasks: &mut [Task]) {
    tasks.sort_by(|left, right| {
        left.done
            .cmp(&right.done)
            .then_with(|| right.priority.cmp(&left.priority))
            .then_with(|| left.position.cmp(&right.position))
    });
}

#[cfg(test)]
mod tests {
    use super::sort_tasks;
    use crate::models::Task;

    fn task(id: &str, done: bool, priority: i32, position: i64) -> Task {
        Task {
            id: id.into(),
            note_id: "note".into(),
            text: String::new(),
            done,
            done_at: None,
            priority,
            position,
            updated_at: 0,
            deleted_at: None,
        }
    }

    #[test]
    fn unfinished_tasks_sort_by_priority_then_position_before_done_tasks() {
        let mut tasks = vec![
            task("done-high", true, 3, 0),
            task("low-late", false, 1, 4),
            task("high-late", false, 3, 8),
            task("high-first", false, 3, 2),
        ];
        sort_tasks(&mut tasks);
        let ids = tasks.into_iter().map(|task| task.id).collect::<Vec<_>>();
        assert_eq!(ids, ["high-first", "high-late", "low-late", "done-high"]);
    }
}
