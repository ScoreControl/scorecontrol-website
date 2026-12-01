export { handleMergePull as POST } from "@/lib/pulls/routes";

/**
 * Seconds. A .mscz merge gives the engine up to 45 seconds; without .mscz files the two engine diffs run
 * in parallel, up to 20 seconds. Plus Storage and database work.
 */
export const maxDuration = 60;
