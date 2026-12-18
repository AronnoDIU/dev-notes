import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { Icon } from "../design/Icon";
import { buildVirtualLayout, findRowIndex } from "./virtualLayout";
import { motion, prefersReducedMotion } from "../design/motion";
import { TaskTextEditor } from "../editor/TaskTextEditor";
import { PerfProfiler } from "../editor/PerfProfiler";
import { TaskEditorStore } from "../editor/taskEditorStore";
import { sortTasks, taskNumbers } from "../store/ordering";
import type { Priority, Task } from "../store/types";

const priorityNames = ["No priority", "Low priority", "Medium priority", "High priority"];
const ESTIMATED_TASK_ROW_HEIGHT = 36; // --row in tokens.css: one line of text.
const VIRTUAL_OVERSCAN_PX = 440;
const ACTIVE_ROW_LAYOUT_IDLE_MS = 400;

interface TaskRowProps {
  task: Task;
  number: number;
  position: number;
  totalTasks: number;
  isSearchHighlighted: boolean;
  editorStore: TaskEditorStore;
  onRowHeight: (taskId: string, height: number) => void;
  onChange: ChecklistEditorProps["onChange"];
  onAddTask: ChecklistEditorProps["onAddTask"];
  onDeleteTask: ChecklistEditorProps["onDeleteTask"];
  onTaskFocused: ChecklistEditorProps["onTaskFocused"];
  onActivateTask: (taskId: string, cursorOffset: number | null) => void;
  onMoveTask: ChecklistEditorProps["onMoveTask"];
}

const TaskRow = memo(function TaskRow({
  task,
  number,
  position,
  totalTasks,
  isSearchHighlighted,
  editorStore,
  onRowHeight,
  onChange,
  onAddTask,
  onDeleteTask,
  onTaskFocused,
  onActivateTask,
  onMoveTask,
}: TaskRowProps) {
  const taskRowRef = useRef<HTMLDivElement>(null);
  const editorState = useSyncExternalStore(
    (listener) => editorStore.subscribe(task.id, listener),
    () => editorStore.getSnapshot(task.id, task.text),
    () => editorStore.getSnapshot(task.id, task.text),
  );
  const handleTaskBlurred = useCallback(
    (taskId: string, text: string) => editorStore.blur(taskId, text, task.text),
    [editorStore, task.text],
  );

  useLayoutEffect(() => {
    const row = taskRowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(() => {
      onRowHeight(task.id, row.getBoundingClientRect().height);
    });
    observer.observe(row);
    onRowHeight(task.id, row.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, [onRowHeight, task.id]);

  useLayoutEffect(() => {
    if (!editorState.active) return;
    // Focus after this commit settles (a microtask, so StrictMode's simulated
    // remount and TipTap's view attachment are done) but before the next paint.
    let cancelled = false;
    let frame = 0;
    const focusEditor = () => {
      if (cancelled) return;
      const editable = taskRowRef.current?.querySelector<HTMLElement>(".ProseMirror");
      if (editable) editable.focus({ preventScroll: true });
      else frame = window.requestAnimationFrame(focusEditor);
    };
    queueMicrotask(focusEditor);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [editorState.active]);

  return (
    <div
      className={`task-row ${task.done ? "is-done" : ""} ${isSearchHighlighted ? "is-search-highlight" : ""}`}
      data-task-id={task.id}
      role="listitem"
      aria-posinset={position}
      aria-setsize={totalTasks}
      ref={taskRowRef}
    >
      <button
        className="task-checkbox"
        type="button"
        aria-pressed={task.done}
        aria-label={task.done ? "Mark task as not done" : "Mark task as done"}
        onClick={() => onChange(task.id, { done: !task.done }, true)}
      >
        <Icon name="check" />
      </button>
      <span className="task-number" aria-hidden="true">
        {number}.
      </span>
      {editorState.active ? (
        <TaskTextEditor
          taskId={task.id}
          text={editorState.text}
          number={number}
          focusWhenCreated={editorState.active}
          initialCursorOffset={editorState.cursorOffset}
          onTextChange={(taskId, text, persistNow) => onChange(taskId, { text }, persistNow)}
          onAddTask={onAddTask}
          onFocused={onTaskFocused}
          onBlurred={handleTaskBlurred}
          suggestionIndexVersion={editorState.suggestionIndexVersion}
          suggestionSettings={editorState.suggestionSettings}
          spellSettings={editorState.spellSettings}
          onPriorityChange={(taskId, priority) => onChange(taskId, { priority }, true)}
          onToggleDone={(taskId) => onChange(taskId, { done: !task.done }, true)}
          onMoveTask={onMoveTask}
        />
      ) : (
        <div
          className="task-text task-text-preview"
          role="textbox"
          aria-readonly="true"
          aria-label={`Task ${number} text`}
          tabIndex={0}
          onClick={(event) =>
            onActivateTask(
              task.id,
              textOffsetAtPoint(event.currentTarget, event.clientX, event.clientY),
            )
          }
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            onActivateTask(task.id, null);
          }}
        >
          {editorState.text}
        </div>
      )}
      <button
        className={`priority-chip priority-${task.priority}`}
        type="button"
        aria-label={`${priorityNames[task.priority]}; click to change`}
        title={`${priorityNames[task.priority]} (Ctrl+1/2/3)`}
        onClick={() => onChange(task.id, { priority: ((task.priority + 1) % 4) as Priority }, true)}
      >
        <span className="priority-mark" aria-hidden="true" />
        <span className="priority-label">{priorityNames[task.priority]}</span>
      </button>
      <button
        className="icon-button task-delete"
        type="button"
        aria-label="Delete task"
        title="Delete task"
        onClick={() => onDeleteTask(task.id)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
});

interface ChecklistEditorProps {
  tasks: Task[];
  editorStore: TaskEditorStore;
  onChange: (taskId: string, patch: Partial<Task>, persistNow?: boolean) => void;
  onAddTask: (taskId?: string) => void;
  onDeleteTask: (taskId: string) => void;
  focusTaskId: string | null;
  onTaskFocused: (taskId: string) => void;
  onMoveTask: (taskId: string, direction: "up" | "down") => void;
  sortMode: "priority" | "updated";
  highlightedTaskId: string | null;
}

export const ChecklistEditor = memo(function ChecklistEditor({
  tasks,
  editorStore,
  onChange,
  onAddTask,
  onDeleteTask,
  focusTaskId,
  onTaskFocused,
  onMoveTask,
  sortMode,
  highlightedTaskId,
}: ChecklistEditorProps) {
  const checklistRef = useRef<HTMLDivElement>(null);
  const taskListRef = useRef<HTMLDivElement>(null);
  const scrollContainer = useRef<HTMLElement | null>(null);
  const previousPositions = useRef(new Map<string, number>());
  const rowHeights = useRef(new Map<string, number>());
  const rowIndexesRef = useRef(new Map<string, number>());
  const layoutUpdateFrame = useRef<number | null>(null);
  const layoutIdleTimer = useRef<number | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [visibleRange, setVisibleRange] = useState({ start: 0, end: 24 });
  const visibleRangeRef = useRef(visibleRange);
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
  const orderedTaskIds = useMemo(
    () => orderedTasks.map((task) => task.id).join("\u0000"),
    [orderedTasks],
  );
  const taskIdSet = useMemo(() => new Set(orderedTasks.map((task) => task.id)), [orderedTasks]);
  const rowIndexes = useMemo(
    () => new Map(orderedTasks.map((task, index) => [task.id, index])),
    [orderedTaskIds],
  );
  rowIndexesRef.current = rowIndexes;
  const virtualLayout = useMemo(
    () =>
      buildVirtualLayout(
        orderedTasks.map((task) => task.id),
        rowHeights.current,
        ESTIMATED_TASK_ROW_HEIGHT,
      ),
    [orderedTaskIds, layoutVersion],
  );
  const virtualLayoutRef = useRef(virtualLayout);
  virtualLayoutRef.current = virtualLayout;
  const updateVisibleRange = useCallback(() => {
    const container = scrollContainer.current;
    const list = taskListRef.current;
    const layout = virtualLayoutRef.current;
    if (!container || !list || layout.offsets.length === 0) return;
    const listTop =
      list.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop;
    const viewportTop = Math.max(0, container.scrollTop - listTop - VIRTUAL_OVERSCAN_PX);
    const viewportBottom = Math.max(
      viewportTop,
      container.scrollTop + container.clientHeight - listTop + VIRTUAL_OVERSCAN_PX,
    );
    const start = findRowIndex(layout, viewportTop);
    const end = Math.min(layout.offsets.length, findRowIndex(layout, viewportBottom) + 1);
    const next = { start, end };
    if (visibleRangeRef.current.start === start && visibleRangeRef.current.end === end) return;
    visibleRangeRef.current = next;
    setVisibleRange(next);
  }, []);
  const onRowHeight = useCallback(
    (taskId: string, height: number) => {
      if (!Number.isFinite(height) || height <= 0) return;
      const previousHeight = rowHeights.current.get(taskId) ?? ESTIMATED_TASK_ROW_HEIGHT;
      const difference = height - previousHeight;
      if (Math.abs(difference) < 0.5) return;
      rowHeights.current.set(taskId, height);
      const rowIndex = rowIndexesRef.current.get(taskId);
      if (
        rowIndex !== undefined &&
        rowIndex < visibleRangeRef.current.start &&
        scrollContainer.current
      ) {
        scrollContainer.current.scrollTop += difference;
      }
      if (taskId === editorStore.activeId) {
        // The row being typed in grows as text wraps; rows below reflow in normal
        // DOM flow, so the virtualizer's offsets can catch up once typing pauses
        // instead of re-rendering the list on every wrap.
        if (layoutIdleTimer.current !== null) window.clearTimeout(layoutIdleTimer.current);
        layoutIdleTimer.current = window.setTimeout(() => {
          layoutIdleTimer.current = null;
          setLayoutVersion((version) => version + 1);
        }, ACTIVE_ROW_LAYOUT_IDLE_MS);
        return;
      }
      if (layoutUpdateFrame.current !== null) return;
      layoutUpdateFrame.current = window.requestAnimationFrame(() => {
        layoutUpdateFrame.current = null;
        setLayoutVersion((version) => version + 1);
      });
    },
    [editorStore],
  );
  const activateTask = useCallback(
    (taskId: string, cursorOffset: number | null) => editorStore.activate(taskId, cursorOffset),
    [editorStore],
  );
  const handleTaskFocused = useCallback(
    (taskId: string) => {
      editorStore.focus(taskId);
      onTaskFocused(taskId);
    },
    [editorStore, onTaskFocused],
  );
  useLayoutEffect(() => {
    editorStore.prune(taskIdSet);
    if (!focusTaskId || !taskIdSet.has(focusTaskId)) return;
    const index = rowIndexes.get(focusTaskId);
    const container = scrollContainer.current;
    const list = taskListRef.current;
    if (index !== undefined && container && list) {
      const listTop =
        list.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop;
      container.scrollTop = Math.max(
        0,
        listTop + virtualLayout.offsets[index] - VIRTUAL_OVERSCAN_PX / 2,
      );
      updateVisibleRange();
    }
    editorStore.activate(focusTaskId, null);
  }, [editorStore, focusTaskId, rowIndexes, taskIdSet, updateVisibleRange, virtualLayout]);

  useEffect(() => {
    const container = checklistRef.current?.closest<HTMLElement>(".workspace");
    if (!container) return;
    scrollContainer.current = container;
    let frame = 0;
    const scheduleUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateVisibleRange();
      });
    };
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(container);
    container.addEventListener("scroll", scheduleUpdate, { passive: true });
    updateVisibleRange();
    return () => {
      observer.disconnect();
      container.removeEventListener("scroll", scheduleUpdate);
      if (frame) window.cancelAnimationFrame(frame);
      scrollContainer.current = null;
    };
  }, [updateVisibleRange]);

  useLayoutEffect(() => {
    updateVisibleRange();
  }, [layoutVersion, orderedTaskIds, updateVisibleRange]);

  useEffect(
    () => () => {
      if (layoutUpdateFrame.current !== null) {
        window.cancelAnimationFrame(layoutUpdateFrame.current);
      }
      if (layoutIdleTimer.current !== null) window.clearTimeout(layoutIdleTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const reduceMotion = prefersReducedMotion();
    const rows = checklistRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [];
    const viewport = scrollContainer.current?.getBoundingClientRect();
    const nextPositions = new Map<string, number>();
    rows.forEach((row) => {
      const taskId = row.dataset.taskId;
      if (!taskId) return;
      const rect = row.getBoundingClientRect();
      const top = rect.top;
      const previousTop = previousPositions.current.get(taskId);
      // Only rows on screen before or after the move animate: overscan rows
      // would each get a compositing layer for motion nobody sees.
      const onScreen =
        !viewport ||
        [top, previousTop ?? top].some(
          (edge) => edge + rect.height > viewport.top && edge < viewport.bottom,
        );
      if (!reduceMotion && onScreen && previousTop !== undefined && previousTop !== top) {
        row.animate(
          [{ transform: `translateY(${previousTop - top}px)` }, { transform: "translateY(0)" }],
          { duration: motion.durationPanel, easing: motion.easeEnter },
        );
      }
      nextPositions.set(taskId, top);
    });
    previousPositions.current = nextPositions;
  }, [orderedTaskIds]);

  return (
    <PerfProfiler id="editor">
      <div
        className="checklist"
        ref={checklistRef}
        style={{ "--digits": Math.max(2, String(orderedTasks.length).length) } as CSSProperties}
      >
        <div className="task-list-viewport" role="list" aria-label="Tasks" ref={taskListRef}>
          <div
            className="task-list-spacer"
            aria-hidden="true"
            style={{ height: virtualLayout.offsets[visibleRange.start] ?? 0 }}
          />
          {orderedTasks.slice(visibleRange.start, visibleRange.end).map((task, index) => (
            <TaskRow
              key={task.id}
              task={task}
              number={numbers[task.id]}
              position={visibleRange.start + index + 1}
              totalTasks={orderedTasks.length}
              isSearchHighlighted={highlightedTaskId === task.id}
              editorStore={editorStore}
              onRowHeight={onRowHeight}
              onChange={onChange}
              onAddTask={onAddTask}
              onDeleteTask={onDeleteTask}
              onTaskFocused={handleTaskFocused}
              onActivateTask={activateTask}
              onMoveTask={onMoveTask}
            />
          ))}
          <div
            className="task-list-spacer"
            aria-hidden="true"
            style={{
              height: Math.max(
                0,
                virtualLayout.totalHeight -
                  (virtualLayout.offsets[visibleRange.end] ?? virtualLayout.totalHeight),
              ),
            }}
          />
        </div>
        <button className="add-task-button" type="button" onClick={() => onAddTask()}>
          <span aria-hidden="true">＋</span> Add a task
        </button>
      </div>
    </PerfProfiler>
  );
});

function textOffsetAtPoint(element: HTMLElement, x: number, y: number): number | null {
  const caretDocument = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const caretPosition = caretDocument.caretPositionFromPoint?.(x, y);
  const caretRange = caretPosition ? null : caretDocument.caretRangeFromPoint?.(x, y);
  const node = caretPosition?.offsetNode ?? caretRange?.startContainer;
  const offset = caretPosition?.offset ?? caretRange?.startOffset;
  if (!node || offset === undefined || !element.contains(node)) return null;

  const range = document.createRange();
  range.selectNodeContents(element);
  range.setEnd(node, offset);
  return range.toString().length;
}
