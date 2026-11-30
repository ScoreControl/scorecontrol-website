import * as z from "zod";

/**
 * The engine functions' responses (api/engine/*.py). Parsed on arrival, so a changed engine shows up as
 * an "invalid" result instead of bad data flowing into prompts or merge commits.
 */

export const engineChangeSchema = z.object({
  /** Measure number as the score labels it ("12", "3b"); "0" for score-level changes; null if unparsable. */
  measure: z.string().nullable(),
  /** 1-based staff (part) number; 0 for score-level changes such as metadata. */
  staff: z.number().int().nullable(),
  beat: z.string().nullable(),
  /** The object type, e.g. "Note", "Glissando", "Metadata". */
  kind: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
export type EngineChange = z.infer<typeof engineChangeSchema>;

export const engineDiffSchema = z.object({
  engine: z.string(),
  cost: z.number().int().nonnegative(),
  truncated: z.boolean(),
  changes: z.array(engineChangeSchema),
  audio: z.record(z.string(), z.unknown()).nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
});
export type EngineDiff = z.infer<typeof engineDiffSchema>;

export const engineConflictSchema = z.object({
  /** "notation", "audio", "metadata", "part", "style", "automation", or "spanner". */
  layer: z.string(),
  location: z.string(),
  description: z.string(),
  base_summary: z.string().nullable(),
  ours_summary: z.string().nullable(),
  theirs_summary: z.string().nullable(),
  staff_id: z.string().nullable(),
  measure_number: z.number().int().nullable(),
  resolution: z.string(),
});
export type EngineConflict = z.infer<typeof engineConflictSchema>;

export const engineMergeSchema = z.object({
  engine: z.string(),
  success: z.boolean(),
  stats: z.record(z.string(), z.number()),
  conflicts: z.array(engineConflictSchema),
  merged: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().positive() }).nullable(),
});
export type EngineMerge = z.infer<typeof engineMergeSchema>;
