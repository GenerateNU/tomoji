import { describe, expect, test } from "vitest";
import {
  MAX_ONLINE_FAILURES,
  classifyRefreshFailure,
  recoveryStep,
  signInAgainPath,
} from "@/features/auth/lib/session-expiry";

describe("classifyRefreshFailure", () => {
  test("cannot settle AuthKit's own rejection, because it covers both cases", () => {
    // refreshAccessTokenAction returns this string for every failure it saw —
    // a session WorkOS refused and a rate limit alike — so only a server-side
    // retry can say which happened.
    expect(classifyRefreshFailure(new Error("Failed to refresh access token"))).toBe("ask-server");
  });

  test("never ends a session on the error alone", () => {
    for (const error of [
      new Error("Failed to refresh access token"),
      new TypeError("Failed to fetch"),
      new Error("Too many requests"),
      "boom",
      undefined,
    ]) {
      expect(classifyRefreshFailure(error)).not.toBe("ended");
    }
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
  test("sends an ended session to sign in, online or not", () => {
    expect(recoveryStep("ended", { online: true, failuresOnline: 0 })).toBe("sign-in");
    expect(recoveryStep("ended", { online: false, failuresOnline: 0 })).toBe("sign-in");
  });

  test("waits for the connection while offline, however many times it failed", () => {
    expect(recoveryStep("unreachable", { online: false, failuresOnline: 9 })).toBe("wait");
  });

  test("retries a failure while online a few times before giving up", () => {
    for (let failures = 1; failures < MAX_ONLINE_FAILURES; failures += 1) {
      expect(recoveryStep("unreachable", { online: true, failuresOnline: failures })).toBe("wait");
    }
  });

  test("reloads the page once refreshes keep failing while online", () => {
    // A reload picks up the current deployment and lets the proxy decide whether
    // the session is still valid, instead of showing "Reconnecting…" forever.
    expect(recoveryStep("unreachable", { online: true, failuresOnline: MAX_ONLINE_FAILURES })).toBe(
      "reload",
    );
  });

  test("a rate limit waits instead of signing the user out", () => {
    // The case this guards: AuthKit reports a 429 with the same message as a
    // dead session, and the server-side retry is what tells them apart.
    expect(recoveryStep("unreachable", { online: true, failuresOnline: 1 })).toBe("wait");
  });
});
