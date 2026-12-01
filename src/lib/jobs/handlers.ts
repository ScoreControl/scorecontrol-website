import "server-only";
import type { JobHandlers } from "./runner";
import { summarizeCommit } from "./commit-summary";
import { extractScoreMetadata } from "./score-metadata";
import { explainConflicts } from "./conflict-notes";

/** Every job kind's handler, with the app's real storage and LLM. Tests build their own map. */
export const handlers: JobHandlers = {
  COMMIT_SUMMARY: (payload, context) => summarizeCommit(payload, context),
  SCORE_METADATA: (payload, context) => extractScoreMetadata(payload, context),
  CONFLICT_NOTES: (payload, context) => explainConflicts(payload, context),
};
