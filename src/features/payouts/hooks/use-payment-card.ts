"use client";

import { api } from "@convex/_generated/api";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNow } from "@/hooks/use-now";
import { errorMessage } from "@/lib/errors";

/**
 * The company's saved card and its Checkout setup flow, shared by Pay out and
 * Settings. Only the webhook confirms a saved card, never the return URL.
 */
export function usePaymentCard(returnPath: string) {
  const now = new Date(useNow());
  const asOf = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const payment = useQuery(api.stripeCustomers.me, { asOf });
  const setupPaymentMethod = useAction(api.stripeCustomers.setupPaymentMethod);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Capture before the effect removes the marker from the URL.
  const [outcome] = useState(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("stripe"),
  );

  const addCard = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const { url } = await setupPaymentMethod({ returnPath });
      // Stays pending while the browser leaves for Stripe.
      window.location.assign(url);
    } catch (caught) {
      inFlight.current = false;
      setPending(false);
      setError(
        errorMessage(caught, {
          forbidden: "Only a company admin can add or replace the payment card.",
        }),
      );
    }
  }, [setupPaymentMethod, returnPath]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("stripe")) {
      url.searchParams.delete("stripe");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
    // Back from Checkout can restore the document with its old pending state.
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      inFlight.current = false;
      setPending(false);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  return {
    status: payment?.status,
    card: payment?.card,
    addCard,
    pending,
    error,
    returned: outcome === "return",
    canceled: outcome === "cancel",
  };
}
