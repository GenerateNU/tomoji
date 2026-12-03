"use client";

import { Popover } from "@base-ui/react/popover";
import { RiCloseLine, RiNotification2Line } from "@remixicon/react";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { FilterChip } from "@/components/filter-chip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStablePaginatedQuery } from "@/hooks/use-stable-paginated-query";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { notificationsPanel, useNotificationsPanel } from "../hooks/use-notifications-panel";
import { formatUnreadCount } from "../lib/notification-display";
import { NotificationItem, useNotificationReads } from "./notification-item";

const PAGE_SIZE = 20;

/**
 * Figma "Notification Bell": opens the notifications panel, with a dot while
 * anything is unread. Other parts of the page can open the same panel through
 * `notificationsPanel.open`.
 */
export function NotificationBell() {
  const { isAuthenticated } = useConvexAuth();
  const unreadCount = useQuery(api.notifications.unreadCount, isAuthenticated ? {} : "skip");
  const { open, opener } = useNotificationsPanel();
  const hasUnread = (unreadCount ?? 0) > 0;

  return (
    <Popover.Root open={open} onOpenChange={notificationsPanel.setOpen}>
      <Popover.Trigger
        aria-label={
          hasUnread
            ? `Notifications, ${formatUnreadCount(unreadCount ?? 0)} unread`
            : "Notifications"
        }
        className={cn(
          "relative inline-flex size-8 cursor-pointer items-center justify-center rounded text-gray-950 transition-colors hover:text-gray-700",
          focusRing,
        )}
      >
        <RiNotification2Line {...iconProps} />
        {hasUnread ? (
          <span
            aria-hidden
            className="absolute top-2 right-2 size-1.5 rounded-full border border-white bg-blue-primary"
          />
        ) : null}
      </Popover.Trigger>
      {/* Kept mounted while closed, so reopening shows the list at once instead of a skeleton. */}
      <Popover.Portal keepMounted>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={16}>
          <Popover.Popup
            // Opened from elsewhere on the page, focus goes back there, not to the bell.
            finalFocus={opener ? { current: opener } : true}
            className="flex max-h-[min(729px,var(--available-height))] w-[min(427px,calc(100vw-2rem))] flex-col gap-4 overflow-hidden rounded-lg bg-gray-0 p-6 text-gray-950 shadow-[0_0_20px_rgb(0_0_0/0.15)] outline-none"
          >
            <NotificationsPanelContent
              unreadCount={unreadCount}
              onNavigate={() => notificationsPanel.setOpen(false)}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The panel body: header, the Unreads filter, and the viewer's notifications newest first. */
function NotificationsPanelContent({
  unreadCount,
  onNavigate,
}: {
  unreadCount: number | undefined;
  /** Closes the panel when a notification opens its page. */
  onNavigate: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const { unreadOnly } = useNotificationsPanel();
  // The cursor belongs to the filter, and the query restarts when the args change.
  // Until the new filter's first page arrives, the old rows stay on screen, dimmed.
  const { results, status, loadMore, isStale } = useStablePaginatedQuery(
    api.notifications.list,
    isAuthenticated ? (unreadOnly ? { isRead: false } : {}) : "skip",
    { initialNumItems: PAGE_SIZE },
  );
  const reads = useNotificationReads();
  const loading = !isAuthenticated || (status === "LoadingFirstPage" && !isStale);

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <Popover.Title className="text-heading-sm text-gray-950">Notifications</Popover.Title>
        <Popover.Close
          aria-label="Close notifications"
          className={cn(
            "cursor-pointer rounded text-gray-500 transition-colors hover:text-gray-950",
            focusRing,
          )}
        >
          <RiCloseLine {...iconProps} />
        </Popover.Close>
      </div>
      <div>
        <FilterChip
          selected={unreadOnly}
          showClear={false}
          onPressedChange={notificationsPanel.setUnreadOnly}
          count={unreadCount === undefined ? undefined : formatUnreadCount(unreadCount)}
        >
          Unreads
        </FilterChip>
      </div>
      <p role="status" className="sr-only">
        {loading ? "Loading notifications…" : ""}
      </p>
      {reads.error ? (
        <p role="alert" className="text-body-sm text-red-600">
          {reads.error}
        </p>
      ) : null}
      {loading ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-24 rounded-lg" />
          ))}
        </div>
      ) : results.length === 0 ? (
        <p className="py-6 text-center text-body-sm text-gray-500">
          {unreadOnly ? "No unread notifications." : "No notifications yet."}
        </p>
      ) : (
        <div
          aria-busy={isStale}
          className={cn(
            "-mx-6 -mb-6 flex min-h-0 flex-col gap-2 overflow-y-auto px-6 pb-6 transition-opacity",
            isStale && "opacity-60",
          )}
        >
          <ul className="flex flex-col gap-2">
            {results.map((notification) => (
              <li key={notification._id}>
                <NotificationItem
                  notification={notification}
                  reads={reads}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
          {/* A stale page's cursor belongs to the old filter, so wait for the new one. */}
          {status !== "Exhausted" && !isStale ? (
            <Button
              variant="secondary-ghost"
              className="min-h-11 self-start"
              disabled={status === "LoadingMore"}
              onClick={() => loadMore(PAGE_SIZE)}
            >
              {status === "LoadingMore" ? "Loading more…" : "Load more"}
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
}
