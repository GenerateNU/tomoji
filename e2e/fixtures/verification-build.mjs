import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "bun";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

// Real verification UI and React form actions, with only auth/router services replaced.
const outdir = process.argv[2];
const replacements = {
  "@/app/auth/actions": "verification-services.ts",
  "@workos-inc/authkit-nextjs/components": "verification-services.ts",
  "next/navigation": "verification-services.ts",
  "next/link": "plain-next-link.tsx",
  "next/image": "next-image.tsx",
};
const result = await build({
  entrypoints: [resolve("e2e/fixtures/verification-entry.tsx")],
  outdir,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "verification-fixture",
      setup(builder) {
        for (const [name, file] of Object.entries(replacements))
          builder.onResolve(
            { filter: new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$") },
            () => ({ path: resolve("e2e/fixtures", file) }),
          );
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs, "Verification fixture failed to bundle");
const from = resolve("src/app/globals.css");
const css = await postcss([tailwindcss()]).process(await readFile(from, "utf8"), { from });
await writeFile(
  resolve(outdir, "verification.css"),
  `${css.css}\n:root { --font-host-grotesk: Arial, sans-serif; }`,
);
