"use client";

import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { companyImageTypes } from "@/features/onboarding/company/company-media";

/** A hidden file input behind a button, for images that upload as soon as they are picked. */
export function ImagePickButton({
  label,
  disabled,
  onPick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPick: (file: File) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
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
      <Button
        type="button"
        variant="secondary-subtle"
        size="sm"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {children ?? label}
      </Button>
    </>
  );
}
