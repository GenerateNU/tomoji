import { createRoot } from "react-dom/client";
import { AppShell } from "@/features/navigation/components/app-shell";
import { SessionStatusContext, type SessionStatus } from "@/features/auth/hooks/use-session-status";
import { fixture } from "./settings-convex";

declare global {
  interface Window {
    shellFixture: typeof fixture;
  }
}

window.shellFixture = fixture;

// What ConvexAuthProvider would report; `?session=reconnecting` simulates a lost connection.
const sessionStatus = (new URLSearchParams(window.location.search).get("session") ??
  "active") as SessionStatus;

createRoot(document.getElementById("root")!).render(
  <SessionStatusContext.Provider value={sessionStatus}>
    <AppShell>
      <h1>Creator home</h1>
    </AppShell>
  </SessionStatusContext.Provider>,
);
