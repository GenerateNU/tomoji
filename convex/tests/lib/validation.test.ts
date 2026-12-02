import { expect, test } from "vitest";
import { HALF_HOUR_MS, isEmailAddress, isHalfHourTimestamp } from "../../lib/validation";

test("half-hour alignment checks do not impose a future-time policy", () => {
  expect(isHalfHourTimestamp(0)).toBe(true);
  expect(isHalfHourTimestamp(HALF_HOUR_MS)).toBe(true);
  expect(isHalfHourTimestamp(-HALF_HOUR_MS)).toBe(true);
});

test("half-hour timestamps reject offsets and non-safe integers", () => {
  expect(isHalfHourTimestamp(1)).toBe(false);
  expect(isHalfHourTimestamp(HALF_HOUR_MS + 1000)).toBe(false);
  expect(isHalfHourTimestamp(0.5)).toBe(false);
  expect(isHalfHourTimestamp(NaN)).toBe(false);
  expect(isHalfHourTimestamp(Infinity)).toBe(false);
  expect(isHalfHourTimestamp(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
});

test.each(["ada@example.com", "first.last+tag@mail.example.co.uk", "a@b.io"])(
  "accepts the email address %s",
  (email) => {
    expect(isEmailAddress(email)).toBe(true);
  },
);

test.each(["", "plain", "@example.com", "ada@", "ada@@example.com", "a da@example.com"])(
  "rejects the malformed email address %j",
  (email) => {
    expect(isEmailAddress(email)).toBe(false);
  },
);
