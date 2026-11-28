import { Skeleton } from "@/components/ui/skeleton";

export function AuthFallback() {
  return (
    <div className="w-full max-w-sm rounded-xl border bg-card p-6 sm:p-7" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="mt-2 h-4 w-1/2" />
      <div className="mt-6 space-y-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    </div>
  );
}
