import type { AllViewFilters, Task } from "./types";

export function filterAndSortAllViewTasks(
  tasks: Task[],
  profileByNoteId: ReadonlyMap<string, string>,
  filters: AllViewFilters,
): Task[] {
  const priorityValue = {
    none: 0,
    low: 1,
    medium: 2,
    high: 3,
  } as const;
  return tasks
    .filter((task) => {
      if (filters.status === "pending" && task.done) return false;
      if (filters.status === "done" && !task.done) return false;
      if (filters.priority !== "any" && task.priority !== priorityValue[filters.priority]) {
        return false;
      }
      return (
        filters.profile_ids.length === 0 ||
        filters.profile_ids.includes(profileByNoteId.get(task.note_id) ?? "")
      );
    })
    .sort((left, right) => {
      if (filters.sort === "updated") {
        return right.updated_at - left.updated_at || left.position - right.position;
      }
      return (
        Number(left.done) - Number(right.done) ||
        right.priority - left.priority ||
        left.position - right.position
      );
    });
}
