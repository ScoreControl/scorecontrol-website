import "server-only";
import * as z from "zod";
import { downloadBlob } from "@/lib/storage";
import { extractMetadata, PARSER_VERSION } from "@/lib/scores/metadata";
import type { JobContext } from "./runner";

/**
 * SCORE_METADATA: fills score_metadata for a new MusicXML blob. Blobs are immutable and deduplicated,
 * so each file is queued once, when a commit first stores it. If the job runs again (a retry), a row
 * from an older PARSER_VERSION is rewritten; raising PARSER_VERSION does not re-queue existing blobs.
 */

export const scoreMetadataPayload = z.object({ blobId: z.uuid() });

export async function extractScoreMetadata(payload: unknown, { db }: JobContext, download = downloadBlob): Promise<string | undefined> {
  const { blobId } = scoreMetadataPayload.parse(payload);
  const blob = await db.blob.findUnique({
    where: { id: blobId }, select: { format: true, storagePath: true, metadata: { select: { parserVersion: true } } },
  });
  if (!blob || blob.format !== "MUSICXML" || (blob.metadata && blob.metadata.parserVersion >= PARSER_VERSION)) return;

  const fields = extractMetadata(await download(blob.storagePath));
  if (!fields) return "Unreadable MusicXML: no score-partwise root.";
  const data = { ...fields, parserVersion: PARSER_VERSION, extractedAt: new Date() };
  await db.scoreMetadata.upsert({ where: { blobId }, create: { blobId, ...data }, update: data });
}
