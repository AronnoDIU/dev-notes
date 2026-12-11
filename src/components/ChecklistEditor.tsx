import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { TaskTextEditor } from "../editor/TaskTextEditor";
import { sortTasks, taskNumbers } from "../store/ordering";
import type { Priority, SpellSettings, SuggestionSettings, Task } from "../store/types";

const priorityNames = ["No priority", "Low priority", "Medium priority", "High priority"];

interface ChecklistEditorProps {
  tasks: Task[];
  onChange: (taskId: string, patch: Partial<Task>, persistNow?: boolean) => void;
  onAddTask: (taskId?: string) => void;
  onDeleteTask: (taskId: string) => void;
  focusTaskId: string | null;
  onTaskFocused: (taskId: string) => void;
  onMoveTask: (taskId: string, direction: "up" | "down") => void;
  suggestionSettings: SuggestionSettings;
  spellSettings: SpellSettings;
  sortMode: "priority" | "updated";
  highlightedTaskId: string | null;
}

export const ChecklistEditor = memo(function ChecklistEditor({
  tasks,
  onChange,
  onAddTask,
  onDeleteTask,
  focusTaskId,
  onTaskFocused,
  onMoveTask,
  suggestionSettings,
  spellSettings,
  sortMode,
  highlightedTaskId,
}: ChecklistEditorProps) {
  const checklistRef = useRef<HTMLDivElement>(null);
  const previousPositions = useRef(new Map<string, number>());
  const orderedTasks = useMemo(
    () =>
      sortMode === "updated"
        ? [...tasks].sort(
            (left, right) => right.updated_at - left.updated_at || left.position - right.position,
          )
        : sortTasks(tasks),
    [sortMode, tasks],
  );
  const numbers = useMemo(() => taskNumbers(orderedTasks), [orderedTasks]);

  useLayoutEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rows = checklistRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [];
    const nextPositions = new Map<string, number>();
    rows.forEach((row) => {
      const taskId = row.dataset.taskId;
      if (!taskId) return;
      const top = row.getBoundingClientRect().top;
      const previousTop = previousPositions.current.get(taskId);
      if (!reduceMotion && previousTop !== undefined && previousTop !== top) {
        row.animate(
          [{ transform: `translateY(${previousTop - top}px)` }, { transform: "translateY(0)" }],
          { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
        );
      }
      nextPositions.set(taskId, top);
    });
    previousPositions.current = nextPositions;
  }, [orderedTasks]);

  return (
    <div className="checklist" aria-label="Tasks" ref={checklistRef}>
      {orderedTasks.map((task) => (
        <div
          className={`task-row ${task.done ? "is-done" : ""} ${highlightedTaskId === task.id ? "is-search-highlight" : ""}`}
          data-task-id={task.id}
          key={task.id}
        >
          <button
            className="task-checkbox"
            type="button"
            aria-pressed={task.done}
            aria-label={task.done ? "Mark task as not done" : "Mark task as done"}
            onClick={() => onChange(task.id, { done: !task.done }, true)}
          >
            {task.done ? <span aria-hidden="true">✓</span> : null}
          </button>
          <span className="task-number" aria-label={`Task ${numbers[task.id]}`}>
            {numbers[task.id]}.
          </span>
          <TaskTextEditor
            taskId={task.id}
            text={task.text}
            number={numbers[task.id]}
            focusWhenCreated={focusTaskId === task.id}
            onTextChange={(taskId, text, persistNow) => onChange(taskId, { text }, persistNow)}
            onAddTask={onAddTask}
            onFocused={onTaskFocused}
            suggestionSettings={suggestionSettings}
            spellSettings={spellSettings}
            onPriorityChange={(taskId, priority) => onChange(taskId, { priority }, true)}
            onToggleDone={(taskId) => onChange(taskId, { done: !task.done }, true)}
            onMoveTask={onMoveTask}
          />
          <button
            className={`priority-chip priority-${task.priority}`}
            type="button"
            aria-label={`${priorityNames[task.priority]}; click to change`}
            title={`${priorityNames[task.priority]} · Ctrl+1/2/3`}
            onClick={() =>
              onChange(task.id, { priority: ((task.priority + 1) % 4) as Priority }, true)
            }
          >
            <span className="priority-mark" aria-hidden="true" />
            {task.priority === 0
              ? "Priority"
              : priorityNames[task.priority].replace(" priority", "")}
          </button>
          <button
            className="task-delete"
            type="button"
            aria-label="Delete task"
            title="Delete task"
            onClick={() => onDeleteTask(task.id)}
          >
            ×
          </button>
        </div>
      ))}
      <button className="add-task-button" type="button" onClick={() => onAddTask()}>
        <span aria-hidden="true">＋</span> Add a task
      </button>
    </div>
  );
});
