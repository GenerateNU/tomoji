# Show all available commands
help:
    @just --list --unsorted

# Start the frontend (fd = frontend dev) — http://localhost:3000
fd:
    bun run dev

# Start the Convex backend (bd = backend dev) — watches convex/, streams logs
bd:
    bun run dev:backend

# Everything CI runs — typecheck, lint, format, test. Run before you push.
ci:
    bun run format
    bun run ci

# `just ci` plus the Playwright browser tests (CI doesn't run these). Reuses `just fd` if it's running.
ci-full: ci test-e2e

# Run the test suite once
test:
    bun run test

# Format every file in place
format:
    bun run format

# Re-run tests on change
test-watch:
    bun run test:watch

# Frontend unit tests only — skips the Convex suites
test-frontend:
    bunx vitest run --project frontend

# Convex backend tests only
test-backend:
    bunx vitest run --project convex --project convex-node

# Run one test file (ex: `just test-file convex/users.test.ts`)
test-file file:
    bunx vitest run {{ file }}

# Typecheck only (next typegen + tsc)
typecheck:
    bun run typecheck

# Lint only
lint:
    bun run lint

# Lint and auto-fix what it can
lint-fix:
    bun eslint . --fix

# Check formatting without writing (what CI does)
format-check:
    bun run format:check

# Open the Convex dashboard — data, logs, function runner
dashboard:
    bunx convex dashboard

# Generate openapi.yaml from the deployed public functions (internal ones are excluded)
api-spec:
    bunx convex-helpers open-api-spec --output-file openapi.yaml

# Browse the public API in Scalar — paste a token to call the live deployment
# --bun runs it on Bun's runtime; the CLI rejects Node below 24.
api-docs port="5055": api-spec
    bunx --bun @scalar/cli document serve openapi.yaml --port {{ port }}

# Production build
build:
    bun run build

# Playwright browser tests (needs `bunx playwright install` once)
test-e2e:
    bun run test:e2e

# Install dependencies
install:
    bun install

# Install deps and create .env.local, then print what's left to do
setup:
    bun install
    @bun scripts/setup.ts

# Copy WorkOS and S3 settings from .env.local to your Convex deployment
convex-env:
    @bun scripts/set-convex-env.ts

# Create the demo workspace on the opted-in dev deployment (optional JSON arguments)
seed ARGS="{}":
    @bunx convex run seed:run {{quote(ARGS)}}

# Delete the demo workspace so a later seed can rebuild it for another account
seed-clear:
    @bunx convex run seed:clearDemo

# Ensure the demo workspace has enough open briefs to test pagination
seed-more COUNT="30":
    @bunx convex run seed:more {{quote('{"count": ' + COUNT + '}')}}

# Add inert creator posts with daily metric history and payouts for the /posts charts
seed-posts POSTS="12":
    @bunx convex run seed:more {{quote('{"posts": ' + POSTS + '}')}}

# Fill a company's submission review queue, uploading VIDEOS as the submitted content
seed-review EMAIL *VIDEOS:
    @bunx convex run seed:seedReviewQueue "$(bun scripts/seed-review-queue.ts {{quote(EMAIL)}} {{VIDEOS}})"

# Delete that company's review-queue campaigns so it can be rebuilt
seed-review-clear EMAIL:
    @bunx convex run seed:clearReviewQueue {{quote('{"companyAdminEmail": "' + EMAIL + '"}')}}

# Build the showcase world (optional JSON: creatorEmail, companyAdminEmail)
seed-showcase ARGS="{}":
    @bunx convex run seedShowcase:run {{quote(ARGS)}}

# Delete every row the showcase seed created, leaving real accounts alone
seed-showcase-clear:
    @bunx convex run seedShowcase:clear

# Count the rows the showcase seed is holding, by table
seed-showcase-status:
    @bunx convex run seedShowcase:status

# Fetch showcase logos, banners and clips into assets/showcase/ for review
seed-showcase-assets *ARGS:
    @bun scripts/fetch-showcase-assets.ts {{ARGS}}

# Upload everything in assets/showcase/ and hang it on the seeded world
seed-showcase-media *ARGS:
    @bun scripts/upload-showcase-media.ts {{ARGS}}

# Print the webhook URL to send a TL, who creates your WorkOS webhook
webhook-url:
    @echo "$(bunx convex env get CONVEX_SITE_URL)/workos/webhook"
