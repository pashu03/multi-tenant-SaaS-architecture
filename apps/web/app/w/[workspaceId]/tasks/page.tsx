import type { Metadata } from "next";
import { Suspense } from "react";
import { TableSkeleton } from "@/components/common/states";
import { TasksPage } from "@/components/tasks/tasks-page";

export const metadata: Metadata = { title: "Tasks" };

export default function TasksRoute() {
  return (
    <Suspense fallback={<TableSkeleton rows={5} columns={4} />}>
      <TasksPage />
    </Suspense>
  );
}
