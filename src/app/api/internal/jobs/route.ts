export { handleRunJobs as GET, handleRunJobs as POST } from "@/lib/jobs/route";

/** Seconds. The runner stops claiming new jobs after 30 seconds and one job may then run up to 25 seconds more. */
export const maxDuration = 60;
