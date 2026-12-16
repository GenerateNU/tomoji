import { fixture } from "./campaigns-convex";

/** Records route transitions without needing a Next.js router in isolated tests. */
export function useRouter() {
  return {
    push(href: string) {
      fixture.navigations.push(href);
    },
    replace() {},
    back() {},
  };
}

export function usePathname() {
  return location.pathname;
}

export function useSearchParams() {
  return new URLSearchParams(location.search);
}
