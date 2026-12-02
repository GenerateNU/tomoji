"use client";

import Image from "next/image";
import type { ReactNode } from "react";

/**
 * The hand-off screen a company sees whenever the app is working out where
 * they belong: while the company is being created, and while the gate decides
 * whether onboarding is finished. Shared so both read as the same moment
 * rather than two different waits.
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
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 items-center justify-center bg-gray-0 px-6 py-10 sm:px-10">
        <div className="flex w-full max-w-md flex-col gap-4">
          <p className="text-body-sm font-medium text-gray-400">[o]</p>
          <h1 className="text-heading-lg font-medium text-gray-950">
            Hang tight while we get your account ready…
          </h1>
          <p className="text-body font-normal text-gray-500">
            You&rsquo;re already one step closer to connecting with {them} and getting your first
            post out there!
          </p>
          {children}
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
