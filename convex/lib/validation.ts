import { apiError } from "./errors";

export const HALF_HOUR_MS = 30 * 60 * 1000;

/** Checks exact UTC :00/:30 alignment; domain callers decide whether a time may be past or omitted. */
export function isHalfHourTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value % HALF_HOUR_MS === 0;
}

/**
 * Returns `value` trimmed.
 * @throws `invalid_state` with reason `<field>_blank` if nothing is left after
 * trimming, or `<field>_too_long` if it's longer than `maxLength`.
 */
export function requireNonBlank(value: string, field: string, maxLength?: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw apiError("invalid_state", { reason: `${field}_blank` });
  }
  if (maxLength !== undefined && trimmed.length > maxLength) {
    throw apiError("invalid_state", { reason: `${field}_too_long` });
  }
  return trimmed;
}

/**
 * Like `requireNonBlank`, but a missing or blank value becomes `undefined`.
 * @throws `invalid_state` with reason `<field>_too_long` if it's longer than `maxLength`.
 */
export function optionalNonBlank(
  value: string | undefined,
  field: string,
  maxLength?: number,
): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  return requireNonBlank(value, field, maxLength);
}

/**
 * A cheap shape check: one `@`, no whitespace, and a dot in the domain. WorkOS
 * is the real validator; this only keeps obvious typos from costing a request.
 */
export function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value);
}
