"use client";

import { api } from "@convex/_generated/api";
import { RiSearchLine } from "@remixicon/react";
// Uncached on purpose: the cache would keep a failed read subscribed, so the
// boundary's Try again would only show the same error. Nothing else reads this
// query with these args through the cache, so remounting re-runs it.
// eslint-disable-next-line no-restricted-imports
import { useQuery } from "convex/react";
import { useDeferredValue, useState } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { TextField } from "@/components/text-field";
import { CreatorAvatar } from "@/components/creator-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PaginationControl } from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RequireAccount } from "@/features/users/components/require-account";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { SubmissionReviewModal } from "./submission-review-modal";
import { formatSubmittedDate, labels, type SubmissionQueueRow } from "../lib/queue";

type Row = SubmissionQueueRow;
type Tab = "all" | Row["status"];
type SortKey = "title" | "creatorName" | "campaignTitle" | "round" | "submittedAt" | "status";

const tabs: Tab[] = ["all", "pending", "changesRequested", "approved"];
// Rows hover past the text, so every cell pads 12px on both sides and the
// table reaches 12px into the page margin to keep the text in line.
const CELL = "px-3 last:pr-3";
const columns: { key: SortKey; label: string; width: string }[] = [
  { key: "title", label: "Assignment", width: "w-[58%] md:w-[26%]" },
  { key: "creatorName", label: "Creator", width: "hidden md:table-cell md:w-[22%]" },
  { key: "campaignTitle", label: "Campaign", width: "hidden md:table-cell md:w-[16%]" },
  { key: "round", label: "Round", width: "hidden md:table-cell md:w-[12%]" },
  { key: "submittedAt", label: "Submitted", width: "hidden md:table-cell md:w-[12%]" },
  { key: "status", label: "Status", width: "w-[42%] md:w-[12%]" },
];
const pageSize = 12;

/** Sorts the filtered queue, using the newest submission first when values tie. */
function compareRows(a: Row, b: Row, field: SortKey, ascending: boolean): number {
  const first = a[field];
  const second = b[field];
  const order =
    typeof first === "number" && typeof second === "number"
      ? first - second
      : String(first).localeCompare(String(second));
  return (
    (ascending ? order : -order) ||
    b.submittedAt - a.submittedAt ||
    a.submissionId.localeCompare(b.submissionId)
  );
}

/** The counts, filters and table of submissions stay in sync as decisions change. */
function SubmissionQueue() {
  const queue = useQuery(api.submissions.listCompanyQueue);
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [campaign, setCampaign] = useState("all");
  const [sort, setSort] = useState<{ field: SortKey; ascending: boolean }>({
    field: "submittedAt",
    ascending: false,
  });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Row>();
  const needle = useDeferredValue(search).trim().toLowerCase();
  const rows = queue?.rows ?? [];
  const reviewRow =
    selected &&
    (rows.find(
      (row) =>
        row.assignmentId === selected.assignmentId && row.deliverableId === selected.deliverableId,
    ) ??
      selected);
  const scoped = rows.filter(
    (row) =>
      (campaign === "all" || row.campaignId === campaign) &&
      (!needle ||
        [row.title, row.creatorName, row.campaignTitle].some((value) =>
          value.toLowerCase().includes(needle),
        )),
  );
  const counts = { all: scoped.length, pending: 0, changesRequested: 0, approved: 0 };
  for (const { status } of scoped) counts[status]++;
  const filtered = scoped
    .filter((row) => tab === "all" || row.status === tab)
    .sort((a, b) => compareRows(a, b, sort.field, sort.ascending));
  const pageCount = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.min(page, Math.max(pageCount, 1));
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const campaigns = [...new Map(rows.map((row) => [row.campaignId, row.campaignTitle]))].sort(
    ([, a], [, b]) => a.localeCompare(b),
  );
  const campaignOptions = [
    { value: "all", label: "All campaigns" },
    ...campaigns.map(([value, label]) => ({ value, label })),
  ];

  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as Tab);
          setPage(1);
        }}
        className="gap-8"
      >
        <div className="overflow-x-auto">
          <TabsList aria-label="Submission status" className="w-max min-w-full gap-4 sm:gap-6">
            {tabs.map((status) => (
              <TabsTrigger key={status} value={status} className="max-sm:text-body-sm">
                {labels[status]} {queue && <TabsCount>{counts[status]}</TabsCount>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value={tab} className="space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row">
            <TextField
              type="search"
              aria-label="Search submissions"
              placeholder="Search submissions"
              className="sm:w-88 [&_svg]:text-gray-400"
              icon={RiSearchLine}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            <Select
              items={campaignOptions}
              value={campaign}
              onValueChange={(value) => {
                setCampaign(value ?? "all");
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filter by campaign" className="min-w-0 w-full sm:w-43">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {campaignOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {queue === undefined ? (
            <div className="grid gap-4" role="status" aria-label="Loading submissions">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-11 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <p className="py-6 text-body text-gray-500">
              {search.trim() || campaign !== "all"
                ? "No submissions match these filters."
                : "No submissions in this tab."}
            </p>
          ) : (
            <>
              <div className="-mx-3">
                <Table
                  bare
                  aria-label="Submissions"
                  className="border-separate border-spacing-0 md:min-w-[760px]"
                >
                  <TableHeader>
                    {columns.map(({ key, label, width }) => (
                      <TableHead
                        key={key}
                        className={cn(width, CELL)}
                        sort={
                          sort.field === key
                            ? sort.ascending
                              ? "ascending"
                              : "descending"
                            : "unsorted"
                        }
                        onSort={() => {
                          setSort({ field: key, ascending: sort.field !== key || !sort.ascending });
                          setPage(1);
                        }}
                      >
                        {label}
                      </TableHead>
                    ))}
                  </TableHeader>
                  <TableBody>
                    {visible.map((row) => {
                      const round = `Round ${row.round}${row.roundIsCapped ? "+" : ""}`;
                      return (
                        // The title's button is the keyboard path; the row takes the pointer.
                        <TableRow
                          key={row.submissionId}
                          onClick={() => setSelected(row)}
                          className="cursor-pointer hover:[&>td]:bg-gray-25 [&>td:first-child]:rounded-l [&>td:last-child]:rounded-r"
                        >
                          <TableCell type="custom" className={cn("text-body", CELL)}>
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <button
                                type="button"
                                className={cn(
                                  "max-w-full cursor-pointer truncate rounded-xs text-left",
                                  focusRing,
                                )}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelected(row);
                                }}
                              >
                                {row.title}
                              </button>
                              {/* The other columns are hidden on small screens. */}
                              <span className="text-body-sm whitespace-normal text-gray-500 md:hidden">
                                {row.creatorName} · {row.campaignTitle} · {round}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell
                            type="custom"
                            className={cn("hidden text-body md:table-cell", CELL)}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <CreatorAvatar
                                tone="neutral"
                                name={row.creatorName}
                                mediaId={row.creatorPictureId}
                                className="shrink-0"
                              />
                              <span className="truncate font-medium">{row.creatorName}</span>
                            </div>
                          </TableCell>
                          <TableCell className={cn("hidden text-body md:table-cell", CELL)}>
                            {row.campaignTitle}
                          </TableCell>
                          <TableCell className={cn("hidden text-body md:table-cell", CELL)}>
                            {round}
                          </TableCell>
                          <TableCell className={cn("hidden text-body md:table-cell", CELL)}>
                            <time dateTime={new Date(row.submittedAt).toISOString()}>
                              {formatSubmittedDate(row.submittedAt)}
                            </time>
                          </TableCell>
                          <TableCell type="custom" className={CELL}>
                            <Badge
                              size="md"
                              className="max-sm:whitespace-normal"
                              tone={row.status === "pending" ? "primary" : "neutral"}
                            >
                              {labels[row.status]}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              {pageCount > 1 && (
                <PaginationControl
                  pageCount={pageCount}
                  page={currentPage}
                  onPageChange={setPage}
                  className="flex justify-center"
                />
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
      {selected && reviewRow && (
        <SubmissionReviewModal
          key={selected.submissionId}
          row={reviewRow}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
}

/** The company submissions route and its account and retry states. */
export function SubmissionsView() {
  const [attempt, setAttempt] = useState(0);
  return (
    <RequireAccount
      role="company"
      next="/submissions"
      wrongRole="This page is only available to company accounts."
    >
      <section className="flex w-full flex-col gap-8 px-4 py-8 sm:px-8 lg:gap-10 lg:p-16">
        <h1 className="text-heading-lg font-medium text-gray-950">Submissions</h1>
        <ErrorBoundary
          key={attempt}
          fallback={() => (
            <div role="alert" className="space-y-3">
              <p>We couldn’t load submissions.</p>
              <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
            </div>
          )}
        >
          <SubmissionQueue />
        </ErrorBoundary>
      </section>
    </RequireAccount>
  );
}
