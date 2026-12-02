"use client";

import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

/** localStorage that never throws (private mode, blocked storage, SSR). */
const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      window.localStorage.setItem(name, value);
    } catch {
      /* storage unavailable — preferences simply won't persist */
    }
  },
  removeItem: (name) => {
    try {
      window.localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

export const OVERVIEW_WIDGETS = [
  "mcp_health",
  "tool_registry",
  "executions",
  "approvals",
  "recent_executions",
  "recent_activity",
  "plan_usage",
  "quick_actions",
  "email",
  "calendar",
  "github",
  "briefing",
] as const;

export type OverviewWidgetKey = (typeof OVERVIEW_WIDGETS)[number];

interface UIState {
  sidebarCollapsed: boolean;
  lastWorkspaceId: string | null;
  widgetOrder: OverviewWidgetKey[];
  hiddenWidgets: OverviewWidgetKey[];
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  setLastWorkspaceId: (id: string | null) => void;
  toggleWidget: (key: OverviewWidgetKey) => void;
  moveWidget: (key: OverviewWidgetKey, direction: -1 | 1) => void;
  resetWidgets: () => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      lastWorkspaceId: null,
      widgetOrder: [...OVERVIEW_WIDGETS],
      hiddenWidgets: [],
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setLastWorkspaceId: (lastWorkspaceId) => set({ lastWorkspaceId }),
      toggleWidget: (key) =>
        set((s) => ({
          hiddenWidgets: s.hiddenWidgets.includes(key)
            ? s.hiddenWidgets.filter((k) => k !== key)
            : [...s.hiddenWidgets, key],
        })),
      moveWidget: (key, direction) =>
        set((s) => {
          const order = [...s.widgetOrder];
          const index = order.indexOf(key);
          const target = index + direction;
          if (index < 0 || target < 0 || target >= order.length) return s;
          [order[index], order[target]] = [order[target], order[index]];
          return { widgetOrder: order };
        }),
      resetWidgets: () => set({ widgetOrder: [...OVERVIEW_WIDGETS], hiddenWidgets: [] }),
    }),
    {
      name: "omnidesk-ui",
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      skipHydration: true,
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        lastWorkspaceId: s.lastWorkspaceId,
        widgetOrder: s.widgetOrder,
        hiddenWidgets: s.hiddenWidgets,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<UIState>;
        // Keep any widgets added in newer releases and drop unknown ones.
        const known = new Set<string>(OVERVIEW_WIDGETS);
        const order = (p.widgetOrder ?? []).filter((k) => known.has(k));
        for (const key of OVERVIEW_WIDGETS) if (!order.includes(key)) order.push(key);
        return {
          ...current,
          ...p,
          widgetOrder: order,
          hiddenWidgets: (p.hiddenWidgets ?? []).filter((k) => known.has(k)),
        };
      },
    },
  ),
);

/** Reactive flag that flips to true once persisted UI preferences have been loaded. */
export function useUIHydrated(): boolean {
  return useSyncExternalStore(
    (onChange) => useUIStore.persist.onFinishHydration(onChange),
    () => useUIStore.persist.hasHydrated(),
    () => false,
  );
}

/** Transient (non-persisted) UI events, e.g. command palette → "Add MCP server". */
interface UIEvents {
  commandOpen: boolean;
  createServerOpen: boolean;
  createWorkflowOpen: boolean;
  createWorkspaceOpen: boolean;
  mobileNavOpen: boolean;
  notificationsOpen: boolean;
  createTaskOpen: boolean;
  findSlotOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  setCreateServerOpen: (open: boolean) => void;
  setCreateWorkflowOpen: (open: boolean) => void;
  setCreateWorkspaceOpen: (open: boolean) => void;
  setMobileNavOpen: (open: boolean) => void;
  setNotificationsOpen: (open: boolean) => void;
  setCreateTaskOpen: (open: boolean) => void;
  setFindSlotOpen: (open: boolean) => void;
}

export const useUIEvents = create<UIEvents>()((set) => ({
  commandOpen: false,
  createServerOpen: false,
  createWorkflowOpen: false,
  createWorkspaceOpen: false,
  mobileNavOpen: false,
  notificationsOpen: false,
  createTaskOpen: false,
  findSlotOpen: false,
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setCreateServerOpen: (createServerOpen) => set({ createServerOpen }),
  setCreateWorkflowOpen: (createWorkflowOpen) => set({ createWorkflowOpen }),
  setCreateWorkspaceOpen: (createWorkspaceOpen) => set({ createWorkspaceOpen }),
  setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
  setNotificationsOpen: (notificationsOpen) => set({ notificationsOpen }),
  setCreateTaskOpen: (createTaskOpen) => set({ createTaskOpen }),
  setFindSlotOpen: (findSlotOpen) => set({ findSlotOpen }),
}));
