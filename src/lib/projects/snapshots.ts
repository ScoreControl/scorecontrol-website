import "server-only";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { FileVersion } from "@/lib/suggestions/rules";
import type { Snapshot } from "@/lib/suggestions/llm";

/** A stored commit's files as the suggestion writers read them. */

type Db = PrismaClient | Prisma.TransactionClient;
type Download = (storagePath: string) => Promise<Uint8Array>;

/**
 * The commit's snapshot with only the primary file's bytes, downloaded when its hash differs from
 * `skipBytesIfSha` (an unchanged score needs no bytes). Unreadable bytes just mean a plainer message.
 */
export async function parentSnapshot(db: Db, commitId: string, skipBytesIfSha: string | null, download: Download): Promise<Snapshot> {
  const rows = await db.commitFile.findMany({
    where: { commitId }, select: { path: true, role: true, blob: { select: { sha256: true, storagePath: true } } },
  });
  const files: FileVersion[] = rows.map((f) => ({ path: f.path, sha256: f.blob.sha256 }));
  const primaryRow = rows.find((f) => f.role === "PRIMARY") ?? rows[0];
  const primary: FileVersion = { path: primaryRow.path, sha256: primaryRow.blob.sha256 };
  if (primary.sha256 !== skipBytesIfSha) primary.bytes = await download(primaryRow.blob.storagePath).catch(() => undefined);
  return { primary, files };
}
