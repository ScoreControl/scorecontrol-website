export { handleMergePull as POST } from "@/lib/pulls/routes";

/** Seconds. An engine merge gets up to 45 seconds (two diffs: up to 20 each), plus database work. */
export const maxDuration = 60;
