"use client";

import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { notificationsPanel } from "../hooks/use-notifications-panel";
import { formatUnreadCount } from "../lib/notification-display";
import { NotificationItem, useNotificationReads } from "./notification-item";

// The design shows the newest four; the bell's panel has the rest.
const SHOWN = 4;

/**
 * Home's newest notifications, titles only, with the unread count beside the
 * heading. "View all" opens the bell's panel on its Unreads filter.
 */
export function NotificationsCard() {
  const unreadCount = useQuery(api.notifications.unreadCount, {});
  const { results, status } = usePaginatedQuery(
    api.notifications.list,
    {},
    { initialNumItems: SHOWN },
  );
  const reads = useNotificationReads();
  const shown = results.slice(0, SHOWN);
  const loading = status === "LoadingFirstPage";

  return (
    <Panel
      title="Notifications"
      count={
        unreadCount ? (
          <>
            {formatUnreadCount(unreadCount)}
            <span className="sr-only"> unread</span>
          </>
        ) : undefined
      }
      description="Keep up to date with current notifications"
    >
      {reads.error && (
        <p role="alert" className="text-body-sm text-red-600">
          {reads.error}
        </p>
      )}
      {loading ? (
        <div aria-busy className="flex flex-col gap-2">
          <span role="status" className="sr-only">
            Loading notifications…
          </span>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="py-4 text-body-sm text-gray-500">No notifications yet.</p>
      ) : (
        <ul aria-label="Recent notifications" className="flex flex-col gap-2">
          {shown.map((notification) => (
            <li key={notification._id}>
              <NotificationItem notification={notification} reads={reads} showDescription={false} />
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="primary-subtle"
        className="self-start"
        onClick={(event) =>
          notificationsPanel.open({ unreadOnly: true, opener: event.currentTarget })
        }
      >
        View all notifications
      </Button>
    </Panel>
  );
}
