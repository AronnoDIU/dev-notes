import { describe, expect, it } from "vitest";
import { sortTasks, taskNumbers } from "./ordering";
import type { Task } from "./types";

function makeTask(id: string, done: boolean, priority: Task["priority"], position: number): Task {
  return {
    id,
    note_id: "note",
    text: "",
    done,
    done_at: done ? 1 : null,
    priority,
    position,
    updated_at: 1,
    deleted_at: null,
  };
}

describe("task ordering", () => {
  const tasks = [
    makeTask("done", true, 3, 0),
    makeTask("low", false, 1, 3),
    makeTask("high-late", false, 3, 4),
    makeTask("high-first", false, 3, 1),
  ];

  it("sorts open tasks by priority then position, followed by completed tasks", () => {
    expect(sortTasks(tasks).map((task) => task.id)).toEqual([
      "high-first",
      "high-late",
      "low",
      "done",
    ]);
  });

  it("computes one-based numbers from the sorted view without persisting them", () => {
    expect(taskNumbers(tasks)).toEqual({
      "high-first": 1,
      "high-late": 2,
      low: 3,
      done: 4,
    });
  });
});
