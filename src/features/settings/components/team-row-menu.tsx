"use client";

import { Fragment } from "react";
import { RiMoreLine } from "@remixicon/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

export type RowAction = {
  id: string;
  label: string;
  icon: IconComponent;
  destructive?: boolean;
  onSelect: () => void;
};

/** The "..." menu at the end of a team row. Destructive actions sit below a divider. */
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
          "flex size-10 cursor-pointer items-center justify-center rounded text-gray-700 transition-colors hover:bg-gray-50 hover:text-gray-950 disabled:cursor-not-allowed disabled:opacity-40 data-popup-open:bg-gray-50 data-popup-open:text-gray-950",
          focusRing,
        )}
      >
        <RiMoreLine {...iconProps} size={20} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action, index) => (
          <Fragment key={action.id}>
            {action.destructive && index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              icon={action.icon}
              variant={action.destructive ? "destructive" : "default"}
              onClick={action.onSelect}
            >
              {action.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
