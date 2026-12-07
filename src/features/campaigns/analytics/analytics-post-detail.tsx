"use client";

import { useId, useState, type RefObject } from "react";
import {
  RiExternalLinkLine,
  RiFileCopyLine,
  RiFilmLine,
  RiLink,
  RiMoreFill,
  RiScales3Line,
} from "@remixicon/react";
import { Chart } from "@/components/charts/line-chart";
import { FilterChip } from "@/components/filter-chip";
import { Modal } from "@/components/modal";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { VideoPreview } from "@/features/assignments/components/video-preview";
import { ANALYTICS_METRICS, chartCeiling, weekLabel } from "./analytics-shared";
import { formatCount, formatMoney } from "./data";
import type { AnalyticsPost, Metric } from "./types";

const DAY = 86400000;
const exactCount = new Intl.NumberFormat("en-US");

/** Presentation-only post analytics; sample posts never invoke assignment or payment operations. */
export function AnalyticsPostDetail({
  post,
  currency,
  referenceTime,
  open,
  onOpenChange,
  finalFocus,
}: {
  post: AnalyticsPost;
  currency: string;
  referenceTime: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const [metric, setMetric] = useState<Metric>("views");
  const [copyStatus, setCopyStatus] = useState<{ text: string; error: boolean } | null>(null);
  const performanceId = useId();
  const spendId = useId();
  const selected = ANALYTICS_METRICS.find((item) => item.value === metric)!;
  const history = [...post.history].sort((a, b) => a.at - b.at);
  const values = history.map((point) => point.metrics[metric]);
  const ceiling = chartCeiling(values);
  const spent = post.baseAmount + post.cpmAmount;
  const trackingDays = Math.max(0, Math.ceil((post.trackingEndsAt - referenceTime) / DAY));
  const money = (amount: number) => formatMoney(amount, currency);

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
        <span className="min-w-0 truncate text-body-sm text-gray-500">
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
            <DropdownMenuItem icon={RiFileCopyLine} onClick={() => void copy(post.id, "Post ID")}>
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
            <DropdownMenuItem icon={RiScales3Line} disabled>
              Open dispute
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <Badge>
            Posted{" "}
            <time dateTime={new Date(post.postedAt).toISOString()}>
              {weekLabel(post.postedAt, true)}
            </time>
          </Badge>
          <Button
            variant="secondary-ghost"
            size="sm"
            disabled
            className="rounded-full border border-gray-200 text-body-xs"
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
        <div className="grid min-w-0 gap-5 rounded-lg border border-gray-100 p-4 sm:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          {post.mediaUrl ? (
            <VideoPreview url={post.mediaUrl} label={`${post.title} video`} />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg bg-gray-50 text-gray-500">
              <RiFilmLine aria-hidden size={28} />
              <span className="text-body-xs">Sample media</span>
            </div>
          )}
          <div className="flex min-w-0 flex-col items-start gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden>
                <Avatar
                  size={40}
                  initials={getInitials(post.creator.name)}
                  className="[&>*]:bg-gray-50 [&>*]:text-gray-700"
                />
              </span>
              <div className="min-w-0">
                <p className="break-words text-body font-medium">{post.creator.name}</p>
                <p className="break-words text-body-sm text-gray-500">@{post.creator.handle}</p>
              </div>
            </div>
            <p className="break-words text-body-sm">{post.caption}</p>
            {post.url ? (
              <Button
                nativeButton={false}
                variant="secondary-subtle"
                size="sm"
                trailingIcon={RiExternalLinkLine}
                render={<a href={post.url} target="_blank" rel="noopener noreferrer" />}
              >
                View post on X
              </Button>
            ) : (
              <Button
                variant="secondary-subtle"
                size="sm"
                trailingIcon={RiExternalLinkLine}
                disabled
              >
                View post on X
              </Button>
            )}
          </div>
        </div>

        <section aria-labelledby={performanceId} className="flex flex-col gap-4">
          <h3 id={performanceId} className="text-body-lg font-medium">
            Performance
          </h3>
          <div className="flex flex-col gap-5 rounded-lg border border-gray-100 p-4">
            <div role="group" aria-label="Post performance metric" className="flex flex-wrap gap-2">
              {ANALYTICS_METRICS.map((item) => (
                <FilterChip
                  key={item.value}
                  selected={metric === item.value}
                  onPressedChange={() => setMetric(item.value)}
                  icon={item.icon}
                  showClear={false}
                >
                  {item.label}
                </FilterChip>
              ))}
            </div>
            <div>
              <p className="text-heading-md font-medium">
                {exactCount.format(post.metrics[metric])}
              </p>
              <p className="text-body-sm text-gray-500">Total {selected.label}</p>
            </div>
            {history.length > 0 ? (
              <Chart
                className="p-0 shadow-none!"
                compactLabels
                values={values}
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
              <p className="py-8 text-center text-body-sm text-gray-500">No {metric} yet</p>
            )}
            <p className="text-body-xs text-gray-500">
              {trackingDays > 0
                ? `Tracking ends in ${trackingDays} ${trackingDays === 1 ? "day" : "days"}`
                : "Tracking ended"}
            </p>
          </div>
        </section>

        <section aria-labelledby={spendId} className="flex flex-col gap-4">
          <h3 id={spendId} className="text-body-lg font-medium">
            Spend
          </h3>
          <div className="flex flex-col gap-5 rounded-lg border border-gray-100 p-4">
            <div>
              <p className="text-heading-md font-medium">{money(spent)}</p>
              <p className="text-body-sm text-gray-500">Total spend</p>
              <p className="mt-2 text-body-xs text-gray-500">
                {money(post.baseAmount)} base · {money(post.cpmRateAmount)} CPM ·{" "}
                {money(post.paymentCapAmount)} Payment Cap
              </p>
            </div>
            <dl className="flex flex-col gap-3 text-body-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Base payment</dt>
                <dd>{money(post.baseAmount)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">
                  CPM ({money(post.cpmRateAmount)} per 1K views, {formatCount(post.metrics.views)}{" "}
                  views)
                </dt>
                <dd className="shrink-0">{money(post.cpmAmount)}</dd>
              </div>
              <div className="flex justify-between gap-4 font-medium">
                <dt>Total so far</dt>
                <dd>{money(spent)}</dd>
              </div>
            </dl>
            {post.paymentCapAmount > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex justify-between gap-4 text-body-xs text-gray-500">
                  <span>Payment cap</span>
                  <span>
                    {money(spent)} of {money(post.paymentCapAmount)}
                  </span>
                </div>
                <Progress
                  value={Math.min(100, Math.max(0, (spent / post.paymentCapAmount) * 100))}
                  aria-label="Payment cap"
                  aria-valuetext={`${money(spent)} of ${money(post.paymentCapAmount)}`}
                />
              </div>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
