"use client";

import { RiTeamLine } from "@remixicon/react";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SettingsDialog } from "@/features/settings/components/settings-dialog";
import type { SettingsTab } from "@/features/settings/lib/settings-tabs";
import { useMe } from "@/features/users/hooks/use-me";

/** The first-company task cards from the company Home hi-fi. */
function WelcomeTask({
  title,
  icon,
  description,
  children,
}: {
  title: string;
  icon: ReactNode;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col items-start gap-5 rounded-lg bg-gray-0 p-6 shadow-page md:min-h-125"
    >
      <span
        aria-hidden
        className="flex size-10 items-center justify-center rounded-sm bg-blue-subtle"
      >
        {icon}
      </span>
      <div className="flex flex-col gap-2">
        <h3 className="text-body-lg leading-6 font-medium text-gray-950">{title}</h3>
        <p className="text-body-sm leading-[18px]! text-gray-500">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** Opens company settings on the Team tab, where admins invite teammates. */
function InviteTeamMembers() {
  const me = useMe();
  const trigger = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<SettingsTab | null>(null);
  const company = me?.synced && me.role === "company" ? me : null;
  return (
    <>
      <Button ref={trigger} disabled={!company} onClick={() => setTab("team")}>
        Invite team members
      </Button>
      {company && (
        <SettingsDialog
          me={company}
          open={tab !== null}
          tab={tab ?? "team"}
          onTabChange={setTab}
          onOpenChange={(open) => setTab(open ? (tab ?? "team") : null)}
          finalFocus={trigger}
        />
      )}
    </>
  );
}

/** No campaigns yet; admins can start setup through the existing operations. */
export function CompanyWelcome({ canCreate }: { canCreate: boolean }) {
  return (
    <>
      <h1 className="pr-8 text-heading-lg leading-[43px] font-medium text-gray-950">
        Welcome to Ohani
      </h1>
      <section aria-labelledby="company-welcome-todo" className="flex flex-col gap-6">
        <h2 id="company-welcome-todo" className="text-body-lg leading-6 font-medium text-gray-950">
          To-Do
        </h2>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,23.75rem))]">
          <WelcomeTask
            title="Invite team members"
            icon={<RiTeamLine className="size-4 text-blue-primary" />}
            description="Bring in the people who'll run campaigns with you. Admins can create campaigns and release payments; members can review creators."
          >
            {canCreate ? (
              <InviteTeamMembers />
            ) : (
              <p className="text-body-sm text-gray-500">Ask an admin to invite team members.</p>
            )}
          </WelcomeTask>
          <WelcomeTask
            title="Create your first campaign"
            icon={<Image src="/images/company-home/megaphone.svg" alt="" width={16} height={16} />}
            description="Campaigns are how creators find you. Set one up with a goal and a budget, and offers, submissions and earnings will start showing up here."
          >
            {canCreate ? (
              <Button
                variant="primary-subtle"
                render={<Link href="/campaigns/new" />}
                nativeButton={false}
              >
                Create a campaign
              </Button>
            ) : (
              <p className="text-body-sm text-gray-500">Ask an admin to create a campaign.</p>
            )}
          </WelcomeTask>
        </div>
      </section>
    </>
  );
}
