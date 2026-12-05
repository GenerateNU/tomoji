"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiSearchLine } from "@remixicon/react";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { TextField } from "@/components/text-field";
import { Avatar, getInitials } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton, TabMessage } from "@/features/company-opportunities/modal/paginated-table";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { formatMoney } from "@/lib/money";
import {
  filterCreatorRows,
  opportunityOptions,
  sortCreatorRows,
  type CreatorSort,
  type CreatorSortKey,
} from "../lib/creator-rows";

const CAMPAIGN_OPTION_LIMIT = 100;

/** The creators on one campaign, with how many posts they have live and what they have earned. */
export function CampaignCreators({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  const result = useQuery(api.assignments.listCampaignCreators, {
    campaignId: campaignId as Id<"campaigns">,
  });
  const campaigns = useQuery(api.campaigns.list, {
    paginationOpts: { numItems: CAMPAIGN_OPTION_LIMIT, cursor: null },
  });
  const [search, setSearch] = useState("");
  const [opportunityId, setOpportunityId] = useState("all");
  const [sort, setSort] = useState<CreatorSort>({ key: "earnings", direction: "descending" });
  const debouncedSearch = useDebouncedValue(search, 250);

  const rows = result?.rows;
  const visible = useMemo(
    () =>
      rows === undefined
        ? []
        : sortCreatorRows(
            filterCreatorRows(rows, { search: debouncedSearch, opportunityId }),
            sort,
          ),
    [rows, debouncedSearch, opportunityId, sort],
  );
  const opportunities = useMemo(
    () => [{ value: "all", label: "All opportunities" }, ...opportunityOptions(rows ?? [])],
    [rows],
  );
  const campaignOptions = (campaigns?.page ?? []).map((campaign) => ({
    value: campaign._id as string,
    label: campaign.title,
  }));

  function toggleSort(key: CreatorSortKey) {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
        : { key, direction: key === "posts" || key === "earnings" ? "descending" : "ascending" },
    );
  }

  /** "unsorted" keeps the arrows visible on the columns not driving the order. */
  function sortState(key: CreatorSortKey): "unsorted" | CreatorSort["direction"] {
    return sort.key === key ? sort.direction : "unsorted";
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 py-10 sm:px-10 lg:px-12 lg:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-lg font-medium text-gray-950">Creators</h1>
        <p className="text-body text-gray-500">
          Everyone working on this campaign, with their posts and earnings
        </p>
      </header>

      <div className="flex flex-col gap-4 sm:flex-row">
        <TextField
          type="search"
          aria-label="Search creators"
          placeholder="Search creators"
          className="sm:w-100 [&_svg]:text-gray-400"
          icon={RiSearchLine}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          items={campaignOptions}
          value={campaignId}
          onValueChange={(value) => {
            if (value && value !== campaignId) router.push(`/campaigns/${value}/creators`);
          }}
        >
          <SelectTrigger aria-label="Filter by campaign" className="min-w-0 w-full sm:w-49">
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
        <Select
          items={opportunities}
          value={opportunityId}
          onValueChange={(value) => setOpportunityId(value ?? "all")}
        >
          <SelectTrigger aria-label="Filter by opportunity" className="min-w-0 w-full sm:w-49">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {opportunities.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {result?.isCapped && (
        <p className="text-body-sm text-gray-500">
          Showing a limited set of recent creators. Posts and earnings reflect these results.
        </p>
      )}

      {rows === undefined ? (
        <TableSkeleton label="Loading creators" />
      ) : rows.length === 0 ? (
        <TabMessage title="No creators yet">
          Creators appear here once they accept an offer on one of this campaign’s opportunities.
        </TabMessage>
      ) : visible.length === 0 ? (
        <TabMessage>No creators match these filters.</TabMessage>
      ) : (
        <TableCard bare hideTitle title="Creators" count={visible.length}>
          <TableHeader>
            <TableHead sort={sortState("creatorName")} onSort={() => toggleSort("creatorName")}>
              Creator
            </TableHead>
            <TableHead
              className="max-md:hidden"
              sort={sortState("opportunityTitle")}
              onSort={() => toggleSort("opportunityTitle")}
            >
              Opportunity
            </TableHead>
            <TableHead
              className="w-20 max-md:hidden"
              sort={sortState("posts")}
              onSort={() => toggleSort("posts")}
            >
              Posts
            </TableHead>
            <TableHead
              className="w-28"
              sort={sortState("earnings")}
              onSort={() => toggleSort("earnings")}
            >
              Earnings
            </TableHead>
          </TableHeader>
          <TableBody>
            {visible.map((row) => (
              <TableRow key={row.assignmentId}>
                <TableCell
                  avatar={<Avatar size={32} initials={getInitials(row.creatorName)} />}
                  secondary={<span className="md:hidden">{row.opportunityTitle}</span>}
                >
                  {row.creatorName}
                </TableCell>
                <TableCell className="max-md:hidden">{row.opportunityTitle}</TableCell>
                <TableCell className="tabular-nums max-md:hidden">{row.posts}</TableCell>
                <TableCell className="tabular-nums">{formatMoney(row.earnings)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableCard>
      )}
    </div>
  );
}
