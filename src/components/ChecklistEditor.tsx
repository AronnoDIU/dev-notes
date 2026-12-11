import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { TaskTextEditor } from "../editor/TaskTextEditor";
import { sortTasks, taskNumbers } from "../store/ordering";
import type { Priority, Task } from "../store/types";

const priorityNames = ["No priority", "Low priority", "Medium priority", "High priority"];

interface ChecklistEditorProps {
  tasks: Task[];
  onChange: (taskId: string, patch: Partial<Task>, persistNow?: boolean) => void;
  onAddTask: () => void;
  onDeleteTask: (taskId: string) => void;
  onBlurTask: (taskId: string) => void;
  focusTaskId: string | null;
  onTaskFocused: (taskId: string) => void;
}

export const ChecklistEditor = memo(function ChecklistEditor({
  tasks,
  onChange,
  onAddTask,
  onDeleteTask,
  onBlurTask,
  focusTaskId,
  onTaskFocused,
}: ChecklistEditorProps) {
  const checklistRef = useRef<HTMLDivElement>(null);
  const previousPositions = useRef(new Map<string, number>());
  const orderedTasks = useMemo(() => sortTasks(tasks), [tasks]);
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
          className={`task-row ${task.done ? "is-done" : ""}`}
          data-task-id={task.id}
          key={task.id}
          onKeyDownCapture={(event) => {
            if (event.ctrlKey && !event.altKey && ["1", "2", "3"].includes(event.key)) {
              event.preventDefault();
              onChange(task.id, { priority: Number(event.key) as Priority }, true);
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              onBlurTask(task.id);
            }
          }}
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
            onTextChange={(taskId, text) => onChange(taskId, { text })}
            onAddTask={onAddTask}
            onFocused={onTaskFocused}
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
      <button className="add-task-button" type="button" onClick={onAddTask}>
        <span aria-hidden="true">＋</span> Add a task
      </button>
    </div>
  );
});
