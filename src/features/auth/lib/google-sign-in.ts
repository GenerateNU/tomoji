/**
 * Whether to offer Google sign-in.
 *
 * On everywhere unless a deployment sets the flag to `false`. Production sets
 * it, because Ohani's Google consent screen is still in Testing: outside the
 * test-user list the button leads to Google's error page instead of a sign-in.
 * The route is gated with it too, so a bookmark can't reach the dead flow.
 *
 * Remove the flag once the consent screen is published, which needs a domain
 * we own, a homepage and a privacy policy on it, and Search Console
 * verification — see DEPLOYMENT.md.
 */
export const GOOGLE_SIGN_IN_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED !== "false";
