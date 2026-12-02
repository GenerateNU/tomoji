"use client";

import { companyCreatedAction } from "@/app/auth/actions";
import { api } from "@convex/_generated/api";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { useAction } from "convex/react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useMe } from "@/features/users/hooks/use-me";
import { errorMessage } from "@/lib/errors";

/** Where a company lands once it exists. The onboarding steps take over here later. */
const AFTER = "/";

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
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 items-center justify-center bg-gray-0 px-6 py-10 sm:px-10">
        <div className="flex w-full max-w-md flex-col gap-4">
          <p className="text-body-sm font-medium text-gray-400">[o]</p>
          <h1 className="text-heading-lg font-medium text-gray-950">
            Hang tight while we get your account ready…
          </h1>
          <p className="text-body font-normal text-gray-500">
            You&rsquo;re already one step closer to connecting with creators and getting your first
            post out there!
          </p>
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
        </div>
      </div>
      <div
        aria-hidden
        className="relative hidden min-w-0 flex-1 items-center justify-center bg-gray-0 p-10 lg:flex"
      >
        <Image
          src="/onboarding/company-globe.png"
          alt=""
          width={640}
          height={640}
          className="w-full max-w-lg object-contain"
          priority
        />
      </div>
    </div>
  );
}
