"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiAddLine, RiFlagLine, RiHeartLine, RiTranslate2, RiUser3Line } from "@remixicon/react";
import { useQuery } from "convex/react";
import { useCallback, useEffect, useState, type RefObject } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { StatTile } from "@/components/stat-tile";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCatalogLabels } from "@/features/applications/hooks/use-catalog-labels";
import {
  ProfileChips,
  ProfileFact,
  ProfileSocialLinks,
} from "@/features/profile/components/creator-profile-parts";
import { errorCode, errorMessage } from "@/lib/errors";
import { formatFollowerRange } from "@/lib/follower-ranges";
import { iconProps } from "@/lib/icons";

export type ProfileTarget = {
  creatorId: Id<"creators">;
  creatorName: string;
  posts: number;
  avgLikes: number | null;
};

const likesFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function ProfileSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading creator">
      <Skeleton className="h-5 w-56" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    </div>
  );
}

function ProfileBody({
  target,
  onJoined,
}: {
  target: ProfileTarget;
  onJoined: (joinedAt: number) => void;
}) {
  const creator = useQuery(api.creators.get, { creatorId: target.creatorId });
  const countries = useQuery(api.countries.list, {});
  const labels = useCatalogLabels();
  const joinedAt = creator?.joinedAt;
  useEffect(() => {
    if (joinedAt !== undefined) onJoined(joinedAt);
  }, [joinedAt, onJoined]);
  if (creator === undefined || countries === undefined || !labels.loaded)
    return <ProfileSkeleton />;

  const country = countries?.find((entry) => entry.code === creator.countryOfResidence);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {country && <ProfileFact icon={RiFlagLine} value={country.name} />}
        {creator.languages.length > 0 && (
          <ProfileFact
            icon={RiTranslate2}
            value={creator.languages.map(labels.language).join(", ")}
          />
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          icon={<RiUser3Line {...iconProps} />}
          label="Followers"
          value={creator.followerRange ? formatFollowerRange(creator.followerRange) : "—"}
        />
        <StatTile icon={<RiAddLine {...iconProps} />} label="Posts" value={target.posts} />
        <StatTile
          icon={<RiHeartLine {...iconProps} />}
          label="Avg. likes per post"
          value={target.avgLikes === null ? "—" : likesFormat.format(target.avgLikes)}
        />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <ProfileChips label="Niches" values={creator.niches.map(labels.niche)} />
        <ProfileChips label="Skills" values={creator.skills.map(labels.skill)} />
      </div>

      <ProfileSocialLinks
        xId={creator.xId}
        githubLink={creator.githubLink}
        linkedinLink={creator.linkedinLink}
        additionalLinks={creator.additionalLinks}
      />
    </div>
  );
}

/** One creator's profile and campaign stats, opened from the Creators table. */
export function CreatorProfileModal({
  creator,
  onOpenChange,
  finalFocus,
}: {
  creator: ProfileTarget | null;
  onOpenChange: (open: boolean) => void;
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  const [attempt, setAttempt] = useState(0);
  // The join date comes with the profile query, which the body owns.
  const [loaded, setLoaded] = useState<{
    creatorId: Id<"creators">;
    joinedAt: number;
  } | null>(null);
  const joined =
    creator !== null && loaded?.creatorId === creator.creatorId
      ? new Date(loaded.joinedAt).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        })
      : undefined;
  const creatorId = creator?.creatorId;
  const onJoined = useCallback(
    (joinedAt: number) => {
      if (creatorId !== undefined) setLoaded({ creatorId, joinedAt });
    },
    [creatorId],
  );

  return (
    <Modal
      open={creator !== null}
      onOpenChange={onOpenChange}
      title={
        creator && (
          <span className="flex items-center gap-3">
            <span aria-hidden className="flex">
              <Avatar size={64} tone="neutral" initials={getInitials(creator.creatorName)} />
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="break-words">{creator.creatorName}</span>
              {joined && (
                <span className="text-body-sm font-normal text-gray-500">Joined {joined}</span>
              )}
            </span>
          </span>
        )
      }
      className="max-w-3xl"
      finalFocus={finalFocus}
    >
      {creator !== null && (
        <ErrorBoundary
          key={`${creator.creatorId}-${attempt}`}
          fallback={(error) => (
            <div className="flex flex-col items-start gap-4">
              <p role="alert" className="text-body text-gray-700">
                {errorMessage(error, {
                  not_found: "This creator is no longer available",
                })}
              </p>
              {errorCode(error) !== "not_found" && (
                <Button variant="secondary-subtle" onClick={() => setAttempt((value) => value + 1)}>
                  Try again
                </Button>
              )}
            </div>
          )}
        >
          <ProfileBody target={creator} onJoined={onJoined} />
        </ErrorBoundary>
      )}
    </Modal>
  );
}
