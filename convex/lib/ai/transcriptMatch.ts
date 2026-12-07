// Operational starting points, not calibrated accuracy guarantees. Approve with TLs
// before enabling. X re-encodes every upload, so the published audio is never the
// byte-identical file and the two transcripts never match exactly.
export const VIDEO_DURATION_TOLERANCE_MS = 2_000;
export const TRANSCRIPT_MATCH_MIN_SIMILARITY = 0.85;
// Dropping half of a script and replacing it scores about 0.53, so the mismatch
// ceiling sits above that: only a transcript that still follows the same words in
// the same order, badly heard, lands in the uncertain band.
export const TRANSCRIPT_MISMATCH_MAX_SIMILARITY = 0.6;
// Both transcripts are bounded before the quadratic comparison runs.
export const TRANSCRIPT_MAX_WORDS = 8_192;

export type TranscriptComparison =
  | { outcome: "match"; similarity: number }
  | { outcome: "mismatch"; similarity: number }
  | { outcome: "uncertain"; similarity: number };

/** A speech transcript carries no reliable casing or punctuation; only the words matter. */
export function transcriptWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, TRANSCRIPT_MAX_WORDS);
}

/**
 * Word-level overlap as `2 * LCS / (a + b)`: 1 when the two transcripts read the
 * same, and falling with every word one has that the other does not. Order
 * matters, so a reshuffled script does not pass as the same video.
 */
export function transcriptSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  // Only the previous row is needed, which keeps a long video's comparison small.
  let previous = new Uint32Array(b.length + 1);
  let current = new Uint32Array(b.length + 1);
  for (const word of a) {
    for (let j = 0; j < b.length; j++) {
      current[j + 1] = word === b[j] ? previous[j] + 1 : Math.max(previous[j + 1], current[j]);
    }
    [previous, current] = [current, previous];
    current.fill(0);
  }
  return (2 * previous[b.length]) / (a.length + b.length);
}

/**
 * Confident agreement verifies, confident disagreement tells the creator, and
 * everything between goes to a person rather than accusing them wrongly.
 */
export function compareTranscripts(approved: string, published: string): TranscriptComparison {
  const similarity = transcriptSimilarity(transcriptWords(approved), transcriptWords(published));
  if (similarity >= TRANSCRIPT_MATCH_MIN_SIMILARITY) return { outcome: "match", similarity };
  if (similarity <= TRANSCRIPT_MISMATCH_MAX_SIMILARITY) return { outcome: "mismatch", similarity };
  return { outcome: "uncertain", similarity };
}

/** X preserves an upload's duration within a frame or two; seconds apart is a different video. */
export function durationsMatch(approvedSeconds: number, publishedMs: number): boolean {
  return Math.abs(publishedMs - approvedSeconds * 1000) <= VIDEO_DURATION_TOLERANCE_MS;
}
