// Stands in for the `@/app/auth/session` server action in the session-expiry
// fixture. The real one retries the refresh on the server, where AuthKit's
// transient/terminal verdict survives; here the answer is scripted.

type RefreshOutcome = { ok: true } | { ok: false; failure: "ended" | "unreachable" };

let outcome: RefreshOutcome = { ok: false, failure: "ended" };

export const serverFixture = {
  retries: 0,
  /** What the server-side retry reports: "ended", "rate-limited", or "ok". */
  setRetry(next: "ended" | "rate-limited" | "ok") {
    outcome =
      next === "ok"
        ? { ok: true }
        : { ok: false, failure: next === "ended" ? "ended" : "unreachable" };
  },
};

export async function retryRefresh(): Promise<RefreshOutcome> {
  serverFixture.retries += 1;
  return outcome;
}
