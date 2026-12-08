import { resolve } from "node:path";
import { build } from "bun";

// Bundle the real ConvexAuthProvider and Convex's real ConvexProviderWithAuth,
// with AuthKit replaced by a scripted stand-in.
const outputDirectory = process.argv[2];
const result = await build({
  entrypoints: [resolve("e2e/fixtures/session-expiry-entry.tsx")],
  outdir: outputDirectory,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "session-expiry-fixture",
      setup(builder) {
        builder.onResolve({ filter: /^@workos-inc\/authkit-nextjs\/components$/ }, () => ({
          path: resolve("e2e/fixtures/session-expiry-authkit.ts"),
        }));
        // The real module is a server action; the browser bundle gets a script.
        builder.onResolve({ filter: /^@\/app\/auth\/session$/ }, () => ({
          path: resolve("e2e/fixtures/session-expiry-server.ts"),
        }));
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs, "Session fixture failed to bundle");
