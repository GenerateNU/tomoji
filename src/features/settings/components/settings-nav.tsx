"use client";

import { useEffect, useRef } from "react";

import { useMediaQuery } from "@/hooks/use-media-query";
import { DialogTitle } from "@/components/ui/dialog";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { SETTINGS_NAV, type SettingsTab } from "../lib/settings-tabs";

const itemBase =
  "relative flex min-h-11 shrink-0 items-center gap-2 rounded px-3 text-left md:rounded-none md:px-8 text-body whitespace-nowrap md:w-full md:whitespace-normal [&_svg]:size-4 [&_svg]:shrink-0";
// The left bar at md+; mirrors SidebarItem. Below md the active item keeps a bottom bar instead.
const bar =
  "before:absolute before:inset-y-0 before:left-0 before:hidden before:w-0.75 before:bg-transparent before:transition-colors md:before:block";

/** The section list: a left rail from md up, a scrolling row of buttons below. */
export function SettingsNav({
  tab,
  onTabChange,
  companyName,
  disabled = false,
}: {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  companyName: string;
  disabled?: boolean;
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const selectedItem = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedItem.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab, isDesktop]);
  const groups = [
    { id: "you", label: "You" },
    { id: "company", label: companyName },
  ] as const;
  return (
    <div className="flex shrink-0 flex-col md:w-56 md:gap-6 md:border-r md:border-gray-100 md:py-8">
      <DialogTitle className="px-4 pt-4 pr-16 text-body-lg font-medium text-gray-950 md:px-8 md:py-0">
        Settings
      </DialogTitle>
      <nav
        aria-label="Settings sections"
        className="flex gap-1 overflow-x-auto border-b border-gray-100 p-2 md:flex-col md:gap-5 md:overflow-visible md:border-b-0 md:p-0"
      >
        {groups.map((group) => (
          <div key={group.id} className="flex gap-1 md:flex-col">
            <p className="hidden truncate px-3 pb-1 text-body-sm text-gray-500 md:block md:px-8">
              {group.label}
            </p>
            {SETTINGS_NAV.filter((entry) => entry.group === group.id).map((entry) => {
              const Icon = entry.icon;
              const active = entry.id === tab;
              const ActiveIcon = entry.activeIcon;
              return (
                <button
                  key={entry.id}
                  ref={active ? selectedItem : undefined}
                  type="button"
                  disabled={disabled}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onTabChange(entry.id)}
                  className={cn(
                    itemBase,
                    bar,
                    "cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:text-gray-500",
                    active
                      ? "font-medium text-gray-950 before:bg-blue-primary [&_svg]:text-gray-950"
                      : "text-gray-700 hover:text-gray-950 hover:before:bg-gray-100 hover:[&_svg]:text-gray-700",
                    focusRing,
                  )}
                >
                  {active ? <ActiveIcon {...iconProps} /> : <Icon {...iconProps} />}
                  {entry.label}
                  {active ? (
                    <span
                      aria-hidden
                      className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-primary md:hidden"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
