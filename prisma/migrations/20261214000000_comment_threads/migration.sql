-- Bar-pinned threaded review discussions and @mentions on commits and pull requests.
CREATE TYPE "comment_thread_status" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "comment_threads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "commit_hash" TEXT,
    "pull_number" INTEGER,
    "measure" INTEGER NOT NULL,
    "staff" TEXT,
    "status" "comment_thread_status" NOT NULL DEFAULT 'OPEN',
    "created_by_id" UUID,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_threads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "comment_threads_measure_check" CHECK ("measure" >= 0)
);

CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "thread_id" UUID NOT NULL,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "mentions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "comment_threads_project_id_commit_hash_status_idx"
    ON "comment_threads"("project_id", "commit_hash", "status");
CREATE INDEX "comment_threads_project_id_pull_number_status_idx"
    ON "comment_threads"("project_id", "pull_number", "status");
CREATE INDEX "comment_threads_project_id_measure_idx"
    ON "comment_threads"("project_id", "measure");
CREATE INDEX "comments_thread_id_created_at_idx"
    ON "comments"("thread_id", "created_at");

ALTER TABLE "comment_threads"
    ADD CONSTRAINT "comment_threads_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comment_threads"
    ADD CONSTRAINT "comment_threads_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "comment_threads"
    ADD CONSTRAINT "comment_threads_resolved_by_id_fkey"
    FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "comments"
    ADD CONSTRAINT "comments_thread_id_fkey"
    FOREIGN KEY ("thread_id") REFERENCES "comment_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comments"
    ADD CONSTRAINT "comments_author_id_fkey"
    FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deny direct Supabase Data API access; all reads/writes go through the server's Prisma client.
ALTER TABLE "comment_threads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "comments" ENABLE ROW LEVEL SECURITY;
