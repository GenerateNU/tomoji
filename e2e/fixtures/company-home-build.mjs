import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "bun";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

// Production home and shell, with test-only services. No application auth is replaced.
const outputDirectory = process.argv[2];
const replacements = {
  "convex/react": "company-home-convex.ts",
  // Query-cache hooks read through the same fake service as plain `convex/react`.
  "convex-helpers/react/cache/hooks": "company-home-convex.ts",
  "next/navigation": "next-navigation.ts",
  "next/link": "plain-next-link.tsx",
  "next/image": "next-image.tsx",
  "@/app/auth/actions": "settings-auth.ts",
};
const result = await build({
  entrypoints: [resolve("e2e/fixtures/company-home-entry.tsx")],
  outdir: outputDirectory,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "company-home-fixture",
      setup(builder) {
        for (const [name, path] of Object.entries(replacements)) {
          builder.onResolve(
            { filter: new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$") },
            () => ({ path: resolve("e2e/fixtures", path) }),
          );
        }
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs, "Company home fixture failed to bundle");
const cssPath = resolve("src/app/globals.css");
const css = await postcss([tailwindcss()]).process(await readFile(cssPath, "utf8"), {
  from: cssPath,
});
// Embed the pinned, OFL-licensed font so route-isolated tests need no network.
const font = await readFile(new URL("./fonts/host-grotesk-latin.woff2", import.meta.url));
await writeFile(
  resolve(outputDirectory, "company-home.css"),
  `@font-face { font-family: "Host Grotesk"; font-style: normal; font-weight: 400 600; font-display: swap; src: url("data:font/woff2;base64,${font.toString("base64")}") format("woff2"); }\n${css.css}\n:root { --font-host-grotesk: "Host Grotesk", sans-serif; }`,
);
