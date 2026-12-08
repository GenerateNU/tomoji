"use client";

import Image from "next/image";
import type { ReactNode } from "react";

/**
 * The frame the hand-off screens share: their message on the left, artwork
 * on the right from `lg` up.
 */
export function HandOffScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:flex-row">
      <div className="flex min-w-0 flex-1 items-center justify-center bg-gray-0 px-6 py-10 sm:px-10">
        <div className="flex w-full max-w-md flex-col gap-4">{children}</div>
      </div>
      <div aria-hidden className="relative hidden min-w-0 flex-1 bg-gray-0 lg:block">
        {/* The artwork is portrait, so it's fit inside the column rather than sized by width. */}
        <div className="absolute inset-10">
          <Image
            src="/onboarding/company-globe.png"
            alt=""
            fill
            sizes="50vw"
            className="object-contain"
            priority
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The hand-off screen shown while a new company is being created, on the way
 * into onboarding.
 */
export function GettingReady({
  audience = "company",
  children,
}: {
  /** Who is waiting, which is all that changes in the copy. */
  audience?: "company" | "creator";
  children?: ReactNode;
}) {
  const them = audience === "company" ? "creators" : "companies";
  return (
    <HandOffScreen>
      <p className="text-body-sm font-medium text-gray-400">[o]</p>
      <h1 className="text-heading-lg font-medium text-gray-950">
        Hang tight while we get your account ready…
      </h1>
      <p className="text-body font-normal text-gray-500">
        You&rsquo;re already one step closer to connecting with {them} and getting your first post
        out there!
      </p>
      {children}
    </HandOffScreen>
  );
}
