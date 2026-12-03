export { handlePullChanges as GET } from "@/lib/pulls/routes";

/** Seconds. Large multi-part scores (1+ MB MusicXML) plus Python cold start can take 15–30 s. */
export const maxDuration = 60;
