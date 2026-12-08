import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "bun";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

// Bundle the real client components with a test-only Convex adapter and a
// plain-<img> stand-in for next/image. Nothing here is exposed by Next.js or
// changes the application's authentication.
const outputDirectory = process.argv[2];
const entrypoint = resolve(process.argv[3] ?? "e2e/fixtures/settings-entry.tsx");
const isCreatorShell = entrypoint === resolve("e2e/fixtures/creator-shell-entry.tsx");
const result = await build({
  entrypoints: [entrypoint],
  outdir: outputDirectory,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "settings-convex-fixture",
      setup(builder) {
        builder.onResolve(
          { filter: /^(convex\/react|convex-helpers\/react\/cache\/hooks)$/ },
          () => ({
            path: resolve("e2e/fixtures/settings-convex.ts"),
          }),
        );
        builder.onResolve({ filter: /^next\/image$/ }, () => ({
          path: resolve("e2e/fixtures/next-image.tsx"),
        }));
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: resolve(
            isCreatorShell
              ? "e2e/fixtures/creator-shell-navigation.tsx"
              : "e2e/fixtures/settings-navigation.ts",
          ),
        }));
        if (isCreatorShell)
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: resolve("e2e/fixtures/creator-shell-navigation.tsx"),
          }));
        builder.onResolve({ filter: /^@\/app\/auth\/actions$/ }, () => ({
          path: resolve("e2e/fixtures/settings-auth.ts"),
        }));
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs, "Settings fixture failed to bundle");

const cssPath = resolve("src/app/globals.css");
const css = await postcss([tailwindcss()]).process(await readFile(cssPath, "utf8"), {
  from: cssPath,
});
// Next normally supplies these font variables through the root layout.
// Use local fallbacks so browser tests don't fetch fonts from Google.
await writeFile(
  resolve(outputDirectory, "settings.css"),
  `${css.css}\n:root { --font-host-grotesk: Arial, sans-serif; --font-geist-mono: monospace; }`,
);
