import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "bun";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

// Bundle the real client components with a test-only Convex adapter and a
// plain-<img> stand-in for next/image. Nothing here is exposed by Next.js or
// changes the application's authentication.
const outputDirectory = process.argv[2];
const result = await build({
  entrypoints: [resolve(process.argv[3] ?? "e2e/fixtures/payouts-entry.tsx")],
  outdir: outputDirectory,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "payouts-convex-fixture",
      setup(builder) {
        // The cached query hooks (convex-helpers) read from the same fixture.
        builder.onResolve({ filter: /^convex(\/react|-helpers\/react\/cache\/hooks)$/ }, () => ({
          path: resolve("e2e/fixtures/payouts-convex.ts"),
        }));
        builder.onResolve({ filter: /^next\/image$/ }, () => ({
          path: resolve("e2e/fixtures/next-image.tsx"),
        }));
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: resolve("e2e/fixtures/next-navigation.ts"),
        }));
        builder.onResolve({ filter: /^next\/link$/ }, () => ({
          path: resolve("e2e/fixtures/plain-next-link.tsx"),
        }));
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs, "Payouts fixture failed to bundle");

const cssPath = resolve("src/app/globals.css");
const css = await postcss([tailwindcss()]).process(await readFile(cssPath, "utf8"), {
  from: cssPath,
});
// Next normally supplies these font variables through the root layout.
// Use local fallbacks so browser tests don't fetch fonts from Google.
await writeFile(
  resolve(outputDirectory, "payouts.css"),
  `${css.css}\n:root { --font-host-grotesk: Arial, sans-serif; --font-geist-mono: monospace; }`,
);
