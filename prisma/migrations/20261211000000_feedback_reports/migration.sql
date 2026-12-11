-- Site-wide feedback form and one-click diff/merge issue reports.
CREATE TYPE "feedback_kind" AS ENUM ('FEEDBACK', 'DIFF_ISSUE', 'MERGE_ISSUE');

CREATE TABLE "feedback_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID,
    "kind" "feedback_kind" NOT NULL DEFAULT 'FEEDBACK',
    "category" TEXT,
    "message" TEXT NOT NULL,
    "page_url" TEXT,
    "project_id" UUID,
    "commit_hash" TEXT,
    "base_commit_hash" TEXT,
    "pull_number" INTEGER,
    "measure" TEXT,
    "staff" TEXT,
    "context" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedback_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "feedback_reports_kind_created_at_idx" ON "feedback_reports"("kind", "created_at");
CREATE INDEX "feedback_reports_project_id_idx" ON "feedback_reports"("project_id");

ALTER TABLE "feedback_reports"
    ADD CONSTRAINT "feedback_reports_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deny direct Data API access; all reads/writes go through the server's Prisma client.
ALTER TABLE "feedback_reports" ENABLE ROW LEVEL SECURITY;
