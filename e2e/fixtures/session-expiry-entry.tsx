import { createRoot } from "react-dom/client";
import { useConvexAuth, type ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@/features/auth/components/convex-auth-provider";
import { useSessionStatus } from "@/features/auth/hooks/use-session-status";
import { authkitFixture } from "./session-expiry-authkit";
import { serverFixture } from "./session-expiry-server";

type FetchToken = (args: { forceRefreshToken: boolean }) => Promise<string | null | undefined>;

let current: { fetchToken: FetchToken; onChange: (authenticated: boolean) => void } | undefined;

// Just enough of ConvexReactClient for the real ConvexProviderWithAuth: setAuth
// fetches a token and reports whether the "backend" accepted it.
const client = {
  setAuth(fetchToken: FetchToken, onChange: (authenticated: boolean) => void) {
    current = { fetchToken, onChange };
    void fetchToken({ forceRefreshToken: false }).then((token) => onChange(Boolean(token)));
  },
  clearAuth() {
    current = undefined;
  },
} as unknown as ConvexReactClient;

const fixture = {
  authkit: authkitFixture,
  server: serverFixture,
  /** What Convex does when the token expires: force a refresh and report the result. */
  async expire() {
    const auth = current;
    if (!auth) throw new Error("Convex has no auth set");
    const token = await auth.fetchToken({ forceRefreshToken: true });
    auth.onChange(Boolean(token));
  },
};

declare global {
  interface Window {
    sessionFixture: typeof fixture;
  }
}
window.sessionFixture = fixture;

function Probe() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const status = useSessionStatus();
  const convex = isLoading ? "loading" : isAuthenticated ? "signed in" : "signed out";
  return (
    <main>
      <p>Convex: {convex}</p>
      <p>Session: {status}</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <ConvexAuthProvider client={client}>
    <Probe />
  </ConvexAuthProvider>,
);
