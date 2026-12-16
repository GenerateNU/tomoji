"use client";

import { useId, useState } from "react";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePaymentCard } from "@/features/payouts/hooks/use-payment-card";
import type { Me } from "@/features/users/hooks/use-me";
import { SettingsPanelFrame } from "./settings-panel-frame";

/** Company cards are collected by Stripe Checkout, never by a Tomoji form. */
export function PaymentPanel({
  me,
  hasUnsavedChanges,
}: {
  me: Extract<Me, { synced: true; role: "company" }>;
  hasUnsavedChanges: boolean;
}) {
  const headingId = useId();
  const [returnPath] = useState(() => {
    if (typeof window === "undefined") return "/?modal=settings/payment";
    const url = new URL(window.location.href);
    url.searchParams.delete("stripe");
    url.searchParams.set("modal", "settings/payment");
    return `${url.pathname}${url.search}${url.hash}`;
  });
  const { status, card, addCard, pending, error, returned, canceled } = usePaymentCard(returnPath);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const isAdmin = me.companyRole === "admin";
  const expired = status === "expired";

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
            void addCard();
          }}
        />
      }
    >
      {status === undefined ? (
        <div role="status" className="flex items-center justify-between gap-4">
          <span className="sr-only">Loading payment settings…</span>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-11 w-36" />
        </div>
      ) : (
        <>
          <section
            aria-labelledby={headingId}
            className="w-full max-w-[34rem] space-y-3 rounded-lg bg-card p-5 shadow-card"
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-2">
                <h3 id={headingId} className="text-body font-medium">
                  {expired ? "Your card expired" : "Payment card"}
                </h3>
                <p className="text-body-sm text-muted-foreground">
                  {status === "missing"
                    ? "Add a card to publish opportunities and pay creators."
                    : expired
                      ? "Replace your card to release payments to creators."
                      : "Payments you release are charged to this card."}
                </p>
                {card ? (
                  <p className="text-body-sm text-muted-foreground">
                    {card.brand.charAt(0).toUpperCase() + card.brand.slice(1)} •••• {card.last4},
                    expires {String(card.expMonth).padStart(2, "0")}/
                    {String(card.expYear).slice(-2)}
                  </p>
                ) : null}
              </div>
              {status === "ready" ? (
                <Badge tone="primary" size="md" role="status">
                  Card saved
                </Badge>
              ) : null}
              {expired ? (
                <Badge tone="destructive" size="md" role="status">
                  Expired
                </Badge>
              ) : null}
            </div>
            {isAdmin ? (
              <Button
                onClick={() => {
                  if (hasUnsavedChanges) setConfirmLeave(true);
                  else void addCard();
                }}
                disabled={pending}
                aria-busy={pending}
                variant={status === "missing" ? "primary" : "secondary-subtle"}
              >
                {pending ? "Opening Stripe…" : status === "missing" ? "Add card" : "Replace card"}
              </Button>
            ) : null}
          </section>
          {!isAdmin ? (
            <p className="text-body-sm text-gray-500">
              Only a company admin can add or replace the payment card.
            </p>
          ) : null}
          {canceled ? (
            <p role="status" className="text-body-sm text-gray-500">
              Payment setup was canceled. Your payment method has not changed.
            </p>
          ) : returned && status !== "ready" ? (
            <p role="status" className="text-body-sm text-gray-500">
              Waiting for Stripe to confirm your payment method. This will update automatically.
            </p>
          ) : null}
        </>
      )}
    </SettingsPanelFrame>
  );
}
