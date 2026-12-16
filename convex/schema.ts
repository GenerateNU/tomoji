import { defineSchema } from "convex/server";
import { applicationsTable } from "./schemas/applications.schema";
import { assignmentsTable } from "./schemas/assignments.schema";
import { campaignsTable } from "./schemas/campaigns.schema";
import { companiesTable } from "./schemas/companies.schema";
import { invitesTable } from "./schemas/invites.schema";
import { companyUsersTable } from "./schemas/companyUsers.schema";
import { creatorsTable } from "./schemas/creators.schema";
import { creatorLanguagesTable } from "./schemas/creatorLanguages.schema";
import { creatorNichesTable } from "./schemas/creatorNiches.schema";
import { creatorSkillsTable } from "./schemas/creatorSkills.schema";
import { disputesTable } from "./schemas/disputes.schema";
import { mediaTranscriptsTable } from "./schemas/mediaTranscripts.schema";
import { mediaUploadsTable } from "./schemas/mediaUploads.schema";
import { notificationsTable } from "./schemas/notifications.schema";
import { opportunitiesTable } from "./schemas/opportunities.schema";
import { opportunityScoresTable } from "./schemas/opportunityScores.schema";
import { opportunityStarsTable } from "./schemas/opportunityStars.schema";
import { opportunityLanguagesTable } from "./schemas/opportunityLanguages.schema";
import { opportunityNichesTable } from "./schemas/opportunityNiches.schema";
import { opportunitySkillsTable } from "./schemas/opportunitySkills.schema";
import { postsTable } from "./schemas/posts.schema";
import { postVerificationsTable } from "./schemas/postVerifications.schema";
import { paymentsTable } from "./schemas/payments.schema";
import { payoutsTable } from "./schemas/payouts.schema";
import { stripeAccountCreationsTable, stripeAccountsTable } from "./schemas/stripeAccounts.schema";
import { stripeCustomersTable } from "./schemas/stripeCustomers.schema";
import { submissionsTable } from "./schemas/submissions.schema";
import { usersTable } from "./schemas/users.schema";
import { xAccountsTable } from "./schemas/xAccounts.schema";
import { xAccountCredentialsTable } from "./schemas/xAccountCredentials.schema";
import { xLinkAttemptsTable } from "./schemas/xLinkAttempts.schema";
import { deliverablesTable } from "./schemas/deliverables.schema";
import { aiReviewAttemptsTable } from "./schemas/aiReviewAttempts.schema";
import { deliverableEarningsTable } from "./schemas/deliverableEarnings.schema";
import { postViewSnapshotsTable } from "./schemas/postViewSnapshots.schema";
import { postMetricSnapshotsTable } from "./schemas/postMetricSnapshots.schema";
import { earningCalculationsTable } from "./schemas/earningCalculations.schema";
import { earningsSchedulesTable } from "./schemas/earningsSchedules.schema";
import { analyticsDemoSeedsTable } from "./schemas/analyticsDemoSeeds.schema";
import { showcaseSeedsTable } from "./schemas/showcaseSeeds.schema";

export default defineSchema({
  users: usersTable,
  companyUsers: companyUsersTable,
  creators: creatorsTable,
  creatorNiches: creatorNichesTable,
  creatorLanguages: creatorLanguagesTable,
  creatorSkills: creatorSkillsTable,
  companies: companiesTable,
  invites: invitesTable,
  campaigns: campaignsTable,
  analyticsDemoSeeds: analyticsDemoSeedsTable,
  showcaseSeeds: showcaseSeedsTable,
  opportunities: opportunitiesTable,
  opportunityNiches: opportunityNichesTable,
  opportunityLanguages: opportunityLanguagesTable,
  opportunitySkills: opportunitySkillsTable,
  opportunityStars: opportunityStarsTable,
  opportunityScores: opportunityScoresTable,
  deliverables: deliverablesTable,
  deliverableEarnings: deliverableEarningsTable,
  postViewSnapshots: postViewSnapshotsTable,
  postMetricSnapshots: postMetricSnapshotsTable,
  earningCalculations: earningCalculationsTable,
  earningsSchedules: earningsSchedulesTable,
  applications: applicationsTable,
  assignments: assignmentsTable,
  submissions: submissionsTable,
  aiReviewAttempts: aiReviewAttemptsTable,
  posts: postsTable,
  postVerifications: postVerificationsTable,
  payouts: payoutsTable,
  payments: paymentsTable,
  disputes: disputesTable,
  mediaUploads: mediaUploadsTable,
  mediaTranscripts: mediaTranscriptsTable,
  xAccounts: xAccountsTable,
  xAccountCredentials: xAccountCredentialsTable,
  xLinkAttempts: xLinkAttemptsTable,
  stripeAccounts: stripeAccountsTable,
  stripeAccountCreations: stripeAccountCreationsTable,
  stripeCustomers: stripeCustomersTable,
  notifications: notificationsTable,
});
