"use client";

import { Combobox } from "@base-ui/react/combobox";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiCloseCircleFill, RiSearchLine } from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useId, useRef, useState } from "react";
import {
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { iconProps } from "@/lib/icons";
import { fieldBox, fieldBoxState, focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

export type CompanyAssignmentOption = FunctionReturnType<
  typeof api.assignments.searchForCompany
>[number];

export type CreatorOption = { creatorId: Id<"creators">; creatorName: string };

/** Each creator once, by name, as the design lists them. */
export function uniqueCreators(options: CompanyAssignmentOption[]): CreatorOption[] {
  const seen = new Map<Id<"creators">, CreatorOption>();
  for (const { creatorId, creatorName } of options) {
    if (!seen.has(creatorId)) seen.set(creatorId, { creatorId, creatorName });
  }
  return [...seen.values()].sort((a, b) => a.creatorName.localeCompare(b.creatorName));
}

/**
 * The company's creators, searched by name on the server (any creator with an
 * assignment, in any status). Picking one is the first step of a dispute; the
 * form then asks which assignment only if the creator has more than one.
 */
export function CreatorPicker({
  value,
  onValueChange,
  error,
  disabled,
}: {
  value: CreatorOption | null;
  onValueChange: (value: CreatorOption | null) => void;
  error?: string;
  disabled?: boolean;
}) {
  const inputId = useId();
  const messageId = `${inputId}-message`;
  const anchorRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState(value?.creatorName ?? "");
  const creatorName = useDebouncedValue(search.trim());
  // Once a creator is picked the input shows their name; list everyone again
  // so reopening the list doesn't narrow to just them.
  const query = value !== null && search === value.creatorName ? "" : creatorName;
  const options = useQuery(api.assignments.searchForCompany, { creatorName: query });
  const creators = options === undefined ? [] : uniqueCreators(options);

  return (
    <div className="group flex flex-col gap-2">
      <Label htmlFor={inputId} className="gap-0.5">
        Creator
        <span aria-hidden className="text-red-600">
          *
        </span>
      </Label>
      <Combobox.Root
        items={creators}
        // Filtered on the server.
        filter={null}
        value={value}
        onValueChange={onValueChange}
        inputValue={search}
        onInputValueChange={setSearch}
        disabled={disabled}
        itemToStringLabel={(option: CreatorOption) => option.creatorName}
        isItemEqualToValue={(a: CreatorOption, b: CreatorOption) => a.creatorId === b.creatorId}
      >
        <div
          ref={anchorRef}
          className={cn(fieldBox, fieldBoxState(!!error), "items-center gap-2 p-3")}
        >
          <RiSearchLine {...iconProps} className="shrink-0 text-gray-500" />
          <Combobox.Input
            id={inputId}
            placeholder="Search creator name"
            aria-required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? messageId : undefined}
            className="w-full min-w-0 bg-transparent text-body font-normal text-gray-950 outline-none placeholder:text-gray-400"
          />
          {value !== null && (
            <Combobox.Clear
              aria-label="Clear creator"
              className={cn(
                "-m-1 flex cursor-pointer rounded-full p-1 text-gray-400 hover:text-gray-500",
                focusRing,
              )}
            >
              <RiCloseCircleFill {...iconProps} aria-hidden />
            </Combobox.Clear>
          )}
        </div>
        <ComboboxContent anchor={anchorRef}>
          <ComboboxEmpty>
            {options === undefined
              ? "Searching…"
              : search.trim()
                ? "No creators match that name."
                : "No creators have worked with you yet."}
          </ComboboxEmpty>
          <ComboboxList>
            {(option: CreatorOption) => (
              <ComboboxItem key={option.creatorId} value={option}>
                <span className="truncate">{option.creatorName}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox.Root>
      {error && (
        <p id={messageId} className="text-body-sm font-normal text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
