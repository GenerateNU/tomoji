import Link from "next/link";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { offerTime, type Offers } from "../lib/home";

/** An offer preview linking to where it's managed, with private avatar fallback and its actual expiry. */
export function OfferRow({
  row,
  now,
  href,
}: {
  row: Offers["rows"][number];
  now: number;
  href: string;
}) {
  const picture = useProfilePicture(row.profilePictureMediaId ?? undefined);
  return (
    <Link
      href={href}
      className={cn(
        "-mx-2 -my-1.5 flex w-[calc(100%+1rem)] min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-gray-25",
        focusRing,
      )}
    >
      <Avatar size={24} tone="neutral" initials={getInitials(row.creatorName)} src={picture.url} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body font-medium">{row.creatorName}</span>
        <span className="truncate text-body-sm text-gray-500">{row.opportunityTitle}</span>
      </span>
      <span className="shrink-0 text-body-sm text-gray-500">{offerTime(row.expiresAt, now)}</span>
    </Link>
  );
}
