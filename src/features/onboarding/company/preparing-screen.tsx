"use client";

import { companyCreatedAction } from "@/app/auth/actions";
import { api } from "@convex/_generated/api";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { useAction } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useMe } from "@/features/users/hooks/use-me";
import { errorMessage } from "@/lib/errors";
import { GettingReady } from "./getting-ready";
import { COMPANY_ONBOARDING_START } from "./steps";

/** Where a company lands once it exists: the first thing onboarding asks for. */
const AFTER = COMPANY_ONBOARDING_START;

/**
 * Creates the company the signup asked for, then waits for the account to
 * become one.
 *
 * Both halves are needed. `createOwn` makes the organization and the company
 * row, but the account's role only turns over when the
 * `organization_membership.created` webhook lands, which is a moment later.
 * Leaving before then would drop the new admin on a creator's home page.
 */
export function PreparingScreen({ companyName }: { companyName: string }) {
  const router = useRouter();
  const createOwn = useAction(api.companies.createOwn);
  const { switchToOrganization } = useAuth();
  const me = useMe();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const isCompany = me?.synced === true && me.role === "company";
  const isCreator = me?.synced === true && me.role === "creator";

  useEffect(() => {
    // Only a creator has a company to make. Reloading after it worked lands
    // here as a company instead, which falls through to the redirect.
    if (!isCreator || started.current) return;
    started.current = true;
    void createOwn({ name: companyName })
      .then(({ organizationId }) => switchToOrganization(organizationId))
      .then((result) => {
        if ("error" in result) throw new Error(result.error);
        return companyCreatedAction();
      })
      .catch((caught: unknown) => {
        setError(
          errorMessage(caught, {
            conflict: "You already belong to a company.",
            invalid_state: "We couldn't use that company name. Try a different one.",
          }),
        );
      });
  }, [isCreator, createOwn, switchToOrganization, companyName]);

  useEffect(() => {
    if (!isCompany) return;
    void companyCreatedAction().finally(() => router.replace(AFTER));
  }, [isCompany, router]);

  return (
    <GettingReady>
      {error === null ? (
        <p role="status" className="sr-only">
          Setting up {companyName}.
        </p>
      ) : (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="text-body-sm text-red-700">{error}</p>
          <Button size="sm" variant="secondary-subtle" onClick={() => router.replace(AFTER)}>
            Continue anyway
          </Button>
        </div>
      )}
    </GettingReady>
  );
}
