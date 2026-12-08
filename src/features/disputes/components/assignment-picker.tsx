"use client";

import { Combobox } from "@base-ui/react/combobox";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiCheckboxMultipleLine, RiCloseLine, RiSearchLine } from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useId, useRef, useState, type ReactNode } from "react";
import {
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { CompanyAvatar, getInitials } from "@/components/ui/avatar";
import { Label } from "@/components/ui/label";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { iconProps } from "@/lib/icons";
import { fieldBox, fieldBoxState, focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

type AssignmentOption = FunctionReturnType<typeof api.assignments.searchMine>[number];

/** A company the creator has worked with. */
export type CompanyChoice = Pick<
  AssignmentOption,
  "companyId" | "companyName" | "companyLogoMediaId"
>;

/**
 * What the dispute is about, within the chosen company. An opportunity is a
 * general dispute with the company about it; an assignment is about the work
 * itself. Both belong to the same assignment record, which the dispute is
 * filed against.
 */
export type DisputeObject = {
  key: string;
  kind: "opportunity" | "assignment";
  title: string;
  assignmentId: Id<"assignments">;
  companyName: string;
};

function uniqueCompanies(options: AssignmentOption[]): CompanyChoice[] {
  const seen = new Map<Id<"companies">, CompanyChoice>();
  for (const { companyId, companyName, companyLogoMediaId } of options) {
    if (!seen.has(companyId)) seen.set(companyId, { companyId, companyName, companyLogoMediaId });
  }
  return [...seen.values()];
}

/** Each assignment as two choices: its opportunity, then the assignment itself. */
function disputeObjects(options: AssignmentOption[]): DisputeObject[] {
  return options.flatMap(({ assignmentId, companyName, opportunityTitle, deliverableTitle }) => [
    {
      key: `${assignmentId}:opportunity`,
      kind: "opportunity" as const,
      title: opportunityTitle,
      assignmentId,
      companyName,
    },
    {
      key: `${assignmentId}:assignment`,
      kind: "assignment" as const,
      title: deliverableTitle ?? opportunityTitle,
      assignmentId,
      companyName,
    },
  ]);
}

/** Step one: the company the dispute is with, searched by name. */
export function CompanyPicker({
  value,
  onValueChange,
  error,
}: {
  value: CompanyChoice | null;
  onValueChange: (value: CompanyChoice | null) => void;
  error?: string;
}) {
  const [search, setSearch] = useState("");
  // Once a pick fills the box with its name, list every company again.
  const query = useDebouncedValue(
    value !== null && search === value.companyName ? "" : search.trim(),
  );
  const options = useQuery(api.assignments.searchMine, { search: query });
  const companies = options === undefined ? [] : uniqueCompanies(options);

  return (
    <SearchField
      label="Company"
      clearLabel="Clear company"
      placeholder="Search by company name"
      error={error}
      items={companies}
      filter={null}
      value={value}
      onValueChange={onValueChange}
      search={search}
      onSearchChange={setSearch}
      itemToStringLabel={(company: CompanyChoice) => company.companyName}
      isItemEqualToValue={(a: CompanyChoice, b: CompanyChoice) => a.companyId === b.companyId}
      empty={
        options === undefined
          ? "Searching…"
          : search.trim()
            ? "No companies match that name."
            : "You haven't worked with any companies yet."
      }
      renderItem={(company: CompanyChoice) => (
        <ComboboxItem key={company.companyId} value={company} className="gap-3 py-3">
          <CompanyLogo company={company} />
          <span className="truncate font-medium">{company.companyName}</span>
        </ComboboxItem>
      )}
    />
  );
}

/**
 * Step two: an opportunity or assignment with the chosen company. Opportunity
 * rows carry the company's logo and assignment rows the Assignments icon, as
 * in the design.
 */
export function DisputeObjectPicker({
  company,
  value,
  onValueChange,
  error,
}: {
  company: CompanyChoice;
  value: DisputeObject | null;
  onValueChange: (value: DisputeObject | null) => void;
  error?: string;
}) {
  const [search, setSearch] = useState("");
  const options = useQuery(api.assignments.searchMine, { companyId: company.companyId });
  const objects = options === undefined ? [] : disputeObjects(options);

  return (
    <SearchField
      label="Select Dispute Object"
      clearLabel="Clear assignment or opportunity"
      placeholder="Find the relevant assignment or opportunity"
      error={error}
      items={objects}
      // A company has few, so they're filtered here by title.
      value={value}
      onValueChange={onValueChange}
      search={search}
      onSearchChange={setSearch}
      itemToStringLabel={(object: DisputeObject) => object.title}
      isItemEqualToValue={(a: DisputeObject, b: DisputeObject) => a.key === b.key}
      empty={
        options === undefined ? "Loading…" : "No assignments or opportunities match that search."
      }
      renderItem={(object: DisputeObject) => {
        return (
          <ComboboxItem key={object.key} value={object} className="gap-3 py-3">
            {object.kind === "opportunity" ? (
              <CompanyLogo company={company} />
            ) : (
              // Boxed to the logo's 24px so every title lines up.
              <span className="flex size-6 shrink-0 items-center justify-center">
                <RiCheckboxMultipleLine {...iconProps} aria-hidden className="text-gray-500" />
              </span>
            )}
            <span className="truncate font-medium">{object.title}</span>
            <span className="sr-only">
              , {object.kind === "opportunity" ? "opportunity" : "assignment"}
            </span>
          </ComboboxItem>
        );
      }}
    />
  );
}

/** A labelled, required search box with a dropdown of matches and a clear button. */
function SearchField<Item>({
  label,
  clearLabel,
  placeholder,
  error,
  items,
  filter,
  value,
  onValueChange,
  search,
  onSearchChange,
  itemToStringLabel,
  isItemEqualToValue,
  empty,
  renderItem,
}: {
  label: string;
  clearLabel: string;
  placeholder: string;
  error?: string;
  items: Item[];
  /** `null` when the server already filtered; otherwise matches by label. */
  filter?: null;
  value: Item | null;
  onValueChange: (value: Item | null) => void;
  search: string;
  onSearchChange: (search: string) => void;
  itemToStringLabel: (item: Item) => string;
  isItemEqualToValue: (a: Item, b: Item) => boolean;
  empty: ReactNode;
  renderItem: (item: Item) => ReactNode;
}) {
  const inputId = useId();
  const messageId = `${inputId}-message`;
  const anchorRef = useRef<HTMLDivElement>(null);

  return (
    <div className="group flex flex-col gap-2">
      <Label htmlFor={inputId} className="gap-0.5">
        {label}
        <span aria-hidden className="text-red-600">
          *
        </span>
      </Label>
      <Combobox.Root
        items={items}
        {...(filter === null ? { filter: null } : {})}
        value={value}
        onValueChange={onValueChange}
        inputValue={search}
        onInputValueChange={onSearchChange}
        itemToStringLabel={itemToStringLabel}
        isItemEqualToValue={isItemEqualToValue}
      >
        <div
          ref={anchorRef}
          className={cn(fieldBox, fieldBoxState(!!error), "items-center gap-2 p-3")}
        >
          <RiSearchLine {...iconProps} className="shrink-0 text-gray-500" />
          <Combobox.Input
            id={inputId}
            placeholder={placeholder}
            aria-required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? messageId : undefined}
            className="w-full min-w-0 bg-transparent text-body font-normal text-gray-950 outline-none placeholder:text-gray-400"
          />
          {(value !== null || search !== "") && (
            <Combobox.Clear
              aria-label={clearLabel}
              onClick={() => onSearchChange("")}
              className={cn(
                "-m-1 flex cursor-pointer rounded-xs p-1 text-gray-500 hover:text-gray-950",
                focusRing,
              )}
            >
              <RiCloseLine {...iconProps} aria-hidden />
            </Combobox.Clear>
          )}
        </div>
        <ComboboxContent anchor={anchorRef}>
          <ComboboxEmpty>{empty}</ComboboxEmpty>
          <ComboboxList>{renderItem}</ComboboxList>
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

/** The company's logo, falling back to its initials while it loads or if there's none. */
function CompanyLogo({ company }: { company: CompanyChoice }) {
  const logo = useCompanyLogo(company.companyLogoMediaId);
  return (
    <CompanyAvatar size={24} src={logo.url} alt="" initials={getInitials(company.companyName)} />
  );
}
