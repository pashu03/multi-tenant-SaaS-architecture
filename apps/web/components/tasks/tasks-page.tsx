"use client";

import { Kanban, LayoutList, ListTodo, Lock, Plus, Search, Sparkles } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/api/errors";
import type { Task, TaskFilters, TaskStatus } from "@/lib/api/types";
import { initials } from "@/lib/format";
import { useReorderTasks, useTasks, useTimeZone, useUpdateTask } from "@/lib/productivity-queries";
import { useUIEvents } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";
import { SuggestTasksDialog } from "./suggest-tasks-dialog";
import { TaskBoard } from "./task-board";
import { TaskDialog } from "./task-dialog";
import { DueLabel, PriorityPill, SourceLink, StatusPill, TASK_STATUSES } from "./task-shared";

type View = "board" | "list";
const ALL = "all";

export function TasksPage() {
  const { workspaceId } = useWorkspaceContext();
  const tz = useTimeZone();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: View = params.get("view") === "list" ? "list" : "board";
  const openTaskId = params.get("task");

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<TaskStatus | typeof ALL>(ALL);
  const [assignee, setAssignee] = useState<"me" | typeof ALL>(ALL);
  const [due, setDue] = useState<"overdue" | "today" | "week" | typeof ALL>(ALL);
  const q = useDeferredValue(query.trim());
  const filters = useMemo<TaskFilters>(() => {
    const f: TaskFilters = {};
    if (status !== ALL) f.status = status;
    if (assignee !== ALL) f.assignee = assignee;
    if (due !== ALL) f.due = due;
    if (q) f.q = q;
    return f;
  }, [status, assignee, due, q]);
  const filtered = Object.keys(filters).length > 0;

  const tasks = useTasks(workspaceId, filters);
  const allTasks = useTasks(workspaceId, {}, Boolean(openTaskId));
  const reorder = useReorderTasks(workspaceId, filters);

  const createOpen = useUIEvents((s) => s.createTaskOpen);
  const setCreateOpen = useUIEvents((s) => s.setCreateTaskOpen);
  const [createStatus, setCreateStatus] = useState<TaskStatus>("todo");
  const [suggesting, setSuggesting] = useState(false);

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (value) next.set(key, value);
      else next.delete(key);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const openTask =
    (openTaskId && (tasks.data?.find((t) => t.id === openTaskId) ?? allTasks.data?.find((t) => t.id === openTaskId))) ||
    null;
  const missingTask = Boolean(openTaskId) && allTasks.isSuccess && !openTask;

  useEffect(() => {
    if (missingTask) {
      toast.error("That task no longer exists or isn't shared with you.");
      setParam("task", null);
    }
  }, [missingTask, setParam]);

  const statuses = status === ALL ? TASK_STATUSES.map((s) => s.value) : [status];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks"
        description="Your to-dos and the workspace's shared tasks, with priorities, due dates and reminders."
        actions={
          <>
            <Button variant="outline" onClick={() => setSuggesting(true)}>
              <Sparkles /> Suggest from text
            </Button>
            <Button
              onClick={() => {
                setCreateStatus("todo");
                setCreateOpen(true);
              }}
            >
              <Plus /> New task
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="pl-8"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus | typeof ALL)}>
            <SelectTrigger className="w-full sm:w-36" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {TASK_STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={assignee} onValueChange={(v) => setAssignee(v as "me" | typeof ALL)}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by assignee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Everyone</SelectItem>
              <SelectItem value="me">Assigned to me</SelectItem>
            </SelectContent>
          </Select>
          <Select value={due} onValueChange={(v) => setDue(v as typeof due)}>
            <SelectTrigger className="w-full sm:w-36" aria-label="Filter by due date">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any due date</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
              <SelectItem value="today">Due today</SelectItem>
              <SelectItem value="week">Due this week</SelectItem>
            </SelectContent>
          </Select>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={view}
            onValueChange={(v) => v && setParam("view", v === "board" ? null : v)}
            aria-label="Layout"
            className="col-span-2 justify-self-start lg:ml-auto"
          >
            <ToggleGroupItem value="board" aria-label="Board view">
              <Kanban /> Board
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label="List view">
              <LayoutList /> List
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>

      {tasks.isPending ? (
        <TableSkeleton rows={5} columns={4} />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
      ) : tasks.data.length === 0 && (filtered || view === "list") ? (
        <EmptyState
          icon={ListTodo}
          title={filtered ? "No tasks match" : "No tasks yet"}
          description={
            filtered
              ? "Try another search or filter."
              : "Create a task, or paste meeting notes and let the AI suggest action items."
          }
          action={
            !filtered ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus /> Create your first task
              </Button>
            ) : undefined
          }
        />
      ) : view === "board" ? (
        <TaskBoard
          tasks={tasks.data}
          statuses={statuses}
          timeZone={tz}
          onOpen={(t) => setParam("task", t.id)}
          onAdd={(s) => {
            setCreateStatus(s);
            setCreateOpen(true);
          }}
          onMove={(moves) => reorder.mutate(moves, { onError: (error) => toast.error(errorMessage(error)) })}
        />
      ) : (
        <TaskList tasks={tasks.data} timeZone={tz} onOpen={(t) => setParam("task", t.id)} />
      )}

      <TaskDialog open={createOpen} onOpenChange={setCreateOpen} defaults={{ status: createStatus }} />
      <TaskDialog open={Boolean(openTask)} onOpenChange={(o) => !o && setParam("task", null)} task={openTask} />
      <SuggestTasksDialog open={suggesting} onOpenChange={setSuggesting} />
    </div>
  );
}

function TaskList({ tasks, timeZone, onOpen }: { tasks: Task[]; timeZone: string; onOpen: (task: Task) => void }) {
  const { workspaceId } = useWorkspaceContext();
  const update = useUpdateTask(workspaceId);
  const order = new Map(TASK_STATUSES.map((s, i) => [s.value, i]));
  const sorted = [...tasks].sort(
    (a, b) => (order.get(a.status) ?? 0) - (order.get(b.status) ?? 0) || a.position - b.position,
  );

  return (
    <ul className="divide-y rounded-lg border" aria-label="Tasks">
      {sorted.map((task) => {
        const overdue = task.overdue && task.status !== "done";
        return (
          <li
            key={task.id}
            className={cn("flex items-start gap-3 px-3 py-2.5", overdue && "bg-danger/5")}
            data-task-id={task.id}
          >
            <Checkbox
              className="mt-0.5"
              checked={task.status === "done"}
              aria-label={task.status === "done" ? `Reopen ${task.title}` : `Mark ${task.title} done`}
              disabled={update.isPending}
              onCheckedChange={(v) =>
                update.mutate(
                  { id: task.id, status: v === true ? "done" : "todo" },
                  { onError: (error) => toast.error(errorMessage(error)) },
                )
              }
            />
            <div className="min-w-0 flex-1 space-y-1">
              <button
                type="button"
                onClick={() => onOpen(task)}
                className={cn(
                  "rounded-sm text-left text-sm font-medium break-words hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                  task.status === "done" && "text-muted-foreground line-through",
                )}
              >
                {task.title}
              </button>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusPill status={task.status} />
                <PriorityPill priority={task.priority} />
                <DueLabel task={task} timeZone={timeZone} />
                <SourceLink task={task} />
                {task.visibility === "private" && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock className="size-3" aria-hidden /> Private
                  </span>
                )}
              </div>
            </div>
            {task.assignee && (
              <Avatar className="size-6 shrink-0" title={`Assigned to ${task.assignee.full_name}`}>
                <AvatarFallback className="text-[10px]">{initials(task.assignee.full_name)}</AvatarFallback>
              </Avatar>
            )}
          </li>
        );
      })}
    </ul>
  );
}
