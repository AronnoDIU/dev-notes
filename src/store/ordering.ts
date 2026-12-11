import type { Task } from "./types";

export function sortTasks(tasks: readonly Task[]): Task[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort(
      (left, right) =>
        Number(left.task.done) - Number(right.task.done) ||
        right.task.priority - left.task.priority ||
        left.task.position - right.task.position ||
        left.index - right.index,
    )
    .map(({ task }) => task);
}

export function taskNumbers(tasks: readonly Task[]): Record<string, number> {
  return Object.fromEntries(sortTasks(tasks).map((task, index) => [task.id, index + 1]));
}
