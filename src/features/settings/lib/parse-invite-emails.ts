import { isEmailAddress } from "@convex/lib/validation";

/** Matches `MAX_TEAMMATE_INVITES` in `convex/invites.ts`. */
export const MAX_INVITES = 20;

export type ParsedInvites = {
  emails: string[];
  invalid: string[];
  tooMany: boolean;
  /** At least one address, every one valid, and within the limit. */
  valid: boolean;
};

/** Splits pasted text on commas, semicolons, and whitespace, then normalizes and de-duplicates. */
export function parseInviteEmails(text: string): ParsedInvites {
  const emails = [
    ...new Set(
      text
        .split(/[,;\s]+/)
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const invalid = emails.filter((email) => !isEmailAddress(email));
  const tooMany = emails.length > MAX_INVITES;
  return { emails, invalid, tooMany, valid: emails.length > 0 && invalid.length === 0 && !tooMany };
}
