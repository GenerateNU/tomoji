export const TRANSCRIPTION_POLL_INTERVAL_MS = 10_000;
export const TRANSCRIPTION_MAX_POLLS = 60;
export const TRANSCRIPTION_MAX_RETRIES = 3;
export const TRANSCRIPTION_TIMEOUT_MS = 10 * 60_000;

/** Both consumers are switched on separately; a video is transcribed when either one wants it. */
export function transcriptionEnabled(values: {
  AI_REVIEW_ENABLED?: string;
  VIDEO_FINGERPRINT_ENABLED?: string;
}): boolean {
  return values.AI_REVIEW_ENABLED === "true" || values.VIDEO_FINGERPRINT_ENABLED === "true";
}
