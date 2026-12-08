"use client";

import { RiBuilding2Line, RiPencilLine } from "@remixicon/react";
import Image from "next/image";
import { useRef } from "react";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import type { Id } from "@convex/_generated/dataModel";
import { normalizeLink } from "../lib/validation";
import { companyImageTypes } from "./company-media";
import type { CompanyMediaKind } from "./media-kinds";

/** The pencil badge that opens a file picker, shown only on the photo step. */
function EditBadge({
  label,
  className,
  small = false,
  disabled,
  onPick,
}: {
  label: string;
  className?: string;
  small?: boolean;
  disabled: boolean;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={companyImageTypes.join(",")}
        aria-label={label}
        hidden
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onPick(file);
        }}
      />
      <button
        type="button"
        title={label}
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={cn(
          "flex items-center justify-center rounded-full bg-gray-0 text-gray-700 shadow-card transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40",
          small ? "size-6" : "size-7",
          focusRing,
          className,
        )}
      >
        <RiPencilLine {...iconProps} size={small ? 12 : 14} aria-hidden />
        <span className="sr-only">{label}</span>
      </button>
    </>
  );
}

/**
 * The profile a creator will see, filling in as the company types. The blocks
 * with nothing behind them yet stay grey, the way the design shows them.
 *
 * Passing `onPick` turns on the pencils, which is what the photo step uses to
 * let someone upload from the preview itself.
 *
 * `inline` drops the map backdrop and fills the column, for narrow screens
 * where the preview sits in the form instead of the right-hand pane.
 */
export function CompanyPreview({
  name,
  website = "",
  description,
  pictureMediaId,
  bannerMediaId,
  pictureUrl,
  bannerUrl,
  uploading = false,
  onPick,
  inline = false,
}: {
  inline?: boolean;
  name: string;
  /** Shown in the first box, as typed. */
  website?: string;
  description: string;
  pictureMediaId?: Id<"mediaUploads">;
  bannerMediaId?: Id<"mediaUploads">;
  /** A just-chosen image, shown before its upload finishes. */
  pictureUrl?: string;
  bannerUrl?: string;
  uploading?: boolean;
  onPick?: (kind: CompanyMediaKind, file: File) => void;
}) {
  const written = description.trim();
  const link = website.trim();
  // Null while the address is still half-typed, which should not become an href.
  const href = normalizeLink(website);
  const savedPicture = useCompanyLogo(pictureMediaId);
  const savedBanner = useCompanyLogo(bannerMediaId);
  const picture = pictureUrl ?? savedPicture?.url;
  const banner = bannerUrl ?? savedBanner?.url;

  return (
    <div
      className={cn(
        "relative flex w-full items-center justify-center overflow-hidden",
        !inline && "max-w-2xl",
      )}
    >
      {/* Scaled past the card so the map reads as a backdrop, the way the
          design shows it; the artwork is centred in its own file. */}
      {!inline && (
        <Image
          src="/onboarding/company-map.png"
          alt=""
          width={1728}
          height={3037}
          aria-hidden
          priority
          className="pointer-events-none absolute top-1/2 left-1/2 w-[100%] max-w-none -translate-x-1/2 -translate-y-1/2"
        />
      )}

      <article
        aria-label="Profile preview"
        className={cn(
          "relative w-full overflow-hidden rounded-lg bg-gray-0",
          inline ? "border border-gray-100" : "my-8 max-w-xs shadow-tile",
        )}
      >
        <div className="relative h-36 w-full bg-gray-100">
          {banner !== undefined && (
            <Image src={banner} alt="" fill sizes="20rem" className="object-cover" />
          )}
          {onPick && (
            <EditBadge
              label="Change banner"
              className="absolute top-3 right-3"
              disabled={uploading}
              onPick={(file) => onPick("company-banner", file)}
            />
          )}
        </div>
        <div className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-3">
            <span className="relative shrink-0">
              <span className="relative flex size-10 items-center justify-center overflow-hidden rounded-sm bg-gray-100 text-gray-500">
                {picture === undefined ? (
                  <RiBuilding2Line {...iconProps} size={20} aria-hidden />
                ) : (
                  <Image src={picture} alt="" fill sizes="2.5rem" className="object-cover" />
                )}
              </span>
              {onPick && (
                <EditBadge
                  small
                  label="Change profile picture"
                  className="absolute -right-2 -bottom-2"
                  disabled={uploading}
                  onPick={(file) => onPick("company-profile-picture", file)}
                />
              )}
            </span>
            <p className="min-w-0 truncate text-body-lg font-normal text-gray-700">{name}</p>
          </div>
          <div className="min-h-12 rounded-sm bg-gray-50 p-3">
            {href === null ? (
              link !== "" && (
                <p className="truncate text-body-sm font-normal text-gray-700">{link}</p>
              )
            ) : (
              <a
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className={cn(
                  "block truncate text-body-sm font-normal text-blue-primary underline-offset-4 hover:underline",
                  focusRing,
                )}
              >
                {link}
              </a>
            )}
          </div>
          <div className={cn("rounded-sm bg-gray-50 p-3", inline ? "min-h-24" : "min-h-64")}>
            {written !== "" && <p className="text-body-sm font-normal text-gray-700">{written}</p>}
          </div>
        </div>
      </article>
    </div>
  );
}
