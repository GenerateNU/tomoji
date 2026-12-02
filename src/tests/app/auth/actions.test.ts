import { beforeEach, expect, test, vi } from "vitest";

const store = new Map<string, string>();
const authenticateWithEmailVerification = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (store.has(name) ? { value: store.get(name) } : undefined),
    set: (name: string, value: string) => void store.set(name, value),
    delete: (name: string) => void store.delete(name),
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

vi.mock("@workos-inc/authkit-nextjs", () => ({
  getWorkOS: () => ({ userManagement: { authenticateWithEmailVerification } }),
  saveSession: vi.fn(async () => undefined),
  signOut: vi.fn(),
}));

const { verifyEmailAction } = await import("@/app/auth/actions");
const { readPendingAuth, savePendingAuth } = await import("@/features/auth/lib/pending-auth");

beforeEach(() => {
  store.clear();
  authenticateWithEmailVerification.mockReset();
});

function codeForm(code: string) {
  const form = new FormData();
  form.set("code", code);
  return form;
}

// The action re-renders /verify-email before the client navigates away, so the
// page must still find the pending sign-in or it shows "This sign-in has expired".
test("a correct code signs in and leaves the pending sign-in for the re-render", async () => {
  await savePendingAuth({ token: "pending_1", email: "zahra@example.test", next: "/earnings" });
  authenticateWithEmailVerification.mockResolvedValue({ user: {}, accessToken: "a" });

  const state = await verifyEmailAction(
    { values: {}, fieldErrors: {}, formError: null },
    codeForm("123456"),
  );

  expect(authenticateWithEmailVerification).toHaveBeenCalledWith(
    expect.objectContaining({ code: "123456", pendingAuthenticationToken: "pending_1" }),
  );
  expect(state).toMatchObject({ formError: null, redirectTo: "/earnings" });
  expect(await readPendingAuth()).toMatchObject({ email: "zahra@example.test" });
});

test("without a pending sign-in the code is not sent to WorkOS", async () => {
  const state = await verifyEmailAction(
    { values: {}, fieldErrors: {}, formError: null },
    codeForm("123456"),
  );

  expect(state.formError).toBe("Your sign-in expired. Log in again to get a new code.");
  expect(authenticateWithEmailVerification).not.toHaveBeenCalled();
});
