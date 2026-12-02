"use client";

import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Lock, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { Task, TaskMove, TaskStatus } from "@/lib/api/types";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DueLabel, PriorityPill, SourceLink, STATUS_LABEL, TASK_STATUSES } from "./task-shared";

type Columns = Record<TaskStatus, string[]>;

const COLUMN_PREFIX = "column:";

export function buildColumns(tasks: Task[]): Columns {
  const cols: Columns = { todo: [], in_progress: [], blocked: [], done: [] };
  for (const t of [...tasks].sort((a, b) => a.position - b.position)) cols[t.status]?.push(t.id);
  return cols;
}

/** Position between the neighbours at `index` in `ids` (fractional ordering, as the API expects). */
export function positionAt(ids: string[], index: number, byId: Map<string, Task>): number {
  const prev = index > 0 ? byId.get(ids[index - 1])?.position : undefined;
  const next = index < ids.length - 1 ? byId.get(ids[index + 1])?.position : undefined;
  if (prev !== undefined && next !== undefined) return (prev + next) / 2;
  if (prev !== undefined) return prev + 1024;
  if (next !== undefined) return next - 1024;
  return 1024;
}

export function TaskBoard({
  tasks,
  statuses,
  timeZone,
  onOpen,
  onMove,
  onAdd,
}: {
  tasks: Task[];
  statuses: TaskStatus[];
  timeZone: string;
  onOpen: (task: Task) => void;
  onMove: (moves: TaskMove[]) => void;
  onAdd: (status: TaskStatus) => void;
}) {
  const base = useMemo(() => buildColumns(tasks), [tasks]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  // Local column order while dragging; ignored as soon as the task list changes (optimistic update).
  const [drag, setDrag] = useState<{ columns: Columns; forTasks: Task[] } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const columns = drag && drag.forTasks === tasks ? drag.columns : base;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const containerOf = (id: UniqueIdentifier, cols: Columns): TaskStatus | null => {
    const key = String(id);
    if (key.startsWith(COLUMN_PREFIX)) return key.slice(COLUMN_PREFIX.length) as TaskStatus;
    return (Object.keys(cols) as TaskStatus[]).find((s) => cols[s].includes(key)) ?? null;
  };

  const titleOf = (id: UniqueIdentifier) => byId.get(String(id))?.title ?? "task";
  const columnName = (id: UniqueIdentifier | undefined, cols: Columns) => {
    if (id === undefined) return "";
    const status = containerOf(id, cols);
    return status ? STATUS_LABEL[status] : "";
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setDrag({ columns: base, forTasks: tasks });
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    setDrag((current) => {
      const cols = current?.columns ?? base;
      const from = containerOf(active.id, cols);
      const to = containerOf(over.id, cols);
      if (!from || !to || from === to) return current;
      const id = String(active.id);
      const target = cols[to];
      const overIndex = target.indexOf(String(over.id));
      const insertAt = overIndex >= 0 ? overIndex : target.length;
      return {
        forTasks: tasks,
        columns: {
          ...cols,
          [from]: cols[from].filter((x) => x !== id),
          [to]: [...target.slice(0, insertAt), id, ...target.slice(insertAt)],
        },
      };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    const cols = drag?.columns ?? base;
    const id = String(active.id);
    const to = over ? containerOf(over.id, cols) : null;
    if (!over || !to) {
      setDrag(null);
      return;
    }
    let list = cols[to];
    const from = list.indexOf(id);
    const overIndex = list.indexOf(String(over.id));
    if (from >= 0 && overIndex >= 0 && from !== overIndex) list = arrayMove(list, from, overIndex);
    const index = list.indexOf(id);
    const original = byId.get(id);
    const unchanged = original?.status === to && base[to].indexOf(id) === index;
    if (!original || unchanged || index < 0) {
      setDrag(null);
      return;
    }
    const others = list.filter((x) => x !== id);
    const withSelf = [...others.slice(0, index), id, ...others.slice(index)];
    setDrag({ columns: { ...cols, [to]: withSelf }, forTasks: tasks });
    onMove([{ id, status: to, position: positionAt(withSelf, index, byId) }]);
  };

  const activeTask = activeId ? byId.get(activeId) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setDrag(null);
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            "To move a task, press space or enter. Use the arrow keys to move it between positions and columns, press space or enter again to drop it, or escape to cancel.",
        },
        announcements: {
          onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
          onDragOver: ({ active, over }) =>
            over ? `${titleOf(active.id)} is over ${columnName(over.id, columns)}.` : `${titleOf(active.id)} is no longer over a column.`,
          onDragEnd: ({ active, over }) =>
            over ? `${titleOf(active.id)} was dropped in ${columnName(over.id, columns)}.` : `${titleOf(active.id)} was dropped.`,
          onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
        },
      }}
    >
      <div
        className="-mx-1 grid auto-cols-[minmax(15.5rem,1fr)] grid-flow-col gap-3 overflow-x-auto px-1 pb-2"
        aria-label="Task board"
        role="region"
      >
        {TASK_STATUSES.filter((s) => statuses.includes(s.value)).map((status) => (
          <BoardColumn
            key={status.value}
            status={status.value}
            label={status.label}
            dot={status.dot}
            ids={columns[status.value]}
            byId={byId}
            timeZone={timeZone}
            onOpen={onOpen}
            onAdd={() => onAdd(status.value)}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {activeTask ? <TaskCardBody task={activeTask} timeZone={timeZone} overlay /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function BoardColumn({
  status,
  label,
  dot,
  ids,
  byId,
  timeZone,
  onOpen,
  onAdd,
}: {
  status: TaskStatus;
  label: string;
  dot: string;
  ids: string[];
  byId: Map<string, Task>;
  timeZone: string;
  onOpen: (task: Task) => void;
  onAdd: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${status}` });
  return (
    <section
      aria-label={label}
      data-column={status}
      className={cn("flex min-h-40 flex-col rounded-lg border bg-muted/30", isOver && "border-brand/50 bg-brand/5")}
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden className={`size-2 rounded-full ${dot}`} />
          {label}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">{ids.length}</span>
        </h2>
        <Button variant="ghost" size="icon-xs" aria-label={`Add task to ${label}`} onClick={onAdd}>
          <Plus />
        </Button>
      </header>
      <SortableContext id={status} items={ids} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2" aria-label={`${label} tasks`}>
          {ids.map((id) => {
            const task = byId.get(id);
            return task ? <SortableTaskCard key={id} task={task} timeZone={timeZone} onOpen={() => onOpen(task)} /> : null;
          })}
          {ids.length === 0 && (
            <li className="flex flex-1 items-center justify-center rounded-md border border-dashed px-2 py-6 text-center text-xs text-muted-foreground">
              Drop tasks here
            </li>
          )}
        </ul>
      </SortableContext>
    </section>
  );
}

function SortableTaskCard({ task, timeZone, onOpen }: { task: Task; timeZone: string; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "opacity-40")}
      data-task-id={task.id}
    >
      <TaskCardBody
        task={task}
        timeZone={timeZone}
        onOpen={onOpen}
        handle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Move ${task.title}`}
            className="-ml-1 mt-0.5 shrink-0 cursor-grab touch-none rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing"
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        }
      />
    </li>
  );
}

function TaskCardBody({
  task,
  timeZone,
  onOpen,
  handle,
  overlay = false,
}: {
  task: Task;
  timeZone: string;
  onOpen?: () => void;
  handle?: React.ReactNode;
  overlay?: boolean;
}) {
  const overdue = task.overdue && task.status !== "done";
  return (
    <div
      className={cn(
        "rounded-md border bg-card p-2.5 shadow-xs",
        overdue && "border-danger/40",
        overlay && "rotate-1 shadow-lg ring-2 ring-brand/40",
      )}
    >
      <div className="flex items-start gap-1.5">
        {handle ?? <GripVertical className="-ml-1 mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            "min-w-0 flex-1 rounded-sm text-left text-sm font-medium break-words hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
            task.status === "done" && "text-muted-foreground line-through",
          )}
        >
          {task.title}
        </button>
        {task.visibility === "private" && <Lock className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-label="Private" />}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5">
        <PriorityPill priority={task.priority} />
        <DueLabel task={task} timeZone={timeZone} />
        <SourceLink task={task} />
        {task.assignee && (
          <Avatar className="ml-auto size-5" title={`Assigned to ${task.assignee.full_name}`}>
            <AvatarFallback className="text-[9px]">{initials(task.assignee.full_name)}</AvatarFallback>
          </Avatar>
        )}
      </div>
    </div>
  );
}
