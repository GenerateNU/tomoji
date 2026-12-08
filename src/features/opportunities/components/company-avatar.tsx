"use client";

import type { Id } from "@convex/_generated/dataModel";
import { CompanyAvatar as DesignSystemCompanyAvatar } from "@/components/ui/avatar";
import { useCompanyLogo } from "@/hooks/use-company-logo";

/**
 * The company mark on opportunity cards, rows, and the modal: the design
 * system's 24px company avatar, showing the company's logo and falling back to
 * the first letter of its name while it loads or when there is none. Hidden
 * from screen readers because the company name always sits beside it.
 */
export function CompanyAvatar({ name, mediaId }: { name: string; mediaId?: Id<"mediaUploads"> }) {
  const logo = useCompanyLogo(mediaId);
  return (
    <span aria-hidden className="flex shrink-0">
      <DesignSystemCompanyAvatar
        size={24}
        src={logo.url}
        initials={name.slice(0, 1).toUpperCase()}
      />
    </span>
  );
}
