"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

type Router = ReturnType<typeof useRouter>;

/**
 * Replaces the URL without `param`, keeping the rest of the query string.
 * Reads `window.location` rather than `useSearchParams`, which would put every
 * caller's page behind a Suspense boundary just to drop one parameter.
 */
export function dropQueryParam(router: Router, pathname: string, param: string) {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(param)) return;
  params.delete(param);
  const query = params.toString();
  router.replace(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
}

/**
 * Opens the item a link names in its query string, such as a notification's
 * `/opportunities?opportunity=<id>`. The page reads `param` and passes its value
 * in as `linkedId`; `onOpen` runs on the first render and again whenever the
 * link changes, so a second notification opens while the page is already showing.
 *
 * Returns `onOpenChange` wrapped for the item's modal: closing also drops
 * `param` (and only it), so a refresh doesn't reopen it and following the same
 * link again counts as a change.
 */
export function useLinkedItem(
  param: string,
  linkedId: string | undefined,
  { onOpen, onOpenChange }: { onOpen: (id: string) => void; onOpenChange: (open: boolean) => void },
) {
  const router = useRouter();
  const pathname = usePathname();
  const [seen, setSeen] = useState<string | undefined>(undefined);
  if (linkedId !== seen) {
    setSeen(linkedId);
    if (linkedId !== undefined) onOpen(linkedId);
  }
  return (open: boolean) => {
    onOpenChange(open);
    if (!open && linkedId !== undefined) dropQueryParam(router, pathname, param);
  };
}
