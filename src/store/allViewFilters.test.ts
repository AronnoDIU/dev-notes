import { describe, expect, it } from "vitest";
import { filterAndSortAllViewTasks } from "./allViewFilters";
import type { AllViewFilters, Task } from "./types";

const tasks: Task[] = [
  {
    id: "low",
    note_id: "n1",
    text: "low",
    done: false,
    done_at: null,
    priority: 1,
    position: 0,
    updated_at: 20,
    deleted_at: null,
  },
  {
    id: "high",
    note_id: "n2",
    text: "high",
    done: false,
    done_at: null,
    priority: 3,
    position: 2,
    updated_at: 10,
    deleted_at: null,
  },
  {
    id: "done",
    note_id: "n1",
    text: "done",
    done: true,
    done_at: 30,
    priority: 3,
    position: 1,
    updated_at: 30,
    deleted_at: null,
  },
];

const baseFilters: AllViewFilters = {
  priority: "any",
  status: "pending",
  profile_ids: [],
  sort: "priority",
};

describe("All-view task filtering", () => {
  it("filters by priority, pending status, and selected profiles", () => {
    const result = filterAndSortAllViewTasks(
      tasks,
      new Map([
        ["n1", "home"],
        ["n2", "office"],
      ]),
      { ...baseFilters, priority: "high", profile_ids: ["office"] },
    );
    expect(result.map((task) => task.id)).toEqual(["high"]);
  });

  it("sorts by updated time when selected and includes completed tasks", () => {
    const result = filterAndSortAllViewTasks(tasks, new Map(), {
      ...baseFilters,
      status: "all",
      sort: "updated",
    });
    expect(result.map((task) => task.id)).toEqual(["done", "low", "high"]);
  });
});
