<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# ScoreControl website

User-facing app for ScoreControl, version control ("git") for sheet music. Musicians create projects, commit score versions, branch, merge, and open pull requests. This team owns the backend and the LLM features. The diff/merge algorithm is built separately and plugs in behind the backend.

Keep this file current: update the change log and the branch TODOs with every change to the repo. Write only below the `END:nextjs-agent-rules` marker; `next dev` rewrites everything between the markers.

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 16.4 (App Router), React 19.3, TypeScript | `middleware.ts` is now `proxy.ts`. Read `node_modules/next/dist/docs/` before writing Next code. |
| Styling | Tailwind CSS 4 | |
| Auth | Supabase Auth via `@supabase/ssr` | HttpOnly cookie sessions handled by the server. See `docs/AUTH_API.md`. |
| Database | Supabase Postgres, Prisma 7.10 (`prisma-client` generator, `@prisma/adapter-pg`) | Do not install `prisma@latest` (it's a v8 pre-release). |
| File storage | Supabase Storage, private `blobs` bucket (25 MB) | Score file bytes, keyed `{projectId}/{sha256}`. |
| Rate limiting | Upstash Redis (`@upstash/ratelimit`) | Required in production, in-memory locally. |
| Validation | Zod 4 | |
| Tests | Vitest 4 (unit, migrations on PGlite), Playwright 1.64 (smoke, integration) | |
| Runtime | Node `^20.19 \|\| ^22.12 \|\| >=24` | |
| Score engine | Python 3.12 Vercel functions in `api/engine/`, with vendored MIT `musicdiff` (`api/_engine/_vendor/musicdiff/`) plus proprietary MuseScore diff & 3-way merge layers (`api/_engine/musescore/`, `api/_engine/merge/`) | Tests with pytest (`tests/engine_py/`). No MuseScore program or private git repo dependency needed. |

## Where things live

| Path | What |
|---|---|
| `prisma/schema.prisma` | App tables (source of truth). Explained in `docs/DATABASE_SCHEMA.md`. |
| `prisma/migrations/` | App table migrations: `init_schema` (tables, 25 MB check, active-branch index, RLS) and `users_sync_triggers` (users rows from the username registry). Apply after `supabase/migrations/`. |
| `supabase/migrations/` | Hand-written SQL for the `auth` schema, triggers, and RLS. |
| `src/lib/auth/` | Auth core: config, cookies, guards, rate limiting, routes, usernames. |
| `src/lib/api/` | Project API core: `withApiRoute` (bearer or cookie auth, error envelope), `requireProjectRole`, `apiError` helpers, and `contract.ts`. |
| `src/lib/api/contract.ts` | Plugin/web API contract: zod schemas, types, error codes. Shared with the mock server; no server-only imports. Written version: `docs/api-contract.md`. |
| `src/lib/db.ts` | Shared Prisma client (`getDb()`). Bypasses RLS: scope every query by the verified user and role. |
| `src/lib/supabase/` | Supabase server and proxy clients. |
| `src/lib/llm/` | Claude Haiku 5.5: client (`ANTHROPIC_API_KEY`), daily spend caps and the one-hour pause (`budget.ts`), and `generate`, which never throws and returns a failure reason for the rule-based fallback. |
| `src/lib/suggestions/` | Commit text: `rules.ts` (free), `llm.ts` (prompt and cleanup for Claude), `musicxml.ts` (regex outline). |
| `src/lib/jobs/` | Postgres job queue (`runner.ts`), handlers (`commit-summary.ts`, `score-metadata.ts`, `conflict-notes.ts`), `runJobsAfterResponse` (`after()`), and the cron sweep `/api/internal/jobs`. |
| `src/lib/scores/metadata.ts` | MusicXML header facts for `score_metadata`. Not the diff engine's `parsed_ast`. |
| `src/app/api/auth/*`, `src/app/auth/confirm` | Auth route handlers (thin re-exports of `src/lib/auth/routes.ts`). |
| `api/engine/`, `api/_engine/` | Python score engine (Vercel functions): `POST /api/engine/diff` and `/api/engine/merge`, website-only (`ENGINE_SECRET`), Storage links in. Shared code in `_engine/` (underscore: not a function). |
| `src/lib/engine/` | The website's engine client (`client.ts`, never throws), response schemas, and `scores.ts` (stored snapshots to engine diffs). |
| `src/lib/pulls/` | Pull requests (contract 9b): CRUD (`service.ts`), merge base and 3-way file plan (`trees.ts`), merging (`merge.ts`), changes view (`changes.ts`), Claude conflict notes prompt (`notes.ts`), routes. |
| `src/proxy.ts` | Refreshes sessions on page requests. It does not authorize anything. |
| `src/generated/prisma/` | Generated Prisma client (gitignored). |
| `docs/` | `api-contract.md`, `AUTH_API.md`, `ENVIRONMENT.md`, `DATABASE_SCHEMA.md`; meeting handouts (PDFs) in `docs/handouts/` |
| `tests/` | `api/`, `auth/`, `db/`, `engine/`, `jobs/`, `llm/`, `pulls/`, `scores/`, `suggestions/` (Vitest), `engine_py/` (pytest), `smoke/` and `integration/` (Playwright) |

## Commands

`npm run dev` · `npm run build` · `npm run lint` · `npm run typecheck` · `npm test` · `npm run test:smoke` · `npm run test:integration` · `npx prisma validate` · `npx prisma generate` · `npx prisma studio`

Print the SQL for the current schema without a database: `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`

## Rules and gotchas

- Take ownership from the verified `user.id` (`withAuthenticatedRoute` / `requireUser`), never from request fields or usernames.
- Enable RLS on every new `public` table. Supabase exposes them through its API by default.
- Prisma can't manage anything in the `auth` schema (its shadow database has none). That goes in `supabase/migrations/`, or in a Prisma migration guarded by `to_regnamespace('auth')` like `users_sync_triggers`.
- No foreign keys from `public` tables into `auth`: Prisma fails to introspect them (P4002). Use triggers instead.
- Migration order: `supabase/migrations/` first, then `npx prisma migrate deploy`.
- Give generated ids and `updated_at` a database default (`dbgenerated("gen_random_uuid()")`, `@default(now())`) so plain SQL inserts work. Prisma's `uuid()` and `@updatedAt` only run inside the Prisma client.
- Never run `supabase config push`. `prisma migrate reset` deletes the auth RPCs in `public`, so re-apply the Supabase migration afterwards.
- Never commit `.env.local`. The free-tier Supabase project pauses after about a week idle.
- WSL: Playwright needs `sudo npx playwright install-deps` once, or Chromium fails with `libnspr4.so` missing.

## Watch-outs (codebase scan, 2026-11-05)

Known risks and traps. Update or remove an item when it's resolved.

- **Hosted database is behind the code.** `users_sync_triggers`, `plugin_api`, and the `blobs` bucket migration exist only in git. Apply them (`npx supabase db push`, then `npx prisma migrate deploy`) before any route touches real tables.
- **Stacked branches.** `feat/api-contract` ← `feat/data-layer` ← `feat/api-core` ← `feat/plugin-auth`. Merge them in that order with merge commits. If one is squash-merged, rebase the rest onto `main` (`git rebase --onto main <old-parent> <branch>`) or they'll show duplicate commits.
- **Ryan's `ui/ui+auth`** merges cleanly with the stack (checked 11/05). Its only backend change is a blank line in `src/lib/auth/config.ts`.
- **Prisma bypasses RLS.** Every project query must start from `requireProjectRole(caller.id, ...)`. A route that queries by `projectId` without it leaks private projects.
- **Archived projects are invisible to `requireProjectRole`**, owners included. An unarchive route will need its own lookup.
- **Two login modes share `POST /api/auth/login`.** The origin check is skipped only when the body says `client: "plugin"`, and that mode must never set cookies. Don't add cookie writes to `pluginLogin`.
- **Bearer tokens are verified by calling Supabase** (`getUser(token)`, ~50-100 ms per request). Moving to asymmetric JWT keys plus `getClaims` makes it local, but then a logged-out token stays valid until it expires (about an hour).
- **Idempotency keys are scoped by user, not project.** The commit route must include the project id in `request_hash` so one key can't replay across projects.
- **`projects.slug` is required and unique per owner.** The create route must generate it and retry on a collision (`sonata-in-d-2`).
- **Commit hashes:** the server computes them from canonical JSON (`docs/api-contract.md` §2). Never accept a hash from the client, and keep `created_at` in the hash identical to the stored value (millisecond precision).
- **Request body limits:** `readJson` caps JSON at 8 KB (auth only). Multipart commits need their own streaming limit, and serverless hosts may cap bodies well below 25 MB (contract §11, "Large uploads").
- **The `jobs` migration (`20261123000000_background_jobs`) isn't on the hosted database yet.** Commits fail until `npx prisma migrate deploy` runs, because the commit transaction now inserts job rows.
- **LLM spend:** the API key is Oliver's personal key ($15 hard cap in the Console). Keep the daily caps (`LLM_DAILY_*_CAP_USD`) at or below the defaults until the new billing system is decided. Never call the API from tests: `vitest.config.mts` blanks `ANTHROPIC_API_KEY`, and tests pass a fake `generate`.
- **Job handlers must be idempotent.** A job can run twice (a crashed run is retried after its 2-minute claim lapses). Write with `WHERE ... IS NULL` or an upsert.
- **The Python engine hasn't run on Vercel yet.** Checked locally on Python 3.12 (install about 200 MB, under Vercel's 250 MB limit; merges take under a second). The first preview deployment must confirm the bundle size, that `api/engine/*.py` serves next to the Next.js routes, and the `ENGINE_SECRET` call path. `npm run dev` doesn't serve Python; use `vercel dev` or leave `ENGINE_SECRET` unset.
- **Merge commits from the engine have a `.mscz` primary and no MusicXML** (no MuseScore program on the server to export one). Diffs and suggestions touching that commit fall back to the rules until the plugin's next normal commit.
- **Merging scores both branches changed needs a `.mscz` (`role: "native"`) in every version.** The plugin doesn't send one yet; without it, pull requests can only report overlapping bars (`NEEDS_MANUAL_MERGE` otherwise).
- **Vercel's 4.5 MB request and response limit** applies to commits and blob downloads. The engine functions aren't affected (they read Storage links).
- **Engine code is vendored** (`api/_engine/_vendor/musicdiff/`, `api/_engine/musescore/`, `api/_engine/merge/`, and `ENGINE_VERSION` in `api/_engine/core.py`). `requirements.txt` installs only public PyPI dependencies (`music21`, `converter21`, `numpy`). The change parser reads musicdiff's text output format; `tests/engine_py` fails if an update changes it.
- **Flaky test:** `tests/auth/supabase-sdk.test.ts:196` can fail across a second boundary. Re-run before assuming a real failure.

## Git workflow

- Branch names: `feat/…`, `fix/…`, `chore/…`, `docs/…`. Slashes group branches like folders in GitHub and git tools. You can't have both `feat` and `feat/x` as branches.
- Merge through a PR, then delete the branch. The PR and its commits stay on GitHub, and a deleted branch can be restored from the PR page. Turn on GitHub's "Automatically delete head branches" setting.
- Git has no branch archive. To keep unmerged work you're shelving, tag it (`git tag archive/<name> <branch>`, then `git push origin archive/<name>`) and delete the branch.
- Commit messages: Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`).

## Change log

Newest first.

- **2026-12-14, `main`:** Completed all remaining Phase 1 engineering items: 3-way `.mscx` merge hardening + shared fixture suite, semantic musical diff grouping, and bar-pinned threaded review with `@mentions` + `comment_created`.
    - **3-way merge hardening & shared fixtures:** Hardened `api/_engine/merge/mscx_merger.py` with score-wide cross-staff column alignment (hybrid `SequenceMatcher` + DP + added-staff timeline realignment), intra-measure attribute/directive (`<Clef>`, `<KeySig>`, `<TimeSig>`) and voice-level (`<voice>`) 3-way merging, pickup (anacrusis) `len`/`<irregular>` preservation without duplicate opening signatures, cross-staff `<TimeSig>` synchronization, and cross-barline `<Spanner type="Tie"|"Slur">` validation & repair (`repair_staff_spanners`). Added shared MuseScore 4 `.mscx` + MusicXML 4.0 fixture generator (`tests/engine_py/fixtures.py`), 12 new merge & diff fixture tests (`tests/engine_py/test_merge_and_fixtures.py`), and synced real engine diff snapshots (`tests/ui/fixtures/semantic-engine-diffs.json`).
    - **Semantic musical diff grouping:** Added `src/lib/ui/semanticDiff.ts` (`clusterSemanticDiffs`, `groupSemanticDiffs`, `parsePitchMidi`, `formatSemitoneShift`) clustering `ScoreChange[]` into uniform transpositions, simultaneous chord re-voicings, contiguous lyric passes, dynamic & articulation passes, and added/removed parts while preserving all bar-level detail. Wired `SemanticDiffSummary.tsx` into `ScoreView.tsx`, `PullRequestDetail.tsx`, and `PublicReviewClient.tsx`, updated `formatDiffAsText` (`src/lib/ui/diffRanges.ts`) with a `Musical Summary` header, and added Vitest capability tests (`tests/ui/semantic-diff.test.ts`).
    - **Bar-pinned threaded review + `@mentions` + `comment_created`:** Added `CommentThreadStatus`, `CommentThread`, and `Comment` models to `prisma/schema.prisma` and RLS migration `prisma/migrations/20261214000000_comment_threads/migration.sql`. Added `src/lib/threads/schemas.ts`, `src/lib/threads/service.ts` (role-checked via `requireProjectRole`, validating `@mentions` against project owner/members), API routes `/api/projects/[id]/threads` and `/api/projects/[id]/threads/[threadId]` emitting server-side `comment_created` via `captureServerEvent`, and PGlite end-to-end tests (`tests/api/threads.test.ts`). Added per-staff clickable hit boxes and SVG open-thread pin badges to `ScoreSheetViewer.tsx`, built accessible `ThreadReviewDrawer.tsx` with Open/Resolved filters and `@mention` autocomplete, wired it into `ScoreView.tsx` and `PullRequestDetail.tsx`, and wired bar/comment clicks on `/review/[token]` (`PublicReviewClient.tsx`) to the signup modal.
    - **Contextual feature help tooltips:** Added accessible portal-positioned `?` tooltip component (`src/components/ui/HelpTip.tsx`, hover/focus/click with viewport clamping) next to undocumented workspace features across `ScoreSheetViewer.tsx` (Loop, Mixer, Bars/page), `ScoreView.tsx` (Comments, Compare with another, Side-by-side), `SemanticDiffSummary.tsx` (Musical Summary), `ThreadReviewDrawer.tsx` (Review Threads & `@mentions`), `PullRequestDetail.tsx` (Comments, Solo Staff), `HistoryView.tsx` (Share Review Link), and `VersionTreeView.tsx` (Compare score).
- **2026-12-14, `main`:** Faster MS Basic SoundFont loading, buffered startup (no Web Audio flash), FluidSynth-calibrated loudness, relative MuseScore mix scaling, and Mixer sound-engine toggle.
    - Added `coalesceSampleRanges` and `prefetchNotesRaw` / `areNotesDecoded` in `src/lib/ui/sf3Parser.ts` so contiguous/nearby SF3 Ogg Vorbis samples load in coalesced HTTP Range batches and prefetch eagerly on score load before Play is clicked.
    - Updated `src/lib/ui/scoreAudio.ts` with `"loading"` playback buffering in MS Basic mode (preventing Web Audio synth from playing while SF3 samples decode), `computeSf3PeakGain` using FluidSynth's `0.4` centibel attenuation factor, a transparent `-3 dB` master safety limiter + immediate per-part `GainNode` initialization so relative part loudness isn't compressed, and live `SoundEngine` (`"ms-basic" | "web-audio"`) switching.
    - Updated `parseAudioSettingsJson` (`src/lib/ui/audioMix.ts`) to anchor baseline unmuted MuseScore parts near `1.0` (100%) while preserving boosted louder parts up to `2.0` (200%) without letting muted tracks squash active ones, widened Mixer sliders to `0–200%`, wired `audioSettingsUrl`/`mscxUrl` into `PullRequestDetail.tsx`, and added a compact **Sound: MS Basic / Web Audio** toggle inside the Mixer drawer in `ScoreSheetViewer.tsx` plus unit tests in `tests/ui/sf3-parser.test.ts` and `tests/ui/audio-mix.test.ts`.
- **2026-12-13, `main`:** Implemented Diff playback & arrangement-matched audio using MuseScore's MIT-licensed `MS Basic.sf3` SoundFont.
    - Added zero-dependency RIFF `sfbk` SF3 parser & lazy HTTP-Range sample loader (`src/lib/ui/sf3Parser.ts`) loading `pdta` (~275 KB) and only the Ogg Vorbis sample slices needed per score from `public/soundfonts/MS Basic.sf3`.
    - Added `src/lib/ui/audioMix.ts` (`parseAudioSettingsJson`, `parseMusicXmlPartAudio`, contextual GM part-name mapping, solo/mute gain resolution, changed-bars loop helper) and upgraded `src/lib/ui/scoreAudio.ts` with per-part `GainNode`/`StereoPannerNode` buses, real `MS Basic.sf3` playback with timbre-matched fallback, and seamless bar-range looping.
    - Upgraded `ScoreSheetViewer.tsx` with `audioSettingsUrl`, `defaultSoloStaves`, `defaultLoopRange`, live **Loop** (with changed-bars preset & custom bar range) and collapsible **Mixer** (Solo/Mute/Volume + unobtrusive `MS Basic SoundFont (MIT License)` link), added **Side-by-side** diff mode in `ScoreView.tsx`, **Solo Staff** + bar loop in `PullRequestDetail.tsx` conflict resolution, and a subtle `SoundFont License` link in `SiteFooter.tsx`.
    - Added capability tests (`tests/ui/sf3-parser.test.ts`, `tests/ui/audio-mix.test.ts`).
- **2026-12-13, `main`:** Implemented Weeks 1–4 collaboration-sharing features: no-login review links and interactive homepage diff-and-merge demo.
    - Added `ReviewLink` Prisma model + RLS migration (`prisma/migrations/20261213000000_review_links`), `src/lib/review/service.ts`, authenticated manage routes (`/api/projects/[id]/review-links`, `/api/projects/[id]/review-links/[linkId]` with `review_link_created`), and strictly-scoped public routes (`/api/review/[token]` with `review_link_opened`, `/api/review/[token]/blobs/[sha256]`).
    - Added `ShareReviewLinkModal` wired into `ProjectWorkspace.tsx`, public `/review/[token]` page (`src/app/review/[token]/page.tsx`, `PublicReviewClient.tsx`) with score playback, inline diff viewing, and signup prompt only on Comment/Save actions, and extended `ScoreSheetViewer.tsx` to accept `blobUrl` and inline `musicXml`.
    - Added interactive no-login SATB a cappella diff-and-merge demo (`src/lib/demo/acappellaDemo.ts`, `src/components/home/InteractiveMergeDemo.tsx`) on `/` with real OSMD engraving, playback, auto-merged Bars 2 & 4, and playable Bar 3 conflict resolution.
    - Added capability tests (`tests/api/review-links.test.ts`, `tests/ui/acappella-demo.test.ts`).
- **2026-12-13, `main`:** Set up semantic-versioned (`major.minor.patch`) GitHub Releases for the MuseScore plugin and updated the website's direct download proxy.
    - Added `.github/workflows/release.yml` in `musescore-plugin` to validate `vMAJOR.MINOR.PATCH` tags against `ScoreControlPlugin.qml`'s `version` field, generate `SHA256SUMS.txt`, and publish a GitHub Release with `ScoreControlPlugin.qml` attached; bumped `ScoreControlPlugin.qml` to `0.1.0` and updated `musescore-plugin/README.md`.
    - Updated `src/app/api/plugin/download/route.ts` to fetch `ScoreControlPlugin.qml` from `releases/latest/download/ScoreControlPlugin.qml` with automatic fallback to `main` (plus `X-Plugin-Version` header and source/version telemetry), and added `tests/api/plugin-download.test.ts`.
- **2026-12-10, `main`:** Standardized `.mscx` + `audiosettings.json` across plugin & web uploads and surfaced audio/metadata diffs in the commit diff viewer.
    - Updated `musescore-plugin/ScoreControlPlugin.qml` to read and upload sibling `audiosettings.json` (`role: "attachment"`, `format: "OTHER"`) alongside `.mscx` on commits/suggestions, and restore `audiosettings.json` next to `.mscx` when pulling commits.
    - Extended `src/lib/engine/scores.ts`, `src/lib/engine/client.ts`, and `api/engine/diff.py` to pass optional `before_audio_settings_url` / `after_audio_settings_url` into per-side native temp subdirectories so `musicdiff` computes playback/mixer diffs for `.mscx + audiosettings.json` commits (including cross-format vs `.mscz`).
    - Extracted shared `ScoreLayerDiffSection` (`src/components/workspace/ScoreLayerDiffSection.tsx`) and wired it into both `ScoreView.tsx` (commit & arbitrary comparisons) and `PullRequestDetail.tsx`.
    - Standardized `UploadCommitModal.tsx` and `ProjectsDashboard.tsx` to accept `.mscx` + optional `audiosettings.json` instead of `.mscz`, and updated `/docs`, `/`, `/about`, `opengraph-image.tsx`, and `musescore-plugin/README.md`.
- **2026-12-09, `main`:** Enriched score engine diffs with structured `musicdiff` `op_list` metadata (Approach B, evaluated against `feat/diff-colored-musicxml`).
    - Updated `api/_engine/core.py` (`_enrich_changes_from_ops`) to attach optional `whole_measure` (`insbar`/`delbar`), exact chord `note_index_before`/`note_index_after`, `voice`, and `expression_before`/`expression_after` text straight from `musicdiff`'s `notation_ops` without re-exporting MusicXML.
    - Extended `engineChangeSchema` (`src/lib/engine/schema.ts`), `scoreChangeSchema` (`src/lib/api/contract.ts`), `commitDiff`, and `pullChanges` with these optional fields, and upgraded `src/lib/ui/scoreDiffColoring.ts` to use them for exact whole-measure, chord-note, and dynamic/expression SVG coloring in OSMD.
- **2026-12-09, `main`:** Implemented Tier 1 & Tier 2 SEO improvements across metadata, structured data, and public pages.
    - Added `src/lib/site.ts` (`SITE_URL` from `NEXT_PUBLIC_SITE_URL`/`APP_ORIGIN`, defaulting to `https://scorecontrol.vercel.app`), updated root `metadata` in `src/app/layout.tsx` (`metadataBase`, title template, canonical, keywords, Open Graph, Twitter card), and added `src/app/robots.ts`, `src/app/sitemap.ts`, and dynamic `src/app/opengraph-image.tsx`.
    - Added tailored `metadata` + canonicals to `/about` and `/docs`, and `noindex`/`nofollow` metadata to private/auth routes (`/projects`, `/projects/[id]`, `/account`, `/login`, `/signup`, `/reset-password`, `/setup-password`).
    - Added `SoftwareApplication` + `FAQPage` JSON-LD, an `sr-only` descriptive `<h1>` subtitle, a below-the-fold *"How It Works with MuseScore 4"* overview + FAQ section to `src/app/page.tsx`, and a shared `SiteFooter` (`src/app/components/SiteFooter.tsx`) across `/`, `/about`, and `/docs`.
- **2026-12-09, `main`:** Arbitrary commit comparison ("Compare with another"), Version Map two-node compare flow, and Version Map card metadata overflow fix.
    - Extended `commitDiff` (`src/lib/projects/commit-diff.ts`) and `GET /api/projects/[id]/commits/[hash]/diff` (`route.ts`) to accept an optional `?base=<hash>` query param for diffing against any commit in the project.
    - Added a `"Compare with another"` tab next to `"Compare with previous"` in `ScoreView.tsx` with a history version selector across active drafts, and wired `initialCompareHash` from `ProjectWorkspace.tsx`.
    - Updated `VersionTreeView.tsx` with a `"Compare score"` button in the selected-node inspector (highlighting the 1st and 2nd selected nodes with `"1ST"`/`"2ND"` badges, a comparison arc, and a confirmation bar that opens the 1st score diffed against the 2nd) and redesigned detail cards (`170×78`, hairline divider, truncated author on its own line, date below) plus truncated inspector usernames so metadata never overflows.
- **2026-12-09, `main`:** Granular per-engraving OSMD diff coloring and MuseScore "Untitled score" title fix.
    - Added `src/lib/ui/musicxmlTitle.ts` (`extractMusicXmlTitle`, `resolveSheetTitle`) and wired `ScoreSheetViewer.tsx` (using `MXLHelper.MXLtoXMLstring` for `.mxl`) so MuseScore 4 scores whose `<work-title>` is `"Untitled score"` resolve their real `<credit-type>title</credit-type>` before OSMD renders.
    - Added `src/lib/ui/scoreDiffColoring.ts` (`applyGranularDiffColoring`) and wired `diffChanges`, `diffSide`, and `peerMeasureCount` from `ScoreView.tsx` and `PullRequestDetail.tsx` into `ScoreSheetViewer.tsx`: edited notes/chords/ties/slurs/beams/modifiers/expressions/stave-modifiers are recolored directly green/red on OSMD's SVG, whole added/deleted measures turn the entire measure engraving green/red instead of highlighting behind it, and unmatched expression changes show a subtle top accent bar.
    - Added unit tests in `tests/ui/musicxmlTitle.test.ts` and `tests/ui/scoreDiffColoring.test.ts`.
- **2026-12-08, `main`:** Added interactive musical staff canvas background (`src/app/components/InteractiveStaffBackground.tsx`, adapted from `test.html`) across public, auth, and dashboard pages, and refined navbar/brand styling.
    - Landing page (`src/app/page.tsx`, `src/app/layout.tsx`): removed headphones artwork and bare bottom link bar, right-aligned `"compose together, bar by bar."` on a single full-width line until the viewport narrows, added full-strength `hero` staff background (`mode="fill"`) below `Navbar` (`relative z-30`), and added a grounded bottom MuseScore 4 plugin callout card (`Download MuseScore 4 Plugin`, `Create Account`, `Setup Guide`) with updated page metadata.
    - Navbar (`src/app/components/Navbar.tsx`, `src/app/components/NavbarUserMenu.tsx`): moved `About`, `Guide`, and `Download Plugin` links into the navbar for both signed-out and signed-in navigation; positioned `SCORECONTROL` (`Barlow_Condensed` via `src/app/fonts.ts`) to the right of the treble clef mark so the clef/staff remain visible, and unified links/buttons in `Geist Sans`.
    - Dashboard (`src/app/projects/page.tsx` and signed-in `src/app/page.tsx`): added `spotlight` variant of `InteractiveStaffBackground` (`mode="sticky"` at `z-0`) that stays invisible at rest and softly reveals/fades the interactive staves within a radial cursor spotlight only over exposed background areas.
    - About (`src/app/about/page.tsx`) and Docs (`src/app/docs/page.tsx`): added reduced-opacity `subtle` staff background (`mode="sticky"` inside `overflow-clip` below `Navbar`) with translucent section bands and readable cards so it never enters the navbar or interferes with reading/interaction.
    - Sign In (`src/app/login/page.tsx`) and Sign Up (`src/app/signup/page.tsx`): replaced the static `signin_background.png` staff mask behind the auth card with the full-page interactive staff background below the navbar, and matched both page headings to the landing page's `Barlow_Condensed` display font.
    - Musical micro-interactions: added a drawing SVG slur hover arc and active-route staccato dot (`usePathname`) to `NavbarUserMenu.tsx`, an animated measure `EngravingLoader` (`src/components/ui/EngravingLoader.tsx`) for score-comparison and merge-proposal loading states (`ScoreView.tsx`, `PullRequestDetail.tsx`), and an engraved double-barline *Fine* closing divider (`src/components/ui/EngravedDivider.tsx`) on `/about` and `/docs` (all respecting `prefers-reduced-motion`).
    - Direct plugin download (`src/app/api/plugin/download/route.ts`): added same-origin `GET /api/plugin/download` proxy serving `ScoreControlPlugin.qml` as `application/octet-stream` with `Content-Disposition: attachment; filename="ScoreControlPlugin.qml"` and `X-Content-Type-Options: nosniff`, and pointed all Download Plugin buttons (`NavbarUserMenu`, `about`, `docs`, `ProjectsDashboard`) to it so browsers download `.qml` directly instead of opening raw text on GitHub.
    - Logo & favicon assets (`public/images/scorecontrol.svg`, `public/images/scorecontrol-white.svg`, `src/app/icon.svg`): replaced all Barlow `SCORECONTROL` wordmarks across `Navbar.tsx` (standalone white SVG, removed `navbar_trebleclef.png` staff image), `page.tsx`, `about/page.tsx`, and `docs/page.tsx` with the custom SVG logo; set `src/app/icon.svg` from `public/images/scorecontrol_slogo.svg` (removing old `favicon.ico`) and synced `scorecontrol-white.svg` into `musescore-plugin`.
    - Palette (`src/app/globals.css`): shifted `--color-primary` from cyan (`#5A97BF`) to slate-cornflower (`#6B89C0`) and `--color-navbar-text` to `#D4E2F7` to align with `--color-secondary` (`#3E537E`) and `--color-navbar-background` (`#5C75A9`).
- **2026-12-08, `main`:** Implemented composer-first language layer across the website and MuseScore plugin (logged audit & proposal in `REPORT.md`).
    - Added `src/lib/ui/copy.ts` (display labels for drafts/`Main Score`, roles, comparison basis, MuseScore layers, file formats, and client-side `friendlyApiError` translation wired into `src/lib/ui/api.ts`) and updated `src/lib/ui/diffRanges.ts` to use `Bars X–Y` and draft names instead of `m.X`, `@@ ... @@`, and `Ours`/`Theirs`.
    - Updated all workspace/account UI components (`ProjectWorkspace`, `HistoryView`, `ScoreView`, `ScoreSheetViewer`, `VersionTreeView`, `PullRequestsView`, `PullRequestDetail`, `UploadCommitModal`, `MembersView`, `SettingsView`, `ProjectsDashboard`, `AccountClient`) and public pages (`layout`, `page`, `about`, `docs`, `signup`, `NavbarUserMenu`) with musician-friendly copy and collapsible `Technical details` panels; kept all API routes and database contracts unchanged.
    - Updated `musescore-plugin/ScoreControlPlugin.qml` (`Plugins.ScoreControl`, `displayBranch`, `displayPullStatus`, `displayLayer`, friendly screens and error copy) and `musescore-plugin/README.md`.
    - Fixed `getUserAnthropicKey` (`src/lib/llm/user-key.ts`) calling `getDb()` outside its `try/catch`, restoring the mocked-DB suggestion test (`tests/api/projects.test.ts`).
- **2026-12-08, `main`:** Fixed diffs between MuseScore plugin commits (`.musicxml` + optional `.mscx`) and web uploads (`.mxl` compressed MusicXML + `.mscz`).
    - `scoreRefs` (`src/lib/engine/scores.ts`), `suggest.ts`, and `pulls/merge.ts` now accept both `MUSICXML` and `MXL` primaries (previously `MXL` returned `null` -> `basis: "unavailable"`).
    - `api/_engine/transport.py` (`download_musicxml`), `api/engine/diff.py`, and `api/_engine/core.py` (`_check_musicxml`) detect `.mxl` ZIP bytes, validate the archive's root MusicXML entry, and pass `.mxl` to `musicdiff`.
    - Optional native audio/metadata diffing in `diff_files` now degrades gracefully to `null` on native parse errors instead of discarding the MusicXML notation diff; `commitDiff` and `pullChanges` log engine diff failures and fall back to parent/base MusicXML for part names when head is `.mxl`.
- **2026-12-01, `feat/person1-api` (Guy):** Merged `main` (PRs #12 and #13) into this branch so its PR merges cleanly; only AGENTS.md conflicted (kept both change logs and TODO lists).
- **2026-12-01, `feat/engine-functions` (Oliver):** Pre-PR review (five review agents) and fixes.
    - **Second engine merge:** `nativeOf` also accepts the `.mscz` PRIMARY of an engine merge commit, so a merge whose common ancestor is one no longer falls back to `NEEDS_MANUAL_MERGE`.
    - **Staff names:** the engine numbers staves the way music21 does (a piano is staves 1 and 2), not MusicXML parts. New `staffNames` in `musicxml.ts`; suggestions, summaries, and the changes view use it ("Piano (staff 2)"). Contract 9b updated.
    - **Project deletion:** `deleteProjectBlobs` recurses into folders (`{projectId}/tmp/`) and stops when a round removes nothing; an engine merge discards its temp upload when it isn't used.
    - **Unreadable scores:** the engine checks inputs first and answers `422 UNREADABLE_SCORE`; a merge then answers `NEEDS_MANUAL_MERGE` instead of an endless 503. Crashes print a trace to the function logs. Merge error messages are fixed text; the engine's raw message is only in `details.engine`.
    - **Merge plan:** a path that is the score on one side and an ordinary file on the other is a file conflict (it could land in the tree twice). Engine `merged.size` is capped at 25 MB.
    - **Notes jobs:** a PENDING notes job covers new heads too (it explains the set stored when it runs), so a retry with new heads doesn't queue a second one.
    - The changes view uses the `suggest` rate limit, not `merge`. `ENGINE_URL` uses `VERCEL_URL` only on previews (not under `vercel dev`). Doc corrections.
    - 395 Vitest and 11 pytest tests pass; lint, typecheck, and the CI-style build pass.
- **2026-11-30, `feat/engine-functions` (Oliver):** Review fixes (five review agents).
    - **Conflict notes survive retries:** a merge retried with the same heads keeps Claude's notes; a notes job is queued only when some are missing, and every conflict is sent for a note (batches of 20).
    - **Conflicts are never lost:** file conflicts are reported even when the score can't be merged (plus a `score` entry); a failed engine merge without conflicts is a 500; conflict keys are unique (`#2`).
    - **Races:** edits and closes apply only if the status is unchanged; migration `20261130000100_open_pull_request_pair` adds a partial unique index (one open pull request per branch pair).
    - **Engine errors say why:** Storage 3xx/4xx is `STORAGE_REJECTED` (permanent), redirects are refused, a 409 upload is a failure; the client names timeouts and network errors; `last_error` and `details.engine` carry the message. Python outputs match the zod schemas key for key.
    - 387 Vitest and 10 pytest tests pass; lint, typecheck, and the CI-style build pass.
- **2026-11-30, `feat/engine-functions` (Oliver):** The score engine and everything on top of it, on a branch from `feat/llm-commit-message-suggestions` (rebase onto `main` once PR #12 merges).
    - **Engine:** Vercel Python functions `POST /api/engine/diff` and `/api/engine/merge` around the diff team's musicdiff `new-library` (pinned `26ee46e`): notation changes with measure, staff, and beat; audio and metadata changes for `.mscz` pairs; measure-level 3-way merge of `.mscz` files with structured conflicts. Website-only (`ENGINE_SECRET`), Storage links only on the project's Supabase host. 8 pytest tests and a CI job.
    - **Client:** `src/lib/engine/` (zod-checked, never throws; production calls `APP_ORIGIN`, previews their own `VERCEL_URL`). Storage gained signed download and upload links and a content-addressed move.
    - **Suggestions and summaries:** the engine decides which bars changed (`basis: "structural_diff"`, a value the contract already reserved) and replaces raw measure XML in Claude's prompt; the regex comparison is the fallback. `parsed_ast` stays empty (the engine reads files directly).
    - **Pull requests (contract 9b):** open, list, view, edit, close, reopen; changes view; merge by fast-forward or a two-parent merge commit (files by path, scores by the engine when every version has a `.mscz`, else overlapping bars only); heads re-checked under row locks. Conflicts go to `ai_conflict_notes`; new `CONFLICT_NOTES` job (migration `20261130000000_conflict_notes_job`) has Claude explain each in plain language within the merger's cap. New errors `PR_EXISTS`, `MERGE_CONFLICTS`, `NEEDS_MANUAL_MERGE`; rate limits `pull` and `merge`.
    - **Project file cap:** 100 distinct paths across the heads of active branches (`TOO_MANY_FILES` with `details`).
    - Not verified on Vercel itself (no access from this machine). 379 Vitest and 8 pytest tests pass; lint, typecheck, and the CI-style build pass.
- **2026-11-29, `feat/llm-commit-message-suggestions` (Oliver):** Pre-PR review (five review agents) and fixes.
    - **Prompt:** the rule-based draft now sits inside `<score_data>` (it quotes part names). Text cuts no longer split an emoji (`cut` in `rules.ts`), which could make the API answer 400.
    - **Pause:** only 401-404, or a 400 about credit or billing, pause the LLM for an hour. Any other 4xx fails just that request (`invalid`).
    - **Outages retry instead of falling back for good:** an unreachable Redis now throws from `reserve`/`paused` and becomes `unavailable` (retried by the summary job, never an uncapped call). Storage errors in `COMMIT_SUMMARY` are retried; the last attempt finishes with what it could read.
    - **Visible fallbacks:** handlers return a note stored in `jobs.last_error` on `DONE` ("Used the rules: LLM paused.", "Unreadable MusicXML"). Non-SDK errors in `generateWith` are rethrown, not counted as `invalid`.
    - **Queue:** `enqueueJob` payloads are typed per kind (`JobPayloads`); a payload that fails zod is FAILED at once. A `Reservation` settles once.
    - Comment and doc corrections (`PARSER_VERSION` doesn't re-queue old blobs; 401-404 wording). 357/357 tests pass; lint, typecheck, and the CI-style build pass.
    - Follow-ups, not blockers: finished `jobs` rows are never cleaned up; bar matching by number in `musicxml.ts` (the diff engine replaces it); a CHECK tying `status` to `locked_until`.
- **2026-11-28, `feat/llm-commit-message-suggestions` (Oliver):** Upgraded `next` and `eslint-config-next` from 16.4.2 to 16.4.6 (pinned) for seven Next.js advisories (cache disclosure and poisoning, Edge cookie exposure, image optimizer SVG bypass); `next build` refused to finish on 16.4.2. Build passes with real env and with CI's placeholder env. Verified the Claude API path live (7 checks on a scratch script, not in the repo). Still open in `npm audit`: Prisma's transitive `effect` (only "fix" is a Prisma downgrade) and dev-only lint packages.
- **2026-11-23, `feat/llm-commit-message-suggestions` (Oliver):** Person 2's items that don't depend on the diff engine.
    - **LLM suggestions:** Claude Haiku 5.5 behind `suggestCommitMessage` (`@anthropic-ai/sdk` pinned at 1.8.0): structured output, thinking off, effort `low`, SDK retries with backoff (2 retries, 4 s per attempt, 7 s total), rule-based fallback on any failure. `model` says which one answered.
    - **Spend control:** daily caps per user ($0.05) and per deployment ($0.50) in Upstash or memory, reserved before each call and settled to the real cost; key or billing errors (401-404, or a 400 about credit) pause all calls for an hour. Production without Redis means no LLM calls.
    - **Background jobs:** new `jobs` table (migration `20261123000000_background_jobs`, RLS on), claimed with `FOR UPDATE SKIP LOCKED`, 5 attempts with 1/2/4/8-minute backoff, started by `after()` and swept by `GET/POST /api/internal/jobs` (`CRON_SECRET`). Cron setup for Supabase or Vercel in `docs/ENVIRONMENT.md`.
    - **`commits.ai_summary`:** a `COMMIT_SUMMARY` job per commit without `aiSummary` (Claude within the author's cap, else the rules).
    - **`score_metadata`:** a `SCORE_METADATA` job per new MusicXML blob (title, creators, key, meter, tempo, measures, parts). `parsed_ast` is left to the diff team.
    - Not done (needs the diff engine): `parsed_ast`, pull request routes, `ai_conflict_notes`. 349/349 tests pass.
- **2026-11-19, `feat/person1-api` (Guy):** `GET /api/projects/lookup?owner=&slug=` for `/{username}/{slug}` pages (404 for anyone who can't see the project). Next.js 16.4.2 → 16.4.6 for five security advisories (remaining `npm audit` items are Prisma CLI dev tooling; the suggested fix downgrades Prisma, so skipped). `DELETE /api/auth/account` (cookie only, `confirm: "DELETE"` plus current password or a recent reset link; the users trigger cascades owned projects, then Storage cleanup is best effort); the password re-check is now shared with password change. 328/328 tests pass.
- **2026-11-13, `feat/backend-basics` (Guy):** Per-user rate limits on commits and suggestions (60 per 5 min each, plus per-IP and global ceilings); `PATCH /api/projects/:id` (rename, slug fixed) and owner-only `DELETE` with best-effort Storage cleanup (`deleteProjectBlobs`); member routes in `src/lib/projects/members.ts` (admins manage editors/viewers, only the owner manages admins, anyone can leave; new error `MEMBER_EXISTS`). Contract section 9a. 324/324 tests pass.
- **2026-11-13, `feat/plugin-api` (Guy):** Added CI (`.github/workflows/ci.yml`: prisma validate, lint, typecheck, tests, build; no secrets, placeholder env for the build) and `tests/api/http.test.ts`, which drives every project route through its real route module (auth wrapper, multipart, catch-all, base64) on PGlite with only Supabase faked. Every commit on the branch passes the suite. 318/318 tests pass.
- **2026-11-13, `feat/plugin-api` (Guy):** Added `POST /api/projects/:id/commit-message-suggestions` (contract section 9) with a free rule-based writer (`src/lib/suggestions/`, model `scorecontrol/rules-v1`): a regex MusicXML outline (title, parts, measures) and a measure-level diff produce messages like "Edit bars 2–3 in Violin; add 1 measure". Compressed `.mxl`/`.mscz` get "Update <path>". No LLM yet (decision: free first; Claude Haiku 5.5 later behind `suggestCommitMessage`, falling back to the rules). Not done: per-user rate limit and daily cost cap (not needed until an LLM is added). 316/316 tests pass.
- **2026-11-13, `feat/plugin-api` (Guy):** Added `POST /api/projects/:id/commits` (contract section 7) in `src/lib/projects/commit.ts`: multipart snapshot, server-computed blob and commit hashes, branch row locked `FOR UPDATE`, `409 STALE_PARENT` with `commitsAhead`, `newBranch` forks, `422 NO_CHANGES`, and `Idempotency-Key` replay (24 h) stored in the same transaction. Blobs upload to Storage before the transaction (content-addressed, so a rollback only leaves unused bytes). Not done: background parsing into `parsed_ast` (no parser yet). Gotcha: `@prisma/adapter-pg` misreads `timestamptz` values with a non-UTC offset; Supabase runs in UTC, and the PGlite tests now pin UTC. Watch-out: Vercel caps request bodies at 4.5 MB, so large commits will need direct-to-Storage uploads before deploying there. 310/310 tests pass.
- **2026-11-13, `feat/plugin-api` (Guy):** One branch for the rest of the plugin API (contract sections 7–9), one commit per piece. So far: `src/lib/storage.ts` (secret-key client for the private `blobs` bucket), `GET /api/projects/:id/commits/:hash` (detail with files), and `GET /api/projects/:id/blobs/:sha256` (raw bytes, or JSON with `?encoding=base64`). 304/304 tests pass.
- **2026-11-13, `feat/history` (Guy):** Built `GET /api/projects/:id/branches/:name/commits` (contract section 8): newest first along first parents, `parents` lists every parent, opaque base64url cursor of the next commit's hash. It shares the `branches/[...name]` catch-all with PATCH: a trailing `commits` segment means history. 2 new tests; 302/302 pass.
- **2026-11-13, `feat/sync` (Guy):** Built `GET /api/projects/:id/sync` (contract section 6). Relation comes from two recursive CTEs over `commit_parents` (all parents, so merges count); `commitsAhead` = commits reachable from the head but not from the local commit; unknown hashes answer `unrelated`. Skipped the mock server (plugin developer not blocked). 3 new tests; 300/300 pass.
- **2026-11-12, `feat/project-routes` (Guy):** Built section 5 of `docs/api-contract.md`: `GET/POST /api/projects`, `GET /api/projects/:id`, `GET/POST /api/projects/:id/branches`, `PATCH /api/projects/:id/branches/:name` (catch-all route, since branch names can contain `/`). Logic in `src/lib/projects/service.ts`; slugs get `-2`, `-3` suffixes; `format` is accepted but not stored (projects have no format column). Added `tests/api/projects.test.ts` (8 tests on PGlite through `@prisma/adapter-pg`, via the pinned dev dependency `@electric-sql/pglite-socket`). Hosted database confirmed up to date (3 Prisma migrations). 297/297 tests pass. Gotcha: on Windows, run Vitest from `C:\...`; a lowercase `c:\` working directory makes every test file fail with "failed to find the current suite".
- **2026-11-12, `main` (Guy):** Merged PR #4 (`feat/plugin-auth`, including `feat/api-contract`, `feat/data-layer`, `feat/api-core`), PR #5 (Ryan's `ui/ui+auth`), and `feat/google-sign-in`. Resolved the AGENTS.md conflicts by keeping both change logs and combining the TODO lists.
- **2026-11-05, `feat/plugin-auth` (Guy):** Step 4. `POST /api/auth/login` with `client: "plugin"` returns `{ accessToken, refreshToken, expiresAt, user }` through an in-memory Supabase client (no cookies; origin check skipped only for plugin bodies, still checked first for web logins). New `POST /api/auth/refresh` (rotating refresh tokens, `refresh` rate limit 60/5 min). `readJson` takes `{ checkOrigin: false }` for token routes. 283/283 tests pass.
- **2026-11-05, `feat/api-core` (Guy):** Step 3. `withApiRoute` accepts `Authorization: Bearer` (verified with Supabase `getUser(token)`, no cookies, no origin check, `TOKEN_EXPIRED` read from `exp` before any network call) or falls back to `withAuthenticatedRoute` for cookies. `requireProjectRole` returns 404 for non-members and missing or malformed ids, 403 for low roles. `getIdentity` takes an optional access token. 276/276 tests pass.
- **2026-11-05, `feat/data-layer` (Guy):** Step 2 of the plugin plan. Migration `20261105000000_plugin_api`: `commits.hash` (lowercase hex, unique per project), `commit_files.role` (`file_role` enum, default `PRIMARY`), `idempotency_keys` (RLS on), and a `branches_name_check` matching the contract. Supabase migration `20261105000000_blobs_bucket` creates the private 25 MB `blobs` bucket. Added `src/lib/db.ts`. 248/248 tests pass. Not applied to the hosted project yet.
- **2026-11-05, `feat/api-contract` (Guy):** Step 1 of the Nov 2–6 plugin plan. Added `docs/api-contract.md` (the plan's sections 3–8 with the 11/05 decisions: commits get a `hash` column beside the UUID, 100 files counted per snapshot, Claude Haiku for suggestions, MusicXML as the single primary file) and `src/lib/api/contract.ts` with `tests/api/contract.test.ts`. Error responses can now carry `details` next to `fields` (`AuthHttpError` gained a `details` argument). 242/242 tests pass.
- **2026-10-30, `feat/google-sign-in` (Guy):** Added `ScoreControl_Backend_Progress_2026-10-30.pdf` at the repo root, a 4-page progress update and next week's plan (Nov 2 to 6): live database, 10/22 schema decisions, Google sign-in and login status, then a 10-item plan with owners covering Google sign-in, login fixes, the Storage bucket and database client, project API routes, project UI, logout and reset pages, CI, the diff engine handoff, LLM commit messages, and a shared test site.
- **2026-10-29, `feat/google-sign-in` (Guy):** Added Google sign-in. `GET /api/auth/oauth/google` starts the PKCE flow through Supabase and redirects to Google; the existing `/auth/confirm` finishes it. New Google users have no username until they claim one, and the `users` trigger then creates their row. Added `tests/auth/oauth.test.ts` (6 tests), a disabled `[auth.external.google]` block in `supabase/config.toml` for local testing, and setup steps in `docs/ENVIRONMENT.md` and `docs/AUTH_API.md`. The login/signup button goes on Ryan's pages (`ui/ui+auth`).
- **2026-10-29, hosted Supabase (Guy):** Confirmed Oliver's username migration was already applied (`supabase db push --dry-run`: up to date). Ran `npx prisma migrate deploy` on the hosted project: both migrations applied, 11 app tables with RLS, and both `users` triggers installed.
- **2026-10-27, `feat/init-schema` (Guy):** Applied the team's 10/22 schema decisions:
    - `profiles` renamed to `users`.
    - `blobs` gained `storage_path`, `parsed_ast` (JSONB), and an `INTEGER` `size_bytes` capped at 25 MB; `format` defaults to `MUSICXML` and keeps `OTHER`.
    - `commits.ai_summary`, `pull_requests.ai_conflict_notes`, and `branches.archived_at` with a partial index.
    - First migrations: `init_schema` (tables, CHECK, index, RLS on every table) and `users_sync_triggers` (`on_username_created` creates users rows; deleting an auth account deletes its row).
    - No FK from `users` to `auth.users`, because Prisma fails on cross-schema FKs (P4002). The triggers were first a Supabase migration, but `supabase start` applies those before Prisma creates `users`, so they moved into a guarded Prisma migration.
    - Added `tests/db/schema.test.ts` (10 tests). Verified on Postgres 17: migrations apply, no Prisma drift, and the migration fails clearly if the username registry is missing. 208/208 tests pass.
- **2026-10-22, `feat/db-schema` (Guy):** Added `ScoreControl_Backend_Status_2026-10-22.pdf` (now in `docs/handouts/`), a 3-page meeting handout. It covers status, the 5 technical schema decisions, key and secret handling, RLS status, local Supabase onboarding, the frontend login checklist, and remaining login and schema work.
- **2026-10-21, `main` (Guy):** Merged PR #2 (`feat/db-schema` → `main`) before the 10/22 meeting, merged without review approval at Guy's call. The schema is in `main` but has no migration, so the database is unchanged. Meeting decisions get applied as follow-up PRs.
- **2026-10-21, `main` (Oliver van der Kouwe):** Merged PR #1 (`user-auth` → `main`) as merge commit `b9e34b0`, with no changes beyond the 5 reviewed auth commits. The flaky test is still unfixed. PR #2 (`feat/db-schema`) retargeted from `user-auth` to `main`; it applies with no conflicts and needs no rebase.
- **2026-10-21, `feat/db-schema` (Guy):** Reviewed `user-auth`: lint, typecheck, and build pass; 197/198 unit tests pass. The one failure is a timing flake in `tests/auth/supabase-sdk.test.ts:196`, which calls `session()` twice and so compares two tokens built across a second boundary. Drafted the app schema in `prisma/schema.prisma`: profiles, projects, project_members, blobs, score_metadata, commits, commit_parents, commit_files, branches, tags, pull_requests. Scenario checks on embedded Postgres caught two bugs, both fixed: ids and `updated_at` had no database default, and NO ACTION FKs made project deletion depend on cascade order. Wrote `docs/DATABASE_SCHEMA.md` and this log. No migration yet.
- **2026-10-20, `user-auth` (Oliver van der Kouwe):** Supabase cookie-session auth API (signup, login, logout, me, username, password reset/change, email confirm). Added a private `scorecontrol_auth.usernames` registry with a signup trigger and service-role RPCs, Upstash rate limiting, Vitest and Playwright suites, and `docs/AUTH_API.md` and `docs/ENVIRONMENT.md`. Not merged to `main` yet.
- **2026-10-15, `main` (Guy):** Scaffolded Next.js 16 with TypeScript, Tailwind, and ESLint. Added Supabase and Prisma 7 (pinned), the Prisma client generated on install, the Supabase CLI linked to the hosted project, the env template, Node engine versions, and README setup instructions.

## Current branch TODOs: `feat/person1-api`

- [x] Project lookup route, Next.js security upgrade, account deletion route.
- [x] Merged `main` (PRs #12 and #13) into this branch; resolved the AGENTS.md conflicts.
- [ ] Merge the PR for `feat/person1-api` → `main`.

## Earlier branch TODOs: `feat/engine-functions`

- [x] Engine functions (diff, merge), client, engine-backed suggestions and summaries.
- [x] Pull requests: routes, merging, conflicts, `CONFLICT_NOTES` job. Project file cap.
- [ ] First Vercel preview: check the Python bundle size and that `/api/engine/*` answers; set `ENGINE_SECRET` (and turn on Protection Bypass for Automation for previews).
- [ ] Apply `20261130000000_conflict_notes_job` and `20261130000100_open_pull_request_pair` to the hosted database (after `20261123000000_background_jobs`).
- [x] Review (2026-11-30): five review agents; critical and important findings fixed.
- [x] Pre-PR review (2026-12-01): five review agents; critical and important findings fixed.
- [ ] Follow-ups: type `FileVersion.role`/`format` as the Prisma enums; a zod schema for the stored conflicts wrapper (`sourceHead`, `targetHead`); queue a summary for merge commits.
- [ ] Contract review with the plugin developer: section 9b, `.mscz` as `role: "native"`, the project file cap, and the 4.5 MB limit on Vercel.
- [ ] Ryan: pull request list, changes, merge, and conflict-notes pages.
- [ ] PR for this branch: opened against `feat/llm-commit-message-suggestions` (stacked on PR #12); retarget to `main` once #12 merges.
- [ ] Follow-ups from the 2026-12-01 review: separate Storage 4xx from outages in `signedDownloadUrl`/`moveBlob`; say why the changes view is `unavailable`; save conflict notes after each batch; check the file cap when merging an archived source branch.

## Earlier branch TODOs: `feat/llm-commit-message-suggestions`

- [x] Claude Haiku 5.5 suggestions with retries, fallback, daily caps, and pause on key errors.
- [x] Background job queue, `ai_summary` job, `score_metadata` job, cron sweep route.
- [ ] Oliver: put `ANTHROPIC_API_KEY` in `.env.local` and the host's environment (never commit it); set `CRON_SECRET`; schedule the sweep (`docs/ENVIRONMENT.md`).
- [ ] Apply `20261123000000_background_jobs` to the hosted database (`npx prisma migrate deploy`) before deploying this branch.
- [x] Pre-PR review (2026-11-29): five review agents; critical and important findings fixed.
- [x] Open a PR for this branch → `main` (PR #12, 2026-11-29).
- [ ] Follow-up: delete or archive `DONE` job rows older than a few days (the sweep could do it).
- [x] Diff engine interface, PR routes, and `ai_conflict_notes` (done on `feat/engine-functions`, building on musicdiff `new-library`).

## Earlier branch TODOs: `feat/backend-basics`

- [x] Plugin API (contract sections 5–9), CI, end-to-end route tests (merged in PR #10).
- [x] Hosted database migrations applied (2026-11-12; `prisma migrate status` up to date).
- [x] Rate limits on commits and suggestions; project rename and delete; member routes (contract 9a).
- [x] Merged `feat/backend-basics` (PR #11).
- [x] Project lookup route, Next.js security upgrade, account deletion route.
- [ ] Open a PR for `feat/person1-api` → `main`.
- [ ] Review `docs/api-contract.md` (including 9a) with the plugin developer and Ryan.
- [ ] Deploy: pick a host. Vercel caps request bodies at 4.5 MB, so either host elsewhere (Render, Fly, Railway) or add direct-to-Storage signed uploads (a contract change for the plugin).
- [ ] Production env: Upstash Redis (required in production), `SUPABASE_SECRET_KEY`, `APP_ORIGIN`, `DATABASE_URL`; add the production `/auth/confirm` URL to Supabase redirect URLs.
- [ ] Custom SMTP before launch (Supabase's built-in email is heavily rate-limited; Resend free tier needs a verified domain).
- [x] LLM suggestions (done on `feat/llm-commit-message-suggestions`).
- [ ] Guy: create the Google OAuth client (redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`) and enable Google in Supabase → Authentication → Sign In / Providers.
- [ ] Guy: add `http://localhost:3000/auth/confirm` to Supabase → Authentication → URL Configuration → Redirect URLs.
- [ ] Ryan: Google button, username form, and the project, history, members, and settings pages.

## Backlog

- [ ] Delete the merged `user-auth` and `setup` branches (ask first).
- [ ] Archive Ryan's superseded `ui/ux-designs` branch (ask Ryan).
- [ ] Ask Oliver to fix the flaky test in `tests/auth/supabase-sdk.test.ts:196`.
- [x] Enforce 100 files per project (done on `feat/engine-functions`: 100 paths across active branch heads).
- [x] Account deletion route (done on `feat/person1-api`).
