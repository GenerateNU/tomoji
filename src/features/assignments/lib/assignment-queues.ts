/**
 * The assignment workspace's tabs, in order. Home's assignment list names each
 * row's stage with the same wording.
 */
export const queues = [
  { value: "notStarted", label: "Not started" },
  { value: "review", label: "In review" },
  { value: "changesNeeded", label: "Changes needed" },
  { value: "approved", label: "Approved" },
] as const;

export type Queue = (typeof queues)[number]["value"];

export const QUEUE_LABELS = Object.fromEntries(
  queues.map(({ value, label }) => [value, label]),
) as Record<Queue, string>;
