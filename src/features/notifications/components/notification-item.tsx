"use client";

import { useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { ActivityItem } from "@/components/activity-item";
import { errorMessage } from "@/lib/errors";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import {
  NOTIFICATION_ICONS,
  formatCompanyNotificationTime,
  formatNotificationTime,
  notificationHref,
} from "../lib/notification-display";

/**
 * Marking notifications read from a list: one at a time, with the failure kept
 * for the list to show. The reactive list and unread count show the result.
 */
export function useNotificationReads() {
  const markRead = useMutation(api.notifications.markRead);
  const [pending, setPending] = useState<Id<"notifications"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** For a notification with no page: marks it read and waits, so a failure can be shown. */
  async function markOne(notification: Doc<"notifications">) {
    if (notification.isRead || pending !== null) return;
    setPending(notification._id);
    setError(null);
    try {
      await markRead({ notificationId: notification._id });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(null);
    }
  }

  /**
   * Opening a notification's page marks it read without waiting: the page
   * changes, and a failed write just leaves it unread for next time.
   */
  function markOnNavigate(notification: Doc<"notifications">) {
    if (!notification.isRead) {
      markRead({ notificationId: notification._id }).catch(() => undefined);
    }
  }

  return { pending, error, markOne, markOnNavigate };
}

/**
 * One notification as an Activity Item. It links to its page when it has one;
 * an unread one without a page is a button that marks it read.
 */
export function NotificationItem({
  notification,
  reads,
  onNavigate,
  showDescription = true,
  company,
}: {
  notification: Doc<"notifications">;
  reads: ReturnType<typeof useNotificationReads>;
  /** Runs when the notification opens its page, e.g. to close the panel. */
  onNavigate?: () => void;
  /** Home's card shows titles only; the panel shows the body too. */
  showDescription?: boolean;
  /**
   * Company members see relative times against `now`, and the title leaves room
   * for the row's options menu, which the panel places over the item.
   */
  company?: { now: number };
}) {
  const unread = !notification.isRead;
  const href = notificationHref(notification);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    void reads.markOne(notification);
  }

  const item = (
    <ActivityItem
      icon={NOTIFICATION_ICONS[notification.type]}
      title={
        company ? <span className="block pr-6">{notification.title}</span> : notification.title
      }
      description={showDescription ? notification.body : undefined}
      timestamp={
        company
          ? formatCompanyNotificationTime(notification._creationTime, company.now)
          : formatNotificationTime(notification._creationTime)
      }
      status={
        !unread ? "read" : notification.type === "submissionChangesRequested" ? "warning" : "unread"
      }
      showMenu={false}
      {...(unread && href === null
        ? {
            role: "button",
            tabIndex: 0,
            "aria-label": `${notification.title}. Mark as read`,
            "aria-disabled": reads.pending !== null,
            onClick: () => void reads.markOne(notification),
            onKeyDown,
            className: cn("cursor-pointer", focusRing),
          }
        : {})}
    />
  );
  if (href === null) return item;
  return (
    <Link
      href={href}
      onClick={() => {
        reads.markOnNavigate(notification);
        onNavigate?.();
      }}
      className={cn("block rounded-lg transition-colors hover:bg-gray-50/60", focusRing)}
    >
      {item}
    </Link>
  );
}
