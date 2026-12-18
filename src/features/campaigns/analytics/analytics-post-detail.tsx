"use client";

import { useId, useState, type RefObject } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
// Post-detail retries remount their boundary; cached failed reads would prevent recovery.
// eslint-disable-next-line no-restricted-imports
import { useQuery } from "convex/react";
import {
  RiExternalLinkLine,
  RiFileCopyLine,
  RiFilmLine,
  RiLink,
  RiMoreFill,
  RiScales3Line,
  RiTimeLine,
} from "@remixicon/react";
import { Chart } from "@/components/charts/line-chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Modal } from "@/components/modal";
import { CreatorAvatar } from "@/components/creator-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { SubmittedVideo } from "@/features/assignments/components/submitted-video";
import { AnalyticsAssignmentDialog } from "@/features/campaigns/analytics-actions/analytics-assignment-dialog";
import { AnalyticsDisputeDialog } from "@/features/campaigns/analytics-actions/analytics-dispute-dialog";
import {
  ANALYTICS_METRICS,
  AnalyticsLoading,
  AnalyticsPartial,
  chartCeiling,
  weekLabel,
} from "./analytics-shared";
import { analyticsRange, formatCount, formatAmount } from "./data";
import type { Metric } from "./types";

const DAY = 86400000;
const exactCount = new Intl.NumberFormat("en-US");

/** Details subscribe only while the post is open, so updated metrics and access stay current. */
export function AnalyticsPostDetail({
  campaignId,
  postId,
  title,
  historyReferenceTime,
  currency,
  referenceTime,
  open,
  onOpenChange,
  finalFocus,
}: {
  campaignId: Id<"campaigns">;
  postId: Id<"posts">;
  title: string;
  historyReferenceTime: number;
  currency: string;
  referenceTime: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const post = useQuery(
    api.campaignAnalytics.getPost,
    open ? { campaignId, postId, ...analyticsRange(historyReferenceTime, 42) } : "skip",
  );
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [metric, setMetric] = useState<Metric>("views");
  const [copyStatus, setCopyStatus] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const performanceId = useId();
  const spendId = useId();
  const selected = ANALYTICS_METRICS.find((item) => item.value === metric)!;
  if (!post)
    return (
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        finalFocus={finalFocus}
        className="max-w-[816px]"
      >
        <AnalyticsLoading label="Loading post details" compact />
      </Modal>
    );
  const history = [...post.history].sort((a, b) => a.at - b.at);
  const values = history.map((point) => point.metrics[metric]);
  const ceiling = chartCeiling(values);
  const spent = post.spentAmount;
  const trackingDays =
    post.trackingEndsAt === null
      ? null
      : Math.max(0, Math.ceil((post.trackingEndsAt - referenceTime) / DAY));
  const trackingLabel =
    post.trackingStopped || (post.trackingEndsAt !== null && post.trackingEndsAt < referenceTime)
      ? "Tracking ended"
      : trackingDays === null
        ? "Tracking time unavailable"
        : `Tracking ends in ${trackingDays} ${trackingDays === 1 ? "day" : "days"}`;
  const money = (amount: number | null) => formatAmount(amount, currency);

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus({ text: `${label} copied.`, error: false });
    } catch {
      setCopyStatus({
        text: `Couldn’t copy ${label.toLowerCase()}. Please try again.`,
        error: true,
      });
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={post.title}
      titleSize="lg"
      eyebrow={
        <span className="min-w-0 truncate text-body font-medium text-gray-950">
          {post.opportunity.title}
        </span>
      }
      finalFocus={finalFocus}
      className="max-h-[min(800px,calc(100dvh-32px))] max-w-[816px]"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="secondary-ghost"
                size="icon-sm"
                aria-label="Post actions"
                className="size-6 text-gray-500 max-md:size-11"
              />
            }
          >
            <RiMoreFill aria-hidden className="size-6" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              icon={RiFileCopyLine}
              onClick={() => void copy(post.xPostId, "Post ID")}
            >
              Copy post ID
            </DropdownMenuItem>
            <DropdownMenuItem
              icon={RiLink}
              disabled={!post.url}
              onClick={() => {
                if (post.url) void copy(post.url, "Post link");
              }}
            >
              Copy link to post
            </DropdownMenuItem>
            <DropdownMenuItem
              icon={RiScales3Line}
              disabled={!post.canOpenDispute || !post.assignmentId}
              onClick={() => setDisputeOpen(true)}
            >
              Open dispute
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        {post.isPartial && <AnalyticsPartial />}
        <div className="flex flex-wrap items-center gap-3">
          {post.postedAt !== null && (
            <Badge size="md" icon={RiTimeLine}>
              Posted{" "}
              <time dateTime={new Date(post.postedAt).toISOString()}>
                {weekLabel(post.postedAt, true)}
              </time>
            </Badge>
          )}
          <Button
            variant="secondary-ghost"
            size="sm"
            disabled={!post.canViewAssignment || !post.assignmentId}
            onClick={() => setAssignmentOpen(true)}
            icon={RiExternalLinkLine}
            className="h-auto rounded-full border border-gray-200 py-1.5 text-body-xs"
          >
            View assignment details
          </Button>
        </div>
        {copyStatus && (
          <p
            role="status"
            className={
              copyStatus.error ? "text-body-sm text-red-600" : "text-body-sm text-gray-500"
            }
          >
            {copyStatus.text}
          </p>
        )}
        <div className="grid min-w-0 gap-6 rounded-lg bg-gray-0 p-5 shadow-page sm:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          {post.mediaId ? (
            <SubmittedVideo mediaId={post.mediaId} />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg bg-gray-50 text-gray-500">
              <RiFilmLine aria-hidden size={28} />
              <span className="text-body-xs">Media unavailable</span>
            </div>
          )}
          <div className="flex min-w-0 flex-col items-start gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden>
                <CreatorAvatar
                  size={40}
                  name={post.creator.name}
                  mediaId={post.creator.profilePictureMediaId}
                  className="[&>*]:bg-gray-50 [&>*]:text-gray-700"
                />
              </span>
              <div className="min-w-0">
                <p className="break-words text-body font-medium">{post.creator.name}</p>
                {post.creator.handle && (
                  <p className="break-words text-body-sm text-gray-500">@{post.creator.handle}</p>
                )}
              </div>
            </div>
            <p className="break-words text-body">{post.caption}</p>
            {post.url ? (
              <Button
                nativeButton={false}
                variant="secondary-ghost"
                size="sm"
                className="mt-auto h-auto gap-2 rounded-full border border-gray-200 px-4 py-2 text-body-sm"
                icon={RiExternalLinkLine}
                render={<a href={post.url} target="_blank" rel="noopener noreferrer" />}
              >
                View post on X
              </Button>
            ) : (
              <Button
                variant="secondary-ghost"
                size="sm"
                className="mt-auto h-auto gap-2 rounded-full border border-gray-200 px-4 py-2 text-body-sm"
                icon={RiExternalLinkLine}
                disabled
              >
                View post on X
              </Button>
            )}
          </div>
        </div>

        <section
          aria-labelledby={performanceId}
          className="flex min-w-0 flex-col gap-5 rounded-lg bg-gray-0 p-4 shadow-page sm:p-6"
        >
          <h3 id={performanceId} className="text-body-lg font-medium">
            Performance
          </h3>
          <Tabs
            value={metric}
            onValueChange={(value) => setMetric(value as Metric)}
            className="min-w-0 gap-5"
          >
            <TabsList aria-label="Post performance metric" className="gap-3 sm:gap-6">
              {ANALYTICS_METRICS.map((item) => (
                <TabsTrigger
                  key={item.value}
                  value={item.value}
                  className="text-body-xs sm:text-body"
                >
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={metric} className="flex min-w-0 flex-col gap-5">
              <div>
                <p className="text-heading-md font-medium">
                  {post.metrics[metric] === null ? "—" : exactCount.format(post.metrics[metric])}
                </p>
                <p className="text-body text-gray-950">Total {selected.label}</p>
              </div>
              {values.some((value) => value !== null) ? (
                <Chart
                  className="p-0 shadow-none!"
                  compactLabels
                  values={values}
                  xValues={history.map((point) => point.at)}
                  min={0}
                  max={ceiling}
                  yAxisSide="right"
                  yLabels={[formatCount(ceiling), formatCount(ceiling / 2), "0"]}
                  labels={history.map((point, index) =>
                    index === 0 ||
                    index === Math.floor((history.length - 1) / 2) ||
                    index === history.length - 1
                      ? weekLabel(point.at)
                      : "",
                  )}
                  pointLabels={history.map((point) => weekLabel(point.at, true))}
                  format={(value) => exactCount.format(value)}
                  seriesLabel={selected.label}
                  aria-label={`Post ${selected.label.toLowerCase()} over time`}
                />
              ) : (
                <p className="py-8 text-center text-body-sm text-gray-500">
                  No {metric} history available
                </p>
              )}
              <p className="text-body-xs text-gray-500">{trackingLabel}</p>
            </TabsContent>
          </Tabs>
        </section>

        <section
          aria-labelledby={spendId}
          className="flex flex-col gap-5 rounded-lg bg-gray-0 p-4 shadow-page sm:p-6"
        >
          <h3 id={spendId} className="text-body-lg font-medium">
            Spend
          </h3>
          <div className="flex flex-col gap-5">
            <div>
              <p className="text-heading-md font-medium">{money(spent)}</p>
              <p className="text-body text-gray-950">Total spend</p>
              <p className="mt-2 text-body-xs text-gray-500">
                {money(post.fixedFeeAmount)} base · {money(post.cpmRateAmount)} CPM ·{" "}
                {money(post.paymentCapAmount)} Payment Cap
              </p>
            </div>
            <dl className="flex flex-col gap-3 text-body-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Base payment</dt>
                <dd>{money(post.baseAmount)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">CPM ({money(post.cpmRateAmount)} per 1K views)</dt>
                <dd className="shrink-0">{money(post.cpmAmount)}</dd>
              </div>
              <div className="flex justify-between gap-4 font-medium">
                <dt>Total so far</dt>
                <dd>{money(spent)}</dd>
              </div>
            </dl>
            {post.paymentCapAmount !== null && post.paymentCapAmount > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex justify-between gap-4 text-body-xs text-gray-500">
                  <span>Payment cap</span>
                  <span>
                    {money(spent)} of {money(post.paymentCapAmount)}
                  </span>
                </div>
                {spent === null ? (
                  <p className="text-body-xs text-gray-500">Payment cap progress unavailable</p>
                ) : (
                  <Progress
                    value={Math.min(100, Math.max(0, (spent / post.paymentCapAmount) * 100))}
                    aria-label="Payment cap"
                    aria-valuetext={`${money(spent)} of ${money(post.paymentCapAmount)}`}
                  />
                )}
              </div>
            )}
          </div>
        </section>
      </div>
      {post.assignmentId && (
        <>
          <AnalyticsAssignmentDialog
            campaignId={campaignId}
            assignmentId={post.assignmentId}
            deliverableId={post.deliverableId ?? undefined}
            submissionId={post.submissionId}
            title={post.title}
            creator={post.creator}
            open={assignmentOpen}
            onOpenChange={setAssignmentOpen}
            onCampaignClick={() => {
              setAssignmentOpen(false);
              onOpenChange(false);
            }}
          />
          <AnalyticsDisputeDialog
            assignmentId={post.assignmentId}
            postId={post.id}
            creatorName={post.creator.name}
            open={disputeOpen}
            onOpenChange={setDisputeOpen}
          />
        </>
      )}
    </Modal>
  );
}
