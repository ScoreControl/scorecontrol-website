-- ─── Hand-written: an index Prisma's schema language can't express ───

-- At most one open pull request per source and target branch. The service checks first for a friendly
-- PR_EXISTS; this closes the race between two requests that both pass that check.
CREATE UNIQUE INDEX "pull_requests_open_pair_key" ON "pull_requests"("project_id", "source_branch_id", "target_branch_id") WHERE "status" = 'OPEN';
