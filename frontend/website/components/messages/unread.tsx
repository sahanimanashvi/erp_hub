"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { NOTIFICATIONS_CHANGED } from "@skolar/ui";

/** The sidebar badge's query; Messages invalidates it when it marks a thread read. */
export const MSG_UNREAD_KEY = ["msg-unread"] as const;

/**
 * How many messages the caller has not read, across every thread.
 *
 * Teacher TEST 2 BUG-001: a parent wrote and the teacher saw nothing change
 * anywhere but the bell. This is the count behind the Messages entry in each
 * portal's sidebar. It polls, refetches when the tab comes back, and follows the
 * bell's "something changed" event, so opening the thread clears it at once.
 */
export function useUnreadMessages(): number {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: MSG_UNREAD_KEY,
    queryFn: () => api.messagesUnread(),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
    // A role without messaging answers 403; the badge just stays away.
    retry: false,
  });
  useEffect(() => {
    const refresh = () => void qc.invalidateQueries({ queryKey: MSG_UNREAD_KEY });
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
  }, [qc]);
  return q.data?.unread ?? 0;
}

/** The count as a small pill beside a nav label; nothing when there is none. */
export function UnreadMessagesBadge() {
  const n = useUnreadMessages();
  if (n <= 0) return null;
  return (
    <span
      aria-label={`${n} unread message${n === 1 ? "" : "s"}`}
      className="ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-accent-500 px-1.5 text-[10px] font-bold text-white"
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}
