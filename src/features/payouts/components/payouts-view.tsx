"use client";

import { Spinner } from "@/components/spinner";
import { RequireAccount } from "@/features/users/components/require-account";
import { useMe } from "@/features/users/hooks/use-me";
import { CompanyPayouts } from "./company-payouts";
import { DelayedLoading } from "./delayed-loading";

/** Company users review and pay creators here; admins can pay, members can look. */
export function PayoutsView() {
  const me = useMe();
  const isAdmin = me?.synced === true && me.role === "company" && me.companyRole === "admin";
  return (
    <RequireAccount
      role="company"
      next="/payouts"
      wrongRole="This page is where companies pay creators."
      fallback={
        <DelayedLoading>
          <div className="flex justify-center py-24">
            <Spinner size={32} label="Loading payouts" />
          </div>
        </DelayedLoading>
      }
    >
      <CompanyPayouts isAdmin={isAdmin} />
    </RequireAccount>
  );
}
