"use client";

import type { ReactNode } from "react";
import { OperatorHome } from "@/features/operator/components/operator-home";
import { CompanyHome } from "@/features/company-home/components/company-home";
import { useMe } from "../hooks/use-me";
import { CreatorHome } from "./creator-home";
import { Welcome } from "./welcome";

function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-10">{children}</div>;
}

/**
 * Home serves every account type. Creators, companies, and operators get their
 * own dashboards. The creator home lays out its own page, like the
 * Opportunities feed; the company key clears cached company data when
 * accounts change.
 */
export function HomeView() {
  const me = useMe();
  if (me?.synced && me.role === "creator") return <CreatorHome />;
  if (me?.synced && me.role === "company")
    return (
      <CompanyHome
        key={`${me.userId}:${me.orgId}`}
        firstName={me.firstName}
        canCreate={me.companyRole === "admin"}
      />
    );
  return (
    <Centered>{me?.synced && me.role === "operator" ? <OperatorHome /> : <Welcome />}</Centered>
  );
}
