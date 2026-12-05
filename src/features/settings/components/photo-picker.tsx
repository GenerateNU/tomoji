"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { companyImageTypes } from "@/features/onboarding/company/company-media";
import type { IconComponent } from "@/lib/icons";

/** A hidden file input behind a button, for images that upload as soon as they are picked. */
export function ImagePickButton({
  label,
  disabled,
  onPick,
  children,
  variant = "secondary-subtle",
  size = "sm",
  className,
  icon,
  tooltip,
}: {
  label: string;
  disabled?: boolean;
  onPick: (file: File) => void;
  children?: ReactNode;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
  className?: string;
  icon?: IconComponent;
  /** Visual hint on hover and focus; the button's own name stays `label`. */
  tooltip?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  // After a click the native picker takes focus; when it returns, focus lands back on the
  // button and would reopen the tooltip. Stay closed until the pointer or focus leaves.
  const suppressTooltip = useRef(false);

  const button = (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      icon={icon}
      disabled={disabled}
      aria-label={children === undefined ? label : undefined}
      onClick={() => {
        suppressTooltip.current = true;
        setTooltipOpen(false);
        input.current?.click();
      }}
      onPointerLeave={() => {
        suppressTooltip.current = false;
      }}
      onBlur={() => {
        suppressTooltip.current = false;
      }}
    >
      {children}
    </Button>
  );

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={companyImageTypes.join(",")}
        aria-label={label}
        tabIndex={-1}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onPick(file);
        }}
      />
      {tooltip ? (
        <Tooltip
          open={tooltipOpen && !disabled}
          onOpenChange={(next) => {
            if (next && suppressTooltip.current) return;
            setTooltipOpen(next);
          }}
        >
          <TooltipTrigger render={button} />
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        button
      )}
    </>
  );
}
