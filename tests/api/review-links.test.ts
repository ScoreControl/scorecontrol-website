import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  createReviewLink,
  getReviewBlob,
  listReviewLinks,
  resolveReviewLink,
  revokeReviewLink,
} from "@/lib/review/service";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const VIEWER_ID = "33333333-3333-4333-8333-333333333333";
const COMMIT_HEAD_HASH = "a".repeat(64);
const COMMIT_BASE_HASH = "b".repeat(64);
const SHA_HEAD = "1".repeat(64);
const SHA_BASE = "2".repeat(64);
const SHA_OTHER = "9".repeat(64);

function makeFakeDb(opts: {
  revokedAt?: Date | null;
  expiresAt?: Date | null;
  archivedAt?: Date | null;
  memberRole?: "VIEWER" | "EDITOR" | "ADMIN";
} = {}) {
  const linkRow = {
    id: "44444444-4444-4444-8444-444444444444",
    projectId: PROJECT_ID,
    token: "valid_review_token_1234567890abcd",
    branchName: "main",
    commitHash: COMMIT_HEAD_HASH,
    baseCommitHash: null,
    label: "Check chorus bar 3",
    revokedAt: opts.revokedAt ?? null,
    expiresAt: opts.expiresAt ?? null,
    createdAt: new Date("2026-12-13T00:00:00.000Z"),
    createdBy: { username: "maya", displayName: "Maya" },
    project: {
      id: PROJECT_ID,
      name: "Midnight Harmony",
      description: "SATB arrangement",
      archivedAt: opts.archivedAt ?? null,
      defaultBranch: { name: "main", headCommitId: "commit-head-id" },
    },
  };

  const db = {
    project: {
      findFirst: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id !== PROJECT_ID) return null;
        return {
          id: PROJECT_ID,
          ownerId: OWNER_ID,
          archivedAt: opts.archivedAt ?? null,
          members: opts.memberRole
            ? [{ userId: VIEWER_ID, role: opts.memberRole }]
            : [],
        };
      }),
    },
    projectMember: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { projectId_userId: { userId: string } } }) => {
        if (where.projectId_userId.userId === VIEWER_ID && opts.memberRole) {
          return { role: opts.memberRole };
        }
        return null;
      }),
    },
    branch: {
      findUnique: vi.fn().mockResolvedValue({
        id: "branch-main-id",
        name: "main",
        headCommitId: "commit-head-id",
      }),
    },
    commit: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
        if (where.id === "commit-head-id") {
          return {
            id: "commit-head-id",
            hash: COMMIT_HEAD_HASH,
            message: "Update soprano chorus",
            aiSummary: "Lifted soprano in bar 2",
            createdAt: new Date("2026-12-13T01:00:00.000Z"),
            author: { username: "maya", displayName: "Maya" },
            parents: [
              {
                parent: {
                  id: "commit-base-id",
                  hash: COMMIT_BASE_HASH,
                  message: "Initial chorus",
                  createdAt: new Date("2026-12-12T01:00:00.000Z"),
                },
              },
            ],
          };
        }
        const pair = where.projectId_hash as { hash: string } | undefined;
        if (pair?.hash === COMMIT_HEAD_HASH) {
          return {
            id: "commit-head-id",
            hash: COMMIT_HEAD_HASH,
            parents: [
              {
                parent: {
                  id: "commit-base-id",
                  hash: COMMIT_BASE_HASH,
                },
              },
            ],
          };
        }
        if (pair?.hash === COMMIT_BASE_HASH) {
          return { id: "commit-base-id", hash: COMMIT_BASE_HASH, parents: [] };
        }
        return null;
      }),
    },
    commitFile: {
      findMany: vi.fn().mockImplementation(async ({ where }: { where: { commitId: string } }) => {
        if (where.commitId === "commit-head-id") {
          return [
            {
              path: "score.musicxml",
              role: "PRIMARY",
              blob: {
                sha256: SHA_HEAD,
                format: "MUSICXML",
                storagePath: `${PROJECT_ID}/${SHA_HEAD}`,
              },
            },
          ];
        }
        if (where.commitId === "commit-base-id") {
          return [
            {
              path: "score.musicxml",
              role: "PRIMARY",
              blob: {
                sha256: SHA_BASE,
                format: "MUSICXML",
                storagePath: `${PROJECT_ID}/${SHA_BASE}`,
              },
            },
          ];
        }
        return [];
      }),
    },
    blob: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { projectId_sha256: { sha256: string } } }) => {
        const sha = where.projectId_sha256.sha256;
        if (sha === SHA_HEAD || sha === SHA_BASE) {
          return {
            contentType: "application/vnd.recordare.musicxml+xml",
            storagePath: `${PROJECT_ID}/${sha}`,
          };
        }
        return null;
      }),
    },
    reviewLink: {
      findMany: vi.fn().mockResolvedValue([linkRow]),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { token: string } }) =>
        where.token === linkRow.token ? linkRow : null,
      ),
      findFirst: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
        where.id === linkRow.id ? { id: linkRow.id } : null,
      ),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
        ...linkRow,
        token: data.token,
        label: data.label ?? null,
        expiresAt: data.expiresAt ?? null,
      })),
      update: vi.fn().mockResolvedValue({ ...linkRow, revokedAt: new Date() }),
    },
  };

  return { db: db as unknown as PrismaClient, linkRow, rawDb: db };
}

describe("review links capability", () => {
  it("allows editors/owners to create a review link with a high-entropy token", async () => {
    const { db } = makeFakeDb();
    const res = await createReviewLink(
      OWNER_ID,
      PROJECT_ID,
      { branchName: "main", label: "For soprano section", expiresInDays: 7 },
      { db },
    );

    expect(res.reviewLink.token).toMatch(/^[A-Za-z0-9_-]{24,}$/);
    expect(res.reviewLink.label).toBe("For soprano section");
    expect(res.reviewLink.expiresAt).toBeTruthy();
  });

  it("forbids viewers from creating review links", async () => {
    const { db } = makeFakeDb({ memberRole: "VIEWER" });
    await expect(
      createReviewLink(VIEWER_ID, PROJECT_ID, { branchName: "main" }, { db }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lists and revokes review links", async () => {
    const { db, linkRow } = makeFakeDb();
    const listed = await listReviewLinks(OWNER_ID, PROJECT_ID, { db });
    expect(listed.reviewLinks).toHaveLength(1);
    expect(listed.reviewLinks[0].token).toBe(linkRow.token);

    const revoked = await revokeReviewLink(OWNER_ID, PROJECT_ID, linkRow.id, { db });
    expect(revoked).toEqual({ revoked: true });
  });

  it("resolves an active review link without login and returns score + diff metadata", async () => {
    const { db, linkRow } = makeFakeDb();
    const fakeEngine = {
      link: vi.fn().mockResolvedValue("https://signed.example/blob"),
      engine: {
        enabled: true,
        merge: vi.fn(),
        diff: vi.fn().mockResolvedValue({
          ok: true as const,
          value: {
            engine_version: "1.0.0",
            changes: [
              {
                measure: "2",
                staff: 1,
                beat: 1,
                kind: "pitch changed",
                before: "C5",
                after: "E5",
              },
            ],
            truncated: false,
          },
        }),
      },
    };
    const fakeDownload = vi
      .fn()
      .mockResolvedValue(
        new TextEncoder().encode(
          `<score-partwise><part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list></score-partwise>`,
        ),
      );

    const result = await resolveReviewLink(linkRow.token, {
      db,
      engine: fakeEngine,
      download: fakeDownload,
    });

    expect(result.project.name).toBe("Midnight Harmony");
    expect(result.commit.shortHash).toBe(COMMIT_HEAD_HASH.slice(0, 7));
    expect(result.commit.primaryFile?.sha256).toBe(SHA_HEAD);
    expect(result.baseCommit?.primaryFile?.sha256).toBe(SHA_BASE);
    expect(result.diff.score.basis).toBe("structural_diff");
    expect(result.diff.score.changes).toHaveLength(1);
    expect(result.diff.score.changes[0].partName).toBe("Soprano");
  });

  it("rejects revoked or expired review links with NOT_FOUND", async () => {
    const revoked = makeFakeDb({ revokedAt: new Date("2026-12-12T00:00:00.000Z") });
    await expect(
      resolveReviewLink(revoked.linkRow.token, { db: revoked.db }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const expired = makeFakeDb({ expiresAt: new Date("2020-01-01T00:00:00.000Z") });
    await expect(
      resolveReviewLink(expired.linkRow.token, { db: expired.db }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("scopes public blob downloads strictly to the review link's head and base commits", async () => {
    const { db, linkRow } = makeFakeDb();
    const fakeDownload = vi.fn().mockResolvedValue(new Uint8Array([60, 63, 120, 109, 108]));

    const headBlob = await getReviewBlob(linkRow.token, SHA_HEAD, {
      db,
      download: fakeDownload,
    });
    expect(headBlob.contentType).toBe("application/vnd.recordare.musicxml+xml");
    expect(headBlob.bytes.byteLength).toBe(5);

    const baseBlob = await getReviewBlob(linkRow.token, SHA_BASE, {
      db,
      download: fakeDownload,
    });
    expect(baseBlob.bytes.byteLength).toBe(5);

    // Arbitrary SHA from another commit in the project must be rejected.
    await expect(
      getReviewBlob(linkRow.token, SHA_OTHER, { db, download: fakeDownload }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
