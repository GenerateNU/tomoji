"use client";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { CompanyAvatar } from "@/components/ui/avatar";
import { SidebarLabel } from "@/components/ui/sidebar";
import { useCompanyLogo } from "@/hooks/use-company-logo";

/**
 * The active company's name and logo, without changing creator or staff branding.
 * The name stays mounted so a collapsed sidebar can fade it back in as it peeks open.
 */
export function CompanyBrand() {
  const company = useQuery(api.companies.me, {});
  const picture = useCompanyLogo(company?.profilePictureMediaId);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <CompanyAvatar size={24} src={picture.url} />
      <SidebarLabel>{company?.name ?? "Company"}</SidebarLabel>
    </span>
  );
}
