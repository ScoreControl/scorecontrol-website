import "server-only";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { FileVersion } from "@/lib/suggestions/rules";
import type { Snapshot } from "@/lib/suggestions/llm";

/** A stored commit's files as the suggestion writers read them. */

type Db = PrismaClient | Prisma.TransactionClient;
/** Undefined means "write without the bytes"; a thrown error propagates to the caller. */
export type ReadBytes = (storagePath: string) => Promise<Uint8Array | undefined>;

/**
 * The commit's snapshot with only the primary file's bytes, read when its hash differs from
 * `skipBytesIfSha` (an unchanged score needs no bytes). The caller decides whether a failed read is
 * fatal (a job retries it) or just means a plainer message (the suggestion route).
 */
export async function parentSnapshot(db: Db, commitId: string, skipBytesIfSha: string | null, read: ReadBytes): Promise<Snapshot> {
  const rows = await db.commitFile.findMany({
    where: { commitId }, select: { path: true, role: true, blob: { select: { sha256: true, storagePath: true } } },
  });
  const files: FileVersion[] = rows.map((f) => ({ path: f.path, sha256: f.blob.sha256 }));
  const primaryRow = rows.find((f) => f.role === "PRIMARY") ?? rows[0];
  const primary: FileVersion = { path: primaryRow.path, sha256: primaryRow.blob.sha256 };
  if (primary.sha256 !== skipBytesIfSha) primary.bytes = await read(primaryRow.blob.storagePath);
  return { primary, files };
}
