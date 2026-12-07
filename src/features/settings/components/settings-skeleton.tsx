import { Skeleton } from "@/components/ui/skeleton";

/** The shape of a panel while its data loads. */
export function SettingsSkeleton({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col gap-6">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="flex items-center gap-4">
        <Skeleton circle className="size-16" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}
