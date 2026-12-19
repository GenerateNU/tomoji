import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * A receipt for one row the seeder wrote.
 *
 * Cleanup uses these receipts to identify inserts. They do not store previous
 * profile values for existing accounts linked to the seed.
 *
 * `docId` is the id as a string rather than a typed id: one table cannot hold a
 * column that is an id into thirty different tables. `table` is checked against
 * the seeder's own allowlist before anything is deleted.
 */
export const seedReceiptsTable = defineTable({
  runId: v.string(),
  table: v.string(),
  docId: v.string(),
})
  .index("by_runId", ["runId"])
  .index("by_runId_and_table", ["runId", "table"])
  .index("by_docId", ["docId"]);
