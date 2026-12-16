import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MAX_SKILLS, requireSkills, SKILLS } from "./skills";

/** Lists an opportunity's skills in selection order, bounded by MAX_SKILLS. */
export async function listOpportunitySkills(
  ctx: QueryCtx | MutationCtx,
  opportunityId: Id<"opportunities">,
): Promise<string[]> {
  const rows = await ctx.db
    .query("opportunitySkills")
    .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
    .take(MAX_SKILLS);
  return rows.map((row) => row.name);
}

/** Replaces an opportunity's validated skill selections without introducing duplicate rows. */
export async function updateOpportunitySkills(
  ctx: MutationCtx,
  opportunityId: Id<"opportunities">,
  names: string[],
): Promise<string[]> {
  const skills = requireSkills(names);
  // Legacy selections may exceed MAX_SKILLS, and a replace must clear them all.
  const rows = await ctx.db
    .query("opportunitySkills")
    .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
    .take(SKILLS.length);
  for (const row of rows) await ctx.db.delete("opportunitySkills", row._id);
  for (const name of skills) await ctx.db.insert("opportunitySkills", { opportunityId, name });
  return skills;
}

/** Whether the opportunity asks for this skill. */
export async function hasOpportunitySkill(
  ctx: QueryCtx,
  opportunityId: Id<"opportunities">,
  name: string,
): Promise<boolean> {
  return (
    (await ctx.db
      .query("opportunitySkills")
      .withIndex("by_name_and_opportunityId", (q) =>
        q.eq("name", name).eq("opportunityId", opportunityId),
      )
      .first()) !== null
  );
}
