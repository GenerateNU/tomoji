import { describe, expect, test } from "vitest";
import { classifyRefreshFailure, signInAgainPath } from "@/features/auth/lib/session-expiry";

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
