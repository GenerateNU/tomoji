"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import { RiArrowLeftLine, RiPencilLine } from "@remixicon/react";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Banner } from "@/components/banner";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OpportunityActions } from "../components/opportunity-actions";
import { OpportunityPreview } from "../components/opportunity-preview";
import { useCatalogOptions } from "../hooks/use-catalog-options";
import type { OpportunityInput } from "../lib/opportunity-form";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNow } from "@/hooks/use-now";
import { errorCode } from "@/lib/errors";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { ApplicationsTab } from "./applications-tab";
import { CreatorsTab } from "./creators-tab";
import { DeliverableDetails } from "./deliverable-details";
import { DeliverableFormModal } from "./deliverable-form-modal";
import { AddAssignment, DeliverablesTab } from "./deliverables-tab";
import { deliverableRules, type DeliverableRules } from "./lib/deliverable-rules";
import { countLabel } from "./lib/status-labels";
import { PAGE_SIZE } from "./paginated-table";
import { SubmissionsTab } from "./submissions-tab";

const created = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

export type CompanyOpportunityModalProps = {
  /** The opportunity to show. Null renders nothing and reads nothing. */
  opportunityId: Id<"opportunities"> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shows the "Edit opportunity" button; the caller opens its own editor. */
  onEdit?: () => void;
  /** Opens the matching workflow when entered from Home. */
  initialTab?: "assignments" | "applications";
};

// Figma calls a deliverable an "assignment". In the backend an assignment is
// a creator's claim on the opportunity, so code says deliverable and copy says
// assignment.
type View =
  | { kind: "list"; focus?: Id<"deliverables"> }
  | { kind: "details"; deliverableId: Id<"deliverables"> };

/** The assignment form stacked over either view; `deliverableId` is unset for a new one. */
type FormState = { open: boolean; deliverableId?: Id<"deliverables"> };

const MODAL_CLASS = "h-[min(52rem,calc(100dvh-32px))] sm:max-w-[56rem]";

// The hi-fi tags any state but live on the Created line.
const STATUS_TAG: Record<Exclude<Doc<"opportunities">["status"], "open">, string> = {
  draft: "Draft",
  paused: "Paused",
  closed: "Ended",
};

/**
 * The company's view of one opportunity: its assignments (backend
 * deliverables) and, in later tabs, the people and posts attached to it.
 */
export function CompanyOpportunityModal(props: CompanyOpportunityModalProps) {
  // A fresh boundary and view state each time the modal opens, so a failed
  // read or a half-finished form doesn't follow the user to the next opening.
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setSession((count) => count + 1);
  }
  if (props.opportunityId === null) return null;
  const key = `${props.opportunityId}:${session}`;
  return (
    <ErrorBoundary
      key={key}
      fallback={(error) => (
        <Modal
          open={props.open}
          onOpenChange={props.onOpenChange}
          title="Opportunity unavailable"
          className="sm:max-w-md"
        >
          <p className="text-body text-gray-700">
            {errorCode(error) === "not_found"
              ? "This opportunity was deleted or you no longer have access to it."
              : "Something went wrong loading this opportunity. Close this and try again."}
          </p>
        </Modal>
      )}
    >
      <OpportunityModalContent key={key} {...props} opportunityId={props.opportunityId} />
    </ErrorBoundary>
  );
}

function OpportunityModalContent({
  opportunityId,
  open,
  onOpenChange,
  onEdit,
  initialTab = "assignments",
}: CompanyOpportunityModalProps & { opportunityId: Id<"opportunities"> }) {
  const fetched = useQuery(api.opportunities.get, { opportunityId });
  // Only creators get the brief view (it carries `companyName`); a company
  // member never should, so treat it as unavailable rather than guess fields.
  const opportunity = fetched && "companyName" in fetched ? null : fetched;
  const campaign = useQuery(
    api.campaigns.get,
    opportunity ? { campaignId: opportunity.campaignId } : "skip",
  );
  const rows = useQuery(api.deliverables.list, { opportunityId });
  // Backend assignments are creators' claims: the Creators tab, and whether
  // any exist locks the opportunity's deliverables.
  const creators = usePaginatedQuery(
    api.assignments.list,
    { opportunityId },
    { initialNumItems: PAGE_SIZE },
  );
  const gated = opportunity?.isGated === true;
  const applications = usePaginatedQuery(
    api.applications.list,
    gated ? { opportunityId } : "skip",
    { initialNumItems: PAGE_SIZE },
  );
  const now = useNow();
  const [view, setView] = useState<View>({ kind: "list" });
  // Kept after closing so the form's title holds while it animates out.
  const [form, setForm] = useState<FormState>({ open: false });
  // A new assignment's row, which takes focus once its form closes.
  const justCreated = useRef<Id<"deliverables"> | null>(null);
  const [tab, setTab] = useState<string>(initialTab);
  const [previewing, setPreviewing] = useState(false);
  // Same subscription as the Submissions tab, so the count costs no extra read.
  const queue = useQuery(api.submissions.listOpportunityQueue, { opportunityId });
  const catalog = useCatalogOptions();

  const common = { open, onOpenChange, className: MODAL_CLASS, titleSize: "lg" } as const;

  if (opportunity === null) {
    return (
      <Modal {...common} titleSize="sm" className="sm:max-w-md" title="Opportunity unavailable">
        <p className="text-body text-gray-700">
          Only the company that owns this opportunity can manage it.
        </p>
      </Modal>
    );
  }

  if (opportunity === undefined || rows === undefined || campaign === undefined) {
    return (
      <Modal
        {...common}
        title={
          <>
            <span className="sr-only">Loading opportunity…</span>
            <Skeleton className="h-8 w-72 max-w-full" />
          </>
        }
      >
        <div aria-hidden className="flex flex-col gap-4">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="mt-4 h-8 w-96 max-w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </Modal>
    );
  }

  // Company members always get stored rows; the creator view lacks `createdBy`.
  const deliverables = rows.filter((row): row is Doc<"deliverables"> => "createdBy" in row);
  const rules = deliverableRules({
    opportunityStatus: opportunity.status,
    campaignStatus: campaign.status,
    deadline: opportunity.deadline,
    hasAssignments:
      creators.status === "LoadingFirstPage" ? undefined : creators.results.length > 0,
    count: deliverables.length,
    now,
  });
  const backToList = (focus?: Id<"deliverables">) => setView({ kind: "list", focus });
  // Each view is a new screen in the same dialog, so its back button takes
  // focus (keyed by view so it remounts) unless a form field claims it.
  const back = (onClick: () => void, autoFocus: boolean) => (
    <BackButton key={view.kind} onClick={onClick} autoFocus={autoFocus} />
  );

  const editing =
    form.deliverableId === undefined
      ? undefined
      : deliverables.find(({ _id }) => _id === form.deliverableId);
  // Edit opens with nothing to show if the row was deleted meanwhile.
  const formOpen = form.open && (form.deliverableId === undefined || editing !== undefined);
  // The form replaces the opportunity on screen, as in the sandbox. Hidden rather
  // than closed, so its tab, scroll and the control to refocus are still there.
  const behindForm = { className: cn(MODAL_CLASS, formOpen && "invisible") };
  const closeForm = () => setForm((current) => ({ ...current, open: false }));
  const formModal = (
    <DeliverableFormModal
      open={formOpen}
      onClose={closeForm}
      opportunityId={opportunityId}
      deliverable={editing}
      requireCriteria={opportunity.usesAiReviewDefault}
      onSaved={(deliverableId) => {
        justCreated.current = form.deliverableId === undefined ? deliverableId : null;
        closeForm();
      }}
      // A new row, else what opened the form: Add, or the row's menu button.
      // The list's controls aren't the dialog's trigger, so say so explicitly.
      finalFocus={() => {
        const id = justCreated.current;
        justCreated.current = null;
        const selector = id
          ? `[data-focus-target="${id}"]`
          : form.deliverableId === undefined
            ? '[data-focus-target="add"]'
            : `[data-menu-for="${form.deliverableId}"]`;
        return document.querySelector<HTMLElement>(selector) ?? true;
      }}
    />
  );

  if (view.kind === "details") {
    const deliverable = deliverables.find(({ _id }) => _id === view.deliverableId);
    if (!deliverable) {
      return (
        <Modal {...common} eyebrow={back(() => backToList(), true)} title="Assignment not found">
          <p className="text-body text-gray-700">
            This assignment was deleted. Go back to see the opportunity&apos;s current assignments.
          </p>
        </Modal>
      );
    }
    return (
      <Modal
        {...common}
        {...behindForm}
        eyebrow={back(() => backToList(deliverable._id), true)}
        title={deliverable.title}
        titleAddon={
          <Button
            variant="secondary-ghost"
            size="icon-sm"
            aria-label="Edit assignment"
            title={rules.canChange ? "Edit assignment" : rules.changeReason}
            disabled={!rules.canChange}
            onClick={() => setForm({ open: true, deliverableId: deliverable._id })}
          >
            <RiPencilLine size={20} aria-hidden />
          </Button>
        }
      >
        <DeliverableDetails
          deliverable={deliverable}
          deadline={opportunity.deadline}
          notice={rules.canChange ? undefined : <LockedNotice rules={rules} />}
        />
        {formModal}
      </Modal>
    );
  }

  const creatorCount = countLabel(creators.results.length, creators.status);
  const applicationCount = opportunity.isGated
    ? countLabel(applications.results.length, applications.status)
    : undefined;
  return (
    <Modal
      {...common}
      {...behindForm}
      title={opportunity.title}
      actions={
        <OpportunityActions
          opportunity={opportunity}
          now={now}
          onEdit={() => onEdit?.()}
          onPreview={() => setPreviewing(true)}
        />
      }
      // Add stays put at the bottom right while the list scrolls, as in the hi-fi;
      // an empty list carries its own Add.
      footer={
        tab === "assignments" && deliverables.length > 0 ? (
          <AddAssignment rules={rules} onAdd={() => setForm({ open: true })} />
        ) : undefined
      }
    >
      {/* The hi-fi sets the dates 16px under the title, closer than the modal's 24px. */}
      <div className="-mt-2 flex h-full flex-col gap-6">
        <div className="flex shrink-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-body-sm text-gray-500">
              Created {created.format(opportunity._creationTime)}
            </p>
            {opportunity.status === "open" ? null : (
              <Tag tone="neutral">{STATUS_TAG[opportunity.status]}</Tag>
            )}
          </div>
          <ExpandableText text={opportunity.description} />
        </div>
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <TabsList className="shrink-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
            <TabsTrigger value="assignments">
              Assignments <TabsCount>{deliverables.length}</TabsCount>
            </TabsTrigger>
            <TabsTrigger value="submissions">
              Submissions
              {queue ? <TabsCount>{queue.rows.length}</TabsCount> : null}
            </TabsTrigger>
            <TabsTrigger value="applications">
              Applications
              {applicationCount !== undefined ? <TabsCount>{applicationCount}</TabsCount> : null}
            </TabsTrigger>
            <TabsTrigger value="creators">
              Creators
              {creatorCount !== undefined ? <TabsCount>{creatorCount}</TabsCount> : null}
            </TabsTrigger>
          </TabsList>
          <TabPanel value="assignments">
            <DeliverablesTab
              opportunityId={opportunityId}
              deliverables={deliverables}
              submissions={queue?.rows}
              rules={rules}
              focusTarget={view.focus}
              onAdd={() => setForm({ open: true })}
              onOpen={(deliverableId) => setView({ kind: "details", deliverableId })}
              onEdit={(deliverableId) => setForm({ open: true, deliverableId })}
            />
          </TabPanel>
          <TabPanel value="submissions">
            <SubmissionsTab opportunityId={opportunityId} now={now} />
          </TabPanel>
          <TabPanel value="applications">
            <ApplicationsTab
              isGated={opportunity.isGated}
              results={applications.results}
              status={applications.status}
              loadMore={() => applications.loadMore(PAGE_SIZE)}
              now={now}
            />
          </TabPanel>
          <TabPanel value="creators">
            <CreatorsTab
              results={creators.results}
              status={creators.status}
              loadMore={() => creators.loadMore(PAGE_SIZE)}
            />
          </TabPanel>
        </Tabs>
      </div>
      <OpportunityPreview
        open={previewing}
        onOpenChange={setPreviewing}
        input={
          {
            ...opportunity,
            deliverables: deliverables.map(({ title, description }) => ({ title, description })),
          } as OpportunityInput
        }
        catalog={catalog}
      />
      {formModal}
    </Modal>
  );
}

/** A tab's gray, scrolling body under the tab bar. */
function TabPanel({ className, ...props }: ComponentProps<typeof TabsContent>) {
  return (
    <TabsContent
      className={cn("min-h-0 overflow-y-auto py-4 md:py-6", focusRing, className)}
      {...props}
    />
  );
}

function BackButton({ onClick, autoFocus }: { onClick: () => void; autoFocus: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Moves focus into the newly shown view of the open dialog.
      autoFocus={autoFocus}
      className={cn(
        "-mx-1 flex cursor-pointer items-center gap-1.5 rounded-xs px-1 text-body font-medium text-gray-950 hover:text-gray-700",
        focusRing,
      )}
    >
      <RiArrowLeftLine size={16} aria-hidden />
      <span>
        <span className="sr-only">Back to </span>
        Assignments
      </span>
    </button>
  );
}

function LockedNotice({ rules }: { rules: DeliverableRules }) {
  return <Banner tone="neutral">{rules.changeReason}</Banner>;
}

// The hi-fi keeps the description to one line; when it runs longer a toggle
// shows the rest.
function ExpandableText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={ref}
        className={cn(
          "max-w-full text-body text-gray-700",
          expanded ? "max-h-40 overflow-y-auto whitespace-pre-line" : "truncate",
        )}
      >
        {text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className={cn(
            "cursor-pointer rounded-xs text-body font-medium text-primary hover:underline",
            focusRing,
          )}
        >
          {expanded ? "See less" : "See more"}
        </button>
      ) : null}
    </div>
  );
}
