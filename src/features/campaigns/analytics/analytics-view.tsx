"use client";

import { RiRestartLine, RiTwitterXLine } from "@remixicon/react";
import { Tabs, TabsContent, TabsList, TabsTrigger, TabsCount } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/select-field";
import { iconProps } from "@/lib/icons";
import { SpendTab } from "./spend-tab";
import { PerformanceTab } from "./performance-tab";
import { PostsTab } from "./posts-tab";
import type { CampaignAnalyticsData } from "./types";

type AnalyticsViewProps = {
  data: CampaignAnalyticsData;
  sample?: boolean;
  preview?: "populated" | "empty";
  onPreviewChange?: (value: "populated" | "empty") => void;
};

/** Pure presentation boundary: replace the sample source when campaign queries ship. */
export function AnalyticsView({
  data,
  sample = true,
  preview = "populated",
  onPreviewChange,
}: AnalyticsViewProps) {
  return (
    <section
      className="min-w-0 flex-1 bg-gray-0 px-4 py-8 sm:px-8 lg:p-16"
      aria-labelledby="analytics-heading"
    >
      <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2.5">
          <h1 id="analytics-heading" className="text-heading-lg text-gray-950">
            Analytics
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-body text-gray-600">
            <RiRestartLine {...iconProps} />
            {sample ? "Sample snapshot" : "Updated"}{" "}
            {new Intl.DateTimeFormat("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            }).format(data.updatedAt)}
            <RiTwitterXLine {...iconProps} size={14} />
          </p>
        </div>
        {sample && (
          <div className="flex items-center gap-3" aria-label="Sample data preview">
            <Badge tone="primary">Sample data</Badge>
            {onPreviewChange && (
              <SelectField
                label={<span className="sr-only">Preview data</span>}
                className="w-36 gap-0"
                value={preview}
                options={[
                  { value: "populated", label: "Populated" },
                  { value: "empty", label: "Empty" },
                ]}
                onValueChange={(value) => {
                  if (value === "populated" || value === "empty") onPreviewChange(value);
                }}
              />
            )}
          </div>
        )}
      </header>
      <Tabs defaultValue="spend" className="gap-8">
        <TabsList aria-label="Campaign analytics">
          <TabsTrigger value="spend">Spend</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="posts">
            Posts <TabsCount>{data.posts.length}</TabsCount>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="spend">
          <SpendTab data={data} />
        </TabsContent>
        <TabsContent value="performance">
          <PerformanceTab data={data} />
        </TabsContent>
        <TabsContent value="posts">
          <PostsTab data={data} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
