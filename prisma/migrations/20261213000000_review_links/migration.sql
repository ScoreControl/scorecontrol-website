-- No-login shareable read-only review links for scores and diffs.
CREATE TABLE "review_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "created_by_id" UUID,
    "token" TEXT NOT NULL,
    "branch_name" TEXT,
    "commit_hash" TEXT,
    "base_commit_hash" TEXT,
    "label" TEXT,
    "revoked_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "review_links_token_key" ON "review_links"("token");
CREATE INDEX "review_links_project_id_created_at_idx" ON "review_links"("project_id", "created_at");

ALTER TABLE "review_links"
    ADD CONSTRAINT "review_links_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "review_links"
    ADD CONSTRAINT "review_links_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deny direct Data API access; all reads/writes go through the server's Prisma client.
ALTER TABLE "review_links" ENABLE ROW LEVEL SECURITY;
