import { useSyncExternalStore, type ComponentProps } from "react";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  return () => window.removeEventListener("popstate", listener);
}

/** Keep the mounted shell reactive to fixture-only client navigation. */
export function usePathname() {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

/** The query string, reactive to the same fixture navigation as the pathname. */
export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return new URLSearchParams(search);
}

/** Model an internal Next Link transition without replacing the document or shell. */
export default function Link({ href, onClick, ...props }: ComponentProps<"a"> & { href: string }) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          (event.currentTarget.target && event.currentTarget.target !== "_self") ||
          event.currentTarget.hasAttribute("download") ||
          new URL(href, window.location.href).origin !== window.location.origin
        )
          return;
        event.preventDefault();
        window.history.pushState(null, "", href);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }}
    />
  );
}
