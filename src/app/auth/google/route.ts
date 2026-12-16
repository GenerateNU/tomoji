import { startGoogleSignIn } from "@/features/auth/lib/google";
import { GOOGLE_SIGN_IN_ENABLED } from "@/features/auth/lib/google-sign-in";

/** Starts Google sign-in, going straight to Google instead of the WorkOS-hosted page. */
export const GET = GOOGLE_SIGN_IN_ENABLED
  ? startGoogleSignIn
  : () => new Response("Not Found", { status: 404 });
