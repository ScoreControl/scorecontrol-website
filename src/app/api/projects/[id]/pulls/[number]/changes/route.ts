export { handlePullChanges as GET } from "@/lib/pulls/routes";

/** Seconds. The score engine gets up to 8 seconds; the rest is database and Storage work. */
export const maxDuration = 30;
