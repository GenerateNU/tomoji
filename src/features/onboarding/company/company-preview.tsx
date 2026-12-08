"use client";

import { RiAddLine, RiPencilLine } from "@remixicon/react";
import Image from "next/image";
import { useRef, type ReactNode } from "react";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import type { Id } from "@convex/_generated/dataModel";
import { normalizeLink } from "../lib/validation";
import { companyImageTypes } from "./company-media";
import type { CompanyMediaKind } from "./media-kinds";

/**
 * A blue image tile. With `onPick` the whole tile is the upload button: a "+"
 * while empty, a pencil once it holds an image.
 */
function ImageTile({
  src,
  noun,
  className,
  sizes,
  disabled,
  onPick,
}: {
  src?: string;
  /** "banner" or "company logo", for the button's name. */
  noun: string;
  className: string;
  sizes: string;
  disabled: boolean;
  onPick?: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const image = src !== undefined && (
    <Image src={src} alt="" fill sizes={sizes} className="object-cover" />
  );
  const tile = cn("relative shrink-0 overflow-hidden rounded-lg bg-blue-subtle", className);
  if (onPick === undefined) return <div className={tile}>{image}</div>;

  const label = `${src === undefined ? "Upload" : "Replace"} ${noun}`;
  let badge: ReactNode;
  if (src === undefined) {
    badge = (
      <span className="flex size-8 items-center justify-center rounded-full bg-blue-primary text-gray-0">
        <RiAddLine {...iconProps} size={16} aria-hidden />
      </span>
    );
  } else {
    badge = (
      <span className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-full bg-gray-0 text-gray-700 shadow-card">
        <RiPencilLine {...iconProps} size={14} aria-hidden />
      </span>
    );
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={companyImageTypes.join(",")}
        hidden
        tabIndex={-1}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onPick(file);
        }}
      />
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={cn(
          tile,
          "flex items-center justify-center transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60",
          focusRing,
        )}
      >
        {image}
        {badge}
      </button>
    </>
  );
}

/**
 * The profile a creator will see, filling in as the company types. Until
 * something is entered, each box shows what it will hold, the way the design
 * shows it.
 *
 * Passing `onPick` turns the banner and logo into upload buttons, which is
 * what the photo step uses to let someone upload from the preview itself.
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
}: {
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
  const placeholder = "text-gray-400";

  return (
    <article
      aria-label="Profile preview"
      className="flex w-full max-w-85 flex-col gap-4 rounded-lg bg-gray-0 p-4 shadow-tile"
    >
      <ImageTile
        src={banner}
        noun="banner"
        className="h-25 w-full"
        sizes="20rem"
        disabled={uploading}
        onPick={onPick && ((file) => onPick("company-banner", file))}
      />
      <div className="flex items-center gap-3">
        <ImageTile
          src={picture}
          noun="company logo"
          className="size-14"
          sizes="3.5rem"
          disabled={uploading}
          onPick={onPick && ((file) => onPick("company-profile-picture", file))}
        />
        <p
          className={cn(
            "min-w-0 truncate text-body-lg font-medium",
            name.trim() === "" ? placeholder : "text-gray-950",
          )}
        >
          {name.trim() === "" ? "Company name" : name}
        </p>
      </div>
      <div className="rounded-sm bg-gray-50 p-3 text-body-sm font-normal">
        {link === "" ? (
          <p className={cn("truncate", placeholder)}>www.yourdomain.com</p>
        ) : href === null ? (
          <p className="truncate text-gray-700">{link}</p>
        ) : (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className={cn(
              "block truncate text-blue-primary underline-offset-4 hover:underline",
              focusRing,
            )}
          >
            {link}
          </a>
        )}
      </div>
      <div className="min-h-20 rounded-sm bg-gray-50 p-3 text-body-sm font-normal">
        <p className={cn("break-words", written === "" ? placeholder : "text-gray-700")}>
          {written === "" ? "Who you are and what you’re building." : written}
        </p>
      </div>
    </article>
  );
}
