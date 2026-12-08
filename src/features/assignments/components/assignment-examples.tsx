"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiLoader4Line, RiPlayFill } from "@remixicon/react";
import { useAction } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

/** Shows the media references attached by the company to this deliverable. */
export function AssignmentExamples({
  deliverableId,
  mediaIds,
  title = "Example videos",
}: {
  deliverableId: Id<"deliverables">;
  mediaIds: Id<"mediaUploads">[];
  title?: string;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body-sm font-medium text-gray-500">{title}</h3>
      <ul className="grid gap-3 sm:grid-cols-2">
        {mediaIds.map((mediaId, index) => (
          <AssignmentExample
            key={mediaId}
            deliverableId={deliverableId}
            mediaId={mediaId}
            label={`Example ${index + 1}`}
          />
        ))}
      </ul>
    </section>
  );
}

/** Loads a private example only when the creator opens it. */
function AssignmentExample({
  deliverableId,
  mediaId,
  label,
}: {
  deliverableId: Id<"deliverables">;
  mediaId: Id<"mediaUploads">;
  label: string;
}) {
  const getExample = useAction(api.media.getDeliverableExample);
  const mounted = useRef(false);
  const [file, setFile] = useState<{ url: string; image: boolean; video: boolean }>();
  const [state, setState] = useState<"loading" | "error">();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (file) return () => URL.revokeObjectURL(file.url);
  }, [file]);

  async function loadExample() {
    setState("loading");
    try {
      const { bytes, contentType } = await getExample({ deliverableId, mediaId });
      if (!mounted.current) return;
      setFile({
        url: URL.createObjectURL(new Blob([bytes], { type: contentType })),
        image: contentType.startsWith("image/"),
        video: contentType.startsWith("video/"),
      });
      setState(undefined);
    } catch {
      if (mounted.current) setState("error");
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-gray-0 p-4 shadow-page">
      <span className="text-body-sm font-medium text-gray-950">{label}</span>
      {file ? (
        file.video ? (
          <video
            aria-label={label}
            src={file.url}
            controls
            autoPlay
            playsInline
            className="aspect-video w-full rounded-lg bg-gray-950 object-contain"
          />
        ) : file.image ? (
          // Blob URLs are created after authorized media reads in the browser.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={file.url}
            alt={label}
            className="aspect-video w-full rounded-lg bg-gray-50 object-contain"
          />
        ) : (
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "grid aspect-video w-full place-items-center rounded-lg bg-gray-50 text-body-sm text-gray-700 underline",
              focusRing,
            )}
          >
            Open {label.toLowerCase()}
          </a>
        )
      ) : (
        <button
          type="button"
          aria-label={
            state === "loading" ? `Loading ${label.toLowerCase()}` : `Play ${label.toLowerCase()}`
          }
          onClick={loadExample}
          disabled={state === "loading"}
          className={cn(
            "grid aspect-video w-full cursor-pointer place-items-center rounded-lg bg-gray-950 text-gray-0 disabled:cursor-progress",
            focusRing,
          )}
        >
          <span className="grid size-14 place-items-center rounded-full bg-gray-0/15">
            {state === "loading" ? (
              <RiLoader4Line aria-hidden className="size-7 animate-spin" />
            ) : (
              <RiPlayFill aria-hidden className="size-7" />
            )}
          </span>
        </button>
      )}
      {state === "error" && (
        <p role="alert" className="text-body-sm text-red-700">
          Couldn’t load this example. Try again.
        </p>
      )}
    </li>
  );
}
