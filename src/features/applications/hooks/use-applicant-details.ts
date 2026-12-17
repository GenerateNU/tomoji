"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useCatalogLabels } from "./use-catalog-labels";

type Applicant = { creatorId: Id<"creators">; applicationId: Id<"applications"> };

/**
 * Everything the company application modal shows about one applicant. The
 * list calls this for a row on hover and focus, and the modal calls it with
 * the same arguments, so a click reads results the query cache already holds.
 * `ready` is true once every part has arrived, so the modal can draw the whole
 * profile at once instead of letting each part pop in and resize the dialog.
 */
export function useApplicantDetails(applicant: Applicant | null) {
  const creator = useQuery(
    api.creators.get,
    applicant ? { creatorId: applicant.creatorId } : "skip",
  );
  const stats = useQuery(
    api.creators.stats,
    applicant ? { creatorId: applicant.creatorId } : "skip",
  );
  const application = useQuery(
    api.applications.get,
    applicant ? { applicationId: applicant.applicationId } : "skip",
  );
  const countries = useQuery(api.countries.list, applicant ? {} : "skip");
  const labels = useCatalogLabels();
  const ready =
    creator !== undefined &&
    stats !== undefined &&
    application !== undefined &&
    countries !== undefined &&
    labels.loaded;
  return { creator, stats, application, countries, labels, ready };
}

/** Subscribes to a row's details without rendering anything. */
export function ApplicantPrefetch({ applicant }: { applicant: Applicant }) {
  useApplicantDetails(applicant);
  return null;
}
