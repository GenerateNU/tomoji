// Stands in for @workos-inc/authkit-nextjs/components in the session-expiry
// fixture. Refresh results are scripted; no WorkOS request is made.

type RefreshMode = "ok" | "ended" | "offline" | "stale-deploy";

let mode: RefreshMode = "ok";
let issued = 0;

export const authkitFixture = {
  refreshCalls: 0,
  setRefresh(next: RefreshMode) {
    mode = next;
  },
};

async function token(): Promise<string> {
  authkitFixture.refreshCalls += 1;
  // The same failures AuthKit's token store throws: its server action's
  // rejection, and the browser's own fetch failure when offline.
  if (mode === "ended") throw new Error("Failed to refresh access token");
  if (mode === "offline") throw new TypeError("Failed to fetch");
  // What Next.js answers an open tab whose server action IDs predate a deploy.
  if (mode === "stale-deploy")
    throw new Error(
      "Failed to find Server Action. This request might be from an older or newer deployment.",
    );
  issued += 1;
  return `fixture-token-${issued}`;
}

const user = { id: "user_fixture" };

export function useAuth() {
  return { user, sessionId: "session_fixture", loading: false };
}

export function useAccessToken() {
  return { getAccessToken: token, refresh: token };
}
