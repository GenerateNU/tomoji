import { describe, expect, test } from "vitest";
import {
  MAX_ONLINE_FAILURES,
  classifyRefreshFailure,
  recoveryStep,
  signInAgainPath,
} from "@/features/auth/lib/session-expiry";

describe("classifyRefreshFailure", () => {
  test("treats AuthKit's refresh rejection as an ended session", () => {
    // refreshAccessTokenAction returns this when WorkOS won't refresh the session,
    // and AuthKit's token store rethrows it as an Error.
    expect(classifyRefreshFailure(new Error("Failed to refresh access token"))).toBe("ended");
  });

  test.each([
    ["Chrome", new TypeError("Failed to fetch")],
    ["Firefox", new TypeError("NetworkError when attempting to fetch resource.")],
    ["Safari", new TypeError("Load failed")],
  ])("treats a %s network failure as unreachable", (_browser, error) => {
    expect(classifyRefreshFailure(error)).toBe("unreachable");
  });

  test.each([
    ["a server error", new Error("An unexpected response was received from the server.")],
    ["a non-Error value", "boom"],
    ["nothing", undefined],
  ])("treats %s as unreachable rather than signing the user out", (_label, error) => {
    expect(classifyRefreshFailure(error)).toBe("unreachable");
  });
});

describe("signInAgainPath", () => {
  test("returns to the page the user was on, query included", () => {
    expect(signInAgainPath({ pathname: "/campaigns", search: "?application=abc" })).toBe(
      "/login?next=%2Fcampaigns%3Fapplication%3Dabc",
    );
  });

  test("sends home without a next parameter", () => {
    expect(signInAgainPath({ pathname: "/", search: "" })).toBe("/login");
  });

  test("never returns to an auth page", () => {
    expect(signInAgainPath({ pathname: "/login", search: "?next=%2Fsettings" })).toBe("/login");
  });
});

describe("recoveryStep", () => {
  const ended = new Error("Failed to refresh access token");
  // What an open tab gets after a deploy: Next.js changes action IDs between builds.
  const staleDeploy = new Error(
    "Failed to find Server Action. This request might be from an older or newer deployment.",
  );

  test("sends an ended session to sign in, online or not", () => {
    expect(recoveryStep(ended, { online: true, failuresOnline: 0 })).toBe("sign-in");
    expect(recoveryStep(ended, { online: false, failuresOnline: 0 })).toBe("sign-in");
  });

  test("waits for the connection while offline, however many times it failed", () => {
    expect(
      recoveryStep(new TypeError("Failed to fetch"), { online: false, failuresOnline: 9 }),
    ).toBe("wait");
  });

  test("retries a failure while online a few times before giving up", () => {
    for (let failures = 1; failures < MAX_ONLINE_FAILURES; failures += 1) {
      expect(recoveryStep(staleDeploy, { online: true, failuresOnline: failures })).toBe("wait");
    }
  });

  test("reloads the page once refreshes keep failing while online", () => {
    // A reload picks up the current deployment and lets the proxy decide whether
    // the session is still valid, instead of showing "Reconnecting…" forever.
    expect(recoveryStep(staleDeploy, { online: true, failuresOnline: MAX_ONLINE_FAILURES })).toBe(
      "reload",
    );
  });
});
