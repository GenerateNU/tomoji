"use client";

import { api } from "@convex/_generated/api";
import { useAction, useQuery } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "@/lib/errors";

/** The 1st of the current month in UTC: the card's expiry is judged by month. */
function startOfMonth(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

/**
 * Whether the company has a usable saved card, and an `addCard` that sends an admin to Stripe's
 * card page, returning to `returnPath`. Stripe saves the card through a
 * webhook, so after the return the status flips to `ready` on its own.
 */
export function usePaymentCard(returnPath: string) {
  const [asOf] = useState(startOfMonth);
  const card = useQuery(api.stripeCustomers.me, { asOf });
  const setupPaymentMethod = useAction(api.stripeCustomers.setupPaymentMethod);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addCard = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      const { url } = await setupPaymentMethod({ returnPath });
      // Stays pending while the browser leaves for Stripe.
      window.location.assign(url);
    } catch (caught) {
      setPending(false);
      setError(errorMessage(caught, { forbidden: "Only a company admin can add a payment card." }));
    }
  }, [setupPaymentMethod, returnPath]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("stripe");
    if (outcome === null) return;
    // Drop the marker so reloading the page doesn't repeat it.
    params.delete("stripe");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, []);

  // Only the status: the page never shows card details.
  return { status: card?.status, addCard, pending, error };
}
