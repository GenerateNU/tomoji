import { expect, test } from "vitest";
import {
  compareTranscripts,
  durationsMatch,
  transcriptSimilarity,
  transcriptWords,
  TRANSCRIPT_MAX_WORDS,
} from "../../../lib/ai/transcriptMatch";

const approved =
  "Hey everyone, today I'm showing you Driftwood. You run driftwood init, pick a template, " +
  "and your first deploy is live in under a minute. This video is sponsored by Driftwood.";

test("the same words read as a match whatever the casing and punctuation", () => {
  const published = approved.toUpperCase().replace(/[.,']/g, "");
  expect(compareTranscripts(approved, published)).toMatchObject({ outcome: "match" });
});

test("a provider's small rewording still verifies", () => {
  const published = approved.replace("under a minute", "under one minute").replace("Hey", "Hi");
  const result = compareTranscripts(approved, published);
  expect(result.outcome).toBe("match");
  expect(result.similarity).toBeLessThan(1);
});

test("an unrelated video is a confident mismatch", () => {
  const published =
    "Welcome back to the channel. Today we are reviewing three mechanical keyboards " +
    "and talking about switches, keycaps, and sound tests.";
  expect(compareTranscripts(approved, published)).toMatchObject({ outcome: "mismatch" });
});

test("a degraded transcript goes to a person rather than accusing the creator", () => {
  // The provider heard the first 70% and lost the rest: the right video, read badly.
  const words = approved.split(" ");
  const published = words.slice(0, Math.round(words.length * 0.7)).join(" ");
  const result = compareTranscripts(approved, published);
  expect(result.outcome).toBe("uncertain");
  expect(result.similarity).toBeGreaterThan(0.6);
  expect(result.similarity).toBeLessThan(0.85);
});

test("half the video replaced is a mismatch, not a judgement call", () => {
  const words = approved.split(" ");
  const published = [
    ...words.slice(0, Math.round(words.length / 2)),
    "now let me review three mechanical keyboards and talk about switches and keycaps instead",
  ].join(" ");
  expect(compareTranscripts(approved, published)).toMatchObject({ outcome: "mismatch" });
});

test("two silent videos are not treated as a verified match by accident", () => {
  // Both empty scores 1, so the caller must never rely on this alone for a silent video.
  expect(transcriptSimilarity([], [])).toBe(1);
  expect(transcriptSimilarity(["a"], [])).toBe(0);
});

test("reordering the same script does not pass as the same video", () => {
  const shuffled = approved.split(". ").reverse().join(". ");
  expect(compareTranscripts(approved, shuffled).similarity).toBeLessThan(1);
});

test("a very long transcript is bounded before comparison", () => {
  const words = transcriptWords("word ".repeat(TRANSCRIPT_MAX_WORDS + 500));
  expect(words).toHaveLength(TRANSCRIPT_MAX_WORDS);
});

test("duration tolerance absorbs rounding but not a different video", () => {
  expect(durationsMatch(21, 21_500)).toBe(true);
  expect(durationsMatch(21, 22_900)).toBe(true);
  expect(durationsMatch(21, 24_000)).toBe(false);
  expect(durationsMatch(60, 30_000)).toBe(false);
});
