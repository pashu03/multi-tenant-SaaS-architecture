"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { useMe } from "@/lib/queries";
import { safeTimeZone } from "@/lib/tz";
import { calendarApi, memoryApi, notificationsApi, tasksApi } from "@/lib/api/endpoints";
import type {
  AvailabilityInput,
  CalendarEventInput,
  MemoryInput,
  MemoryKind,
  MemoryList,
  NotificationPreferences,
  Task,
  TaskFilters,
  TaskInput,
  TaskMove,
} from "@/lib/api/types";

export const productivityKeys = {
  memories: (wsId: string) => ["workspace", wsId, "memories"] as const,
  tasksAll: (wsId: string) => ["workspace", wsId, "tasks"] as const,
  tasks: (wsId: string, filters: TaskFilters) => ["workspace", wsId, "tasks", filters] as const,
  calendarAll: (wsId: string) => ["workspace", wsId, "calendar"] as const,
  calendar: (wsId: string, start: string, end: string) => ["workspace", wsId, "calendar", start, end] as const,
  notificationsAll: (wsId: string) => ["workspace", wsId, "notifications"] as const,
  notifications: (wsId: string, unread: boolean) => ["workspace", wsId, "notifications", "list", unread] as const,
  notificationCount: (wsId: string) => ["workspace", wsId, "notifications", "count"] as const,
  notificationPreferences: (wsId: string) => ["workspace", wsId, "notification-preferences"] as const,
};

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

// ---------------------------------------------------------------- AI memory

export function useMemories(wsId: string) {
  return useQuery({
    queryKey: productivityKeys.memories(wsId),
    queryFn: () => memoryApi.list(wsId),
    enabled: Boolean(wsId),
    retry: noRetryOn4xx,
  });
}

function useInvalidateMemories(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productivityKeys.memories(wsId) });
}

export function useCreateMemory(wsId: string) {
  const invalidate = useInvalidateMemories(wsId);
  return useMutation({ mutationFn: (body: MemoryInput) => memoryApi.create(wsId, body), onSuccess: invalidate });
}

export function useUpdateMemory(wsId: string) {
  const invalidate = useInvalidateMemories(wsId);
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; kind?: MemoryKind; content?: string; enabled?: boolean }) =>
      memoryApi.update(wsId, id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteMemory(wsId: string) {
  const invalidate = useInvalidateMemories(wsId);
  return useMutation({ mutationFn: (id: string) => memoryApi.remove(wsId, id), onSuccess: invalidate });
}

export function useDeleteAllMemories(wsId: string) {
  const invalidate = useInvalidateMemories(wsId);
  return useMutation({ mutationFn: () => memoryApi.removeAll(wsId), onSuccess: invalidate });
}

export function useMemorySettings(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => memoryApi.settings(wsId, enabled),
    onSuccess: ({ enabled }) =>
      qc.setQueryData<MemoryList>(productivityKeys.memories(wsId), (old) => (old ? { ...old, enabled } : old)),
  });
}

export function useSuggestMemories(wsId: string) {
  return useMutation({ mutationFn: (conversationId: string) => memoryApi.suggest(wsId, conversationId) });
}

// ---------------------------------------------------------------- Tasks

export function useTasks(wsId: string, filters: TaskFilters, enabled = true) {
  return useQuery({
    queryKey: productivityKeys.tasks(wsId, filters),
    queryFn: () => tasksApi.list(wsId, filters),
    enabled: Boolean(wsId) && enabled,
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
  });
}

function useInvalidateTasks(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productivityKeys.tasksAll(wsId) });
}

export function useCreateTask(wsId: string) {
  const invalidate = useInvalidateTasks(wsId);
  return useMutation({ mutationFn: (body: TaskInput) => tasksApi.create(wsId, body), onSuccess: invalidate });
}

export function useUpdateTask(wsId: string) {
  const invalidate = useInvalidateTasks(wsId);
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<TaskInput> & { id: string }) => tasksApi.update(wsId, id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteTask(wsId: string) {
  const invalidate = useInvalidateTasks(wsId);
  return useMutation({ mutationFn: (id: string) => tasksApi.remove(wsId, id), onSuccess: invalidate });
}

/** Kanban drag & drop: optimistic update of the current list, then the server's answer. */
export function useReorderTasks(wsId: string, filters: TaskFilters) {
  const qc = useQueryClient();
  const key = productivityKeys.tasks(wsId, filters);
  return useMutation({
    mutationFn: (moves: TaskMove[]) => tasksApi.reorder(wsId, moves),
    onMutate: async (moves) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<Task[]>(key);
      if (previous) {
        const byId = new Map(moves.map((m) => [m.id, m]));
        qc.setQueryData<Task[]>(
          key,
          previous.map((t) => {
            const move = byId.get(t.id);
            return move ? { ...t, status: move.status, position: move.position } : t;
          }),
        );
      }
      return { previous };
    },
    onError: (_error, _moves, context) => {
      if (context?.previous) qc.setQueryData(key, context.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: productivityKeys.tasksAll(wsId) }),
  });
}

export function useSuggestTasks(wsId: string) {
  return useMutation({ mutationFn: (text: string) => tasksApi.suggest(wsId, text) });
}

// ---------------------------------------------------------------- Calendar

export function useCalendarEvents(wsId: string, start: string, end: string) {
  return useQuery({
    queryKey: productivityKeys.calendar(wsId, start, end),
    queryFn: () => calendarApi.events(wsId, { start, end, sources: ["omnidesk", "google"] }),
    enabled: Boolean(wsId && start && end),
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
  });
}

function useInvalidateCalendar(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productivityKeys.calendarAll(wsId) });
}

export function useCreateEvent(wsId: string) {
  const invalidate = useInvalidateCalendar(wsId);
  return useMutation({ mutationFn: (body: CalendarEventInput) => calendarApi.create(wsId, body), onSuccess: invalidate });
}

export function useUpdateEvent(wsId: string) {
  const invalidate = useInvalidateCalendar(wsId);
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<CalendarEventInput> & { id: string }) => calendarApi.update(wsId, id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteEvent(wsId: string) {
  const invalidate = useInvalidateCalendar(wsId);
  return useMutation({ mutationFn: (id: string) => calendarApi.remove(wsId, id), onSuccess: invalidate });
}

export function useAvailability(wsId: string) {
  return useMutation({ mutationFn: (body: AvailabilityInput) => calendarApi.availability(wsId, body) });
}

// ---------------------------------------------------------------- Notifications

export const NOTIFICATION_POLL_MS = 30_000;

/** Unread count — polled every 30 s and on window focus. Fails quietly (the bell just shows no badge). */
export function useNotificationCount(wsId: string) {
  return useQuery({
    queryKey: productivityKeys.notificationCount(wsId),
    queryFn: () => notificationsApi.count(wsId),
    enabled: Boolean(wsId),
    refetchInterval: NOTIFICATION_POLL_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function useNotifications(wsId: string, unread: boolean, enabled = true) {
  return useInfiniteQuery({
    queryKey: productivityKeys.notifications(wsId, unread),
    queryFn: ({ pageParam }) => notificationsApi.list(wsId, { unread, limit: 20, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: Boolean(wsId) && enabled,
    retry: noRetryOn4xx,
  });
}

function useInvalidateNotifications(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productivityKeys.notificationsAll(wsId) });
}

export function useMarkNotificationRead(wsId: string) {
  const invalidate = useInvalidateNotifications(wsId);
  return useMutation({ mutationFn: (id: string) => notificationsApi.markRead(wsId, id), onSuccess: invalidate });
}

export function useMarkAllNotificationsRead(wsId: string) {
  const invalidate = useInvalidateNotifications(wsId);
  return useMutation({ mutationFn: () => notificationsApi.markAllRead(wsId), onSuccess: invalidate });
}

export function useDeleteNotification(wsId: string) {
  const invalidate = useInvalidateNotifications(wsId);
  return useMutation({ mutationFn: (id: string) => notificationsApi.remove(wsId, id), onSuccess: invalidate });
}

export function useNotificationPreferences(wsId: string) {
  return useQuery({
    queryKey: productivityKeys.notificationPreferences(wsId),
    queryFn: () => notificationsApi.preferences(wsId),
    enabled: Boolean(wsId),
    retry: noRetryOn4xx,
  });
}

export function useUpdateNotificationPreferences(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NotificationPreferences) => notificationsApi.updatePreferences(wsId, body),
    onSuccess: (prefs) => qc.setQueryData(productivityKeys.notificationPreferences(wsId), prefs),
  });
}

// ---------------------------------------------------------------- Time zone

/** The signed-in person's time zone (from their profile), validated, falling back to the browser's. */
export function useTimeZone(): string {
  const me = useMe();
  return safeTimeZone(me.data?.timezone);
}
