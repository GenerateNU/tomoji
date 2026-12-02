"use client";

import { SETTINGS_TABS, type SettingsTab } from "../lib/settings-tabs";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

/** The section list: a left rail from md up, a scrolling row of buttons below. */
export function SettingsNav({
  tab,
  onTabChange,
  companyName,
}: {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  companyName: string;
}) {
  const groups = [
    { id: "you", label: "You" },
    { id: "company", label: companyName },
  ] as const;
  return (
    <nav
      aria-label="Settings"
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-gray-100 p-2 md:w-56 md:flex-col md:gap-5 md:overflow-visible md:border-r md:border-b-0 md:p-4"
    >
      {groups.map((group) => (
        <div key={group.id} className="flex gap-1 md:flex-col">
          <p className="hidden truncate px-3 pb-1 text-body-sm text-gray-500 md:block">
            {group.label}
          </p>
          {SETTINGS_TABS.filter((entry) => entry.group === group.id).map((entry) => {
            const active = entry.id === tab;
            return (
              <button
                key={entry.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onTabChange(entry.id)}
                className={cn(
                  "relative min-h-11 shrink-0 cursor-pointer rounded px-3 text-left text-body whitespace-nowrap transition-colors hover:bg-gray-50 md:whitespace-normal",
                  active ? "bg-gray-50 font-medium text-gray-950" : "text-gray-700",
                  focusRing,
                )}
              >
                {active ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-primary md:inset-x-auto md:top-2 md:bottom-2 md:left-0 md:h-auto md:w-[3px]"
                  />
                ) : null}
                {entry.label}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
