import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "bun";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

const outputDirectory = process.argv[2];
const result = await build({
  entrypoints: [resolve("e2e/fixtures/company-analytics-entry.tsx")],
  outdir: outputDirectory,
  target: "browser",
  define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
  plugins: [
    {
      name: "company-analytics-service-double",
      setup(builder) {
        builder.onResolve(
          { filter: /^(convex\/react|convex-helpers\/react\/cache\/hooks)$/ },
          () => ({ path: resolve("e2e/fixtures/company-analytics-convex.ts") }),
        );
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: resolve("e2e/fixtures/next-navigation.ts"),
        }));
        builder.onResolve({ filter: /^next\/link$/ }, () => ({
          path: resolve("e2e/fixtures/plain-next-link.tsx"),
        }));
        builder.onResolve({ filter: /^next\/image$/ }, () => ({
          path: resolve("e2e/fixtures/next-image.tsx"),
        }));
      },
    },
  ],
});
if (!result.success)
  throw new AggregateError(result.logs, "Company analytics fixture failed to bundle");
const cssPath = resolve("src/app/globals.css");
const css = await postcss([tailwindcss()]).process(await readFile(cssPath, "utf8"), {
  from: cssPath,
});
await writeFile(resolve(outputDirectory, "company-analytics.css"), css.css);
