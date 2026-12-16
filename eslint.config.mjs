import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Convex codegen — regenerated on every `convex dev`, not ours to lint.
    "convex/_generated/**",
    // Claude Code checks branches out as worktrees under here. They are whole
    // copies of the repo, so linting from the main checkout would walk into
    // every one of them and report another branch's findings as this one's.
    ".claude/worktrees/**",
  ]),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "convex/react",
              importNames: ["useQuery", "usePaginatedQuery", "useQueries", "usePreloadedQuery"],
              message:
                "Use convex-helpers/react/cache/hooks so data survives navigation (docs/FRONTEND.md).",
            },
            {
              name: "convex-helpers/react",
              importNames: ["usePaginatedQuery"],
              message:
                "Use the cache usePaginatedQuery from convex-helpers/react/cache/hooks with customPagination: true.",
            },
          ],
        },
      ],
    },
  },
  {
    rules: {
      // A leading underscore is how this codebase says a binding is deliberately
      // unused, which `const { omitted: _omitted, ...rest }` needs to drop a key.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
]);

export default eslintConfig;
