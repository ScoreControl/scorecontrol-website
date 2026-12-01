# Auth environment and setup

## Variables

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Public. Supabase project URL (local: `supabase status`). |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Public. Must be an `sb_publishable_...` key; legacy JWT `anon` keys and secret keys are rejected. |
| `APP_ORIGIN` | Yes | Exact app origin, e.g. `http://localhost:3000`. HTTPS except on loopback; no path. Used for CSRF checks, email links, and cookie `Secure`. |
| `UPSTASH_REDIS_REST_URL` | Production | Server-only. Upstash Redis REST URL for rate limiting. Leave empty locally to use in-memory limits. |
| `UPSTASH_REDIS_REST_TOKEN` | Production | Server-only secret, read/write. Set together with the URL. |
| `AUTH_TRUSTED_IP_HEADER` | Production | Header your hosting edge overwrites with exactly one client IP (e.g. `x-real-ip`, only if guaranteed). Missing or invalid fails closed in production. |
| `SUPABASE_SECRET_KEY` | Yes | Server-only `sb_secret_...` key from the same project, used for username lookups. Legacy JWT `service_role` keys are rejected. Never `NEXT_PUBLIC_`. |
| `ANTHROPIC_API_KEY` | No | Server-only secret. Turns on Claude Haiku 5.5 for commit message suggestions and commit summaries. Empty means the free rule-based text. Never `NEXT_PUBLIC_`. |
| `LLM_DAILY_USER_CAP_USD` | No | LLM spend per user per UTC day, in dollars. Default `0.05`. A malformed value means 0 (LLM off). |
| `LLM_DAILY_GLOBAL_CAP_USD` | No | LLM spend for the whole deployment per UTC day. Default `0.50`. A malformed value means 0 (LLM off). |
| `CRON_SECRET` | Production | Server-only secret, 32+ random characters. Authorizes the background job sweep (`/api/internal/jobs`); without it the route answers 404. |
| `ENGINE_SECRET` | Production | Server-only secret, 32+ random characters, shared by the website and the engine functions (`api/engine/*.py`, same Vercel project). Without it the website skips the engine: suggestions and summaries use the regex comparison, the pull request changes view reports the score as `unavailable`, and merging a pull request where both branches changed the score answers `NEEDS_MANUAL_MERGE` (or `MERGE_CONFLICTS` with a `score` entry when other files also conflict). The functions answer 404. |
| `ENGINE_URL` | No | Where the engine functions live. Default: on a Vercel preview, that preview (`VERCEL_URL`); in production, locally, and under `vercel dev`, `APP_ORIGIN`. Set it only to point at another deployment, which then needs the same `ENGINE_SECRET` and `NEXT_PUBLIC_SUPABASE_URL`. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Previews | Set by Vercel when "Protection Bypass for Automation" is on. Lets the website call its own engine functions on a protected preview. |

Public values are inlined at build time, so set them before building each environment. Use `localhost` or `127.0.0.1` consistently; they are different origins.

## Supabase settings (dashboard)

- Enable email/password sign-in. Decide whether email confirmation is required (production should require it; local `config.toml` has it off).
- Set Site URL to `APP_ORIGIN` and add `${APP_ORIGIN}/auth/confirm` to the redirect allowlist for each environment.
- Email template links (Authentication > Emails). Both work on any device; the default templates also work, but only in the browser that started the flow.
  - Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` (confirms without signing in; the user then logs in).
  - Reset password: `{{ .SiteURL }}/reset-password#token_hash={{ .TokenHash }}`. The token stays in the URL fragment, which browsers never send to a server, so it cannot appear in access logs; it is used only when the user submits a new password.
- Configure custom SMTP for real users; the default sender is heavily restricted.
- Google sign-in:
  1. Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID (Web application). Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`. Configure the OAuth consent screen (app name, support email; External, Testing mode is fine during development, with team members added as test users).
  2. Supabase → Authentication → Sign In / Providers → Google: enable, paste the client ID and secret.
  3. The redirect allowlist entry `${APP_ORIGIN}/auth/confirm` (above) covers the Google return too.
  4. Locally: see the `[auth.external.google]` block in `supabase/config.toml` (off by default; credentials go in `supabase/.env`).
- Do not run `supabase config push` to apply these; it overwrites the hosted project's settings.

## Username migration

Every account needs a username. `supabase/migrations/20261019000000_auth_usernames.sql` adds a private `scorecontrol_auth.usernames` table (unique lowercase handle per auth user, deleted with the user), a signup trigger that registers the handle atomically and rejects new email accounts without one, and three RPCs callable only with the secret key: `auth_resolve_username`, `auth_username_for_user`, `auth_claim_username`. It does not touch Prisma or application tables.

Apply it before the app runs against a project: `npx supabase migration up --local` locally, or the team's normal `supabase db push` workflow for hosted projects (check pending migrations first). Without it, signup, login, and `/api/auth/me` return 503.

Users created in the Supabase dashboard or admin API also need a username: pass `{ "scorecontrol_username": "<handle>" }` as user metadata, or the insert is rejected. Accounts that existed before the migration have no username and claim one through `POST /api/auth/username`.

Keep `scorecontrol_auth` out of the Data API's exposed schemas. The RPCs live in `public`, which Prisma also manages: `prisma migrate reset` deletes them, and username login returns 503 until the migration is re-applied.

## Rate limits

Per IP: login and password change 30 per 5 min, signup and username claims 5 per hour, resend and forgot-password 10 per hour each, email-link and reset verification 30 per 5 min. Per account: login and current-password checks 10 per 5 min, resend and forgot-password 3 per hour each. A global ceiling of 1,000 times each per-IP limit is checked last, and rejected requests use no quota. Production returns 503 if Redis or the trusted IP header is missing.

## LLM and background jobs

**LLM calls.** With `ANTHROPIC_API_KEY` set, suggestions and commit summaries come from Claude Haiku 5.5 (about $0.0004 per call). Every call reserves its worst-case cost against both daily caps first and settles to the real cost after, so the caps hold even under concurrent requests. Counters live in Upstash Redis (the same `UPSTASH_REDIS_*` as rate limiting) or in memory locally. In production without Redis, LLM calls are off. When the API rejects the key itself (HTTP 401-404, or a 400 about credit or billing), all calls pause for an hour; any other 4xx fails only that request. If Redis is unreachable, no call is made and background summaries retry later. Every LLM failure falls back to the rule-based text, so users never see an error. The exception is a programming error in the app itself: the suggestion route answers 500, which the plugin treats as advisory, and a background job retries it and records it in `last_error`.

Budget sizing: with the defaults, the worst case is $0.50 a day (about 1,000 calls), so a $15 key lasts at least 30 days. Also set a monthly spend limit on the key's workspace in the Claude Console as a backstop.

**Background jobs.** Commits queue jobs in the `jobs` table (commit summaries, score metadata). They start right after the commit response; anything that fails or gets cut off is retried by a cron calling `GET` or `POST /api/internal/jobs` with `Authorization: Bearer <CRON_SECRET>`. Every 5 minutes is plenty. Two ways to schedule it:

- **Supabase Cron** (works with any host). Dashboard → Integrations → Cron, enable it, then run once in the SQL editor (replace the URL and secret; the secret is stored in Supabase Vault, not in the job):

  ```sql
  select vault.create_secret('<CRON_SECRET>', 'scorecontrol_cron_secret');
  select cron.schedule('scorecontrol-jobs', '*/5 * * * *', $$
    select net.http_post(
      url := 'https://<app-domain>/api/internal/jobs',
      headers := jsonb_build_object('Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'scorecontrol_cron_secret'))
    );
  $$);
  ```

  `pg_net` must be enabled too (Database → Extensions). A paused free-tier project runs nothing.
- **Vercel Cron** (only when hosting on Vercel): add `{ "crons": [{ "path": "/api/internal/jobs", "schedule": "*/5 * * * *" }] }` to `vercel.json` and set `CRON_SECRET` in the project; Vercel sends the header itself. The Hobby plan runs crons at most once a day.

## Score engine (diff and merge)

The diff team's musicdiff library (`new-library`, pinned in `requirements.txt`) runs as two Vercel Python functions in this project: `POST /api/engine/diff` (what changed between two MusicXML versions, plus audio and metadata changes for `.mscz` pairs) and `POST /api/engine/merge` (3-way merge of three `.mscz` versions). Code in `api/engine/` and `api/_engine/`; tests in `tests/engine_py/` (`pip install -r requirements.txt -r requirements-dev.txt`, then `python -m pytest tests/engine_py`).

- Only the website calls them, with `Authorization: Bearer <ENGINE_SECRET>`. They take short-lived Storage links (created by the website) and only accept links on the project's Supabase host (`NEXT_PUBLIC_SUPABASE_URL`, which the functions read at runtime), so they never hold Storage keys.
- No MuseScore program is needed: the diff reads MusicXML, and the merge unzips and edits `.mscz` XML.
- Size: about 200 MB installed, of which 66 MB is music21's sample corpus (unused). Vercel's function limit is 250 MB; check the first preview deployment's build output.
- Locally, `npm run dev` doesn't serve the Python functions. Run `vercel dev`, or leave `ENGINE_SECRET` unset to use the fallbacks.

## Before launch

- Every auth call reaches Supabase from the server's IP. Check whether the hosted project's per-IP auth limits then apply to the whole site, and raise them if so.
- With legacy HS256 JWT signing, the proxy calls Supabase on every page request with a session. Asymmetric signing keys let it verify locally.
- Each deployment URL (www, apex, previews) needs its own `APP_ORIGIN` and redirect allowlist entry, or mutations return 403.

## Testing

- `npm test`: unit, handler, SDK, and migration tests (embedded Postgres). No services needed.
- `npm run test:smoke`: Chromium against the app on port 3100 and a simulated provider on 54329. Run `npx playwright install chromium` once.
- `npm run test:integration`: Chromium against a real local Supabase (port 3000). Put these in ignored `.env.test.local`:

```dotenv
AUTH_TEST_SUPABASE_URL=http://127.0.0.1:54321
AUTH_TEST_SUPABASE_PUBLISHABLE_KEY=<from supabase status>
AUTH_TEST_SUPABASE_SECRET_KEY=<from supabase status>
```

Never point the integration suite at a hosted project. The reset-email test reads local Mailpit (port 54324), and local Supabase sends at most 2 auth emails per hour, so that test fails if the suite runs more than twice in an hour.
