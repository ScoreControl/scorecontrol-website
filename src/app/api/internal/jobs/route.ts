export { handleRunJobs as GET, handleRunJobs as POST } from "@/lib/jobs/route";

/** Seconds. The runner stops claiming new jobs after 30 seconds and one job may then run about 25 seconds more (its LLM deadline plus Storage and database work). */
export const maxDuration = 60;
