"use client";

import { useRef, useState } from "react";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Me } from "@/features/users/hooks/use-me";
import { useNow } from "@/hooks/use-now";
import { errorMessage } from "@/lib/errors";
import { SettingsPanelFrame } from "./settings-panel-frame";

/** Company cards are collected by Stripe Checkout, never by a Tomoji form. */
export function PaymentPanel({
  me,
  hasUnsavedChanges,
}: {
  me: Extract<Me, { synced: true; role: "company" }>;
  hasUnsavedChanges: boolean;
}) {
  const now = new Date(useNow());
  const asOf = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const payment = useQuery(api.stripeCustomers.me, { asOf });
  const setup = useAction(api.stripeCustomers.setupPaymentMethod);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome] = useState(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("stripe"),
  );
  const isAdmin = me.companyRole === "admin";

  async function connect() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("stripe");
    url.searchParams.set("modal", "settings/payment");
    try {
      const result = await setup({ returnPath: `${url.pathname}${url.search}${url.hash}` });
      window.location.assign(result.url);
    } catch (caught) {
      inFlight.current = false;
      setPending(false);
      setError(
        errorMessage(caught, {
          forbidden: "Only a company admin can update the payment method.",
          upstream_failure: "Stripe could not open. Please try again.",
        }),
      );
    }
  }

  return (
    <SettingsPanelFrame
      tab="payment"
      title="Payment"
      error={error}
      saving={pending}
      after={
        <ConfirmDialog
          open={confirmLeave}
          onOpenChange={setConfirmLeave}
          title="Leave settings?"
          description="You have unsaved changes. Opening Stripe will discard them."
          confirmLabel="Continue to Stripe"
          pending={false}
          error={null}
          onConfirm={() => {
            setConfirmLeave(false);
            void connect();
          }}
        />
      }
    >
      {payment === undefined ? (
        <div role="status" className="flex items-center justify-between gap-4">
          <span className="sr-only">Loading payment settings…</span>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-11 w-36" />
        </div>
      ) : (
        <>
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0 space-y-1">
              <p className="text-body text-gray-950">
                {payment.status === "ready"
                  ? "Stripe connected"
                  : payment.status === "expired"
                    ? "Payment method expired"
                    : "Connect Stripe"}
              </p>
              {payment.status === "ready" ? (
                <p className="text-body-sm text-gray-500">
                  Payments you release go to your creators.
                </p>
              ) : payment.status === "expired" ? (
                <p className="text-body-sm text-gray-500">
                  Update your payment method to continue paying creators.
                </p>
              ) : null}
            </div>
            {isAdmin ? (
              <Button
                onClick={() => {
                  if (hasUnsavedChanges) setConfirmLeave(true);
                  else void connect();
                }}
                disabled={pending}
                aria-busy={pending}
                variant={payment.status === "missing" ? "primary" : "secondary-subtle"}
              >
                {pending
                  ? "Opening Stripe…"
                  : payment.status === "missing"
                    ? "Connect with Stripe"
                    : "Update payment method"}
              </Button>
            ) : null}
          </div>
          {!isAdmin ? (
            <p className="text-body-sm text-gray-500">
              Only a company admin can update the payment method.
            </p>
          ) : null}
          {outcome === "cancel" ? (
            <p role="status" className="text-body-sm text-gray-500">
              Payment setup was canceled. Your payment method has not changed.
            </p>
          ) : outcome === "return" && payment.status !== "ready" ? (
            <p role="status" className="text-body-sm text-gray-500">
              Waiting for Stripe to confirm your payment method. This will update automatically.
            </p>
          ) : null}
        </>
      )}
    </SettingsPanelFrame>
  );
}
