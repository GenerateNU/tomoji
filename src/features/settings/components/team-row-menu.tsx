"use client";

import { RiMore2Line } from "@remixicon/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

export type RowAction = { id: string; label: string; destructive?: boolean; onSelect: () => void };

/** The "..." menu at the end of a team row. */
export function TeamRowMenu({
  name,
  actions,
  disabled,
}: {
  name: string;
  actions: RowAction[];
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Actions for ${name}`}
        disabled={disabled}
        className={cn(
          "flex size-11 cursor-pointer items-center justify-center rounded text-gray-500 transition-colors hover:text-gray-950 disabled:cursor-not-allowed disabled:opacity-40",
          focusRing,
        )}
      >
        <RiMore2Line {...iconProps} size={20} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            variant={action.destructive ? "destructive" : "default"}
            onClick={action.onSelect}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
