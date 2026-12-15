#!/usr/bin/env node
/**
 * Creates the Phase 1 "4-Signal Launch Dashboard", its 4 saved PostHog insights,
 * and checks/configures internal & test user filtering via the PostHog REST API.
 *
 * Usage:
 *   POSTHOG_PERSONAL_API_KEY="phx_..." POSTHOG_PROJECT_ID="12345" \
 *     node scripts/setup-posthog-dashboard.mjs \
 *     --internal-emails="you@example.com,teammate@example.com"
 *
 * Options:
 *   --dry-run                  Print the dashboard, insight payloads, and filter config without calling PostHog.
 *   --internal-emails=a,b      Ensure these emails + localhost hosts are excluded in PostHog's test_account_filters.
 *   --host=https://us.posthog.com  Override PostHog app host (defaults to NEXT_PUBLIC_POSTHOG_HOST app origin or https://us.posthog.com).
 */

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const emailsArg = args.find((a) => a.startsWith("--internal-emails="));
const hostArg = args.find((a) => a.startsWith("--host="));

const internalEmails = emailsArg
  ? emailsArg
      .slice("--internal-emails=".length)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  : [];

function resolveAppHost() {
  if (hostArg) return hostArg.slice("--host=".length).replace(/\/+$/, "");
  const envHost = process.env.POSTHOG_APP_HOST || process.env.NEXT_PUBLIC_POSTHOG_HOST || "";
  if (envHost.includes("eu.")) return "https://eu.posthog.com";
  return "https://us.posthog.com";
}

const APP_HOST = resolveAppHost();
const API_KEY = process.env.POSTHOG_PERSONAL_API_KEY?.trim();
const PROJECT_ID = process.env.POSTHOG_PROJECT_ID?.trim();

const DASHBOARD_NAME = "Phase 1 — 4-Signal Launch Dashboard";
const DASHBOARD_DESCRIPTION =
  "Tracks ScoreControl's 4 Phase 1 workflow signals: Activation, Multi-player pull, Weekly Active Arrangers (WAA), and Silent failures.";

const INSIGHTS = [
  {
    name: "1. Activation — % of signups saving ≥2 versions on the same project",
    description:
      "Share of signed-up users (user_signed_up) who have saved at least 2 versions (version_saved) on the same project_id.",
    query: {
      kind: "DataVisualizationNode",
      source: {
        kind: "HogQLQuery",
        filters: { filterTestAccounts: true },
        query: `
WITH signups AS (
  SELECT DISTINCT person_id
  FROM events
  WHERE event = 'user_signed_up'
    AND timestamp >= now() - INTERVAL 90 DAY
),
activated AS (
  SELECT DISTINCT person_id
  FROM (
    SELECT person_id, properties.project_id AS project_id, count() AS saves
    FROM events
    WHERE event = 'version_saved'
      AND properties.project_id IS NOT NULL
      AND timestamp >= now() - INTERVAL 90 DAY
    GROUP BY person_id, project_id
    HAVING saves >= 2
  )
)
SELECT
  count(DISTINCT s.person_id) AS signups,
  count(DISTINCT a.person_id) AS activated_users,
  round(if(count(DISTINCT s.person_id) = 0, 0, 100.0 * count(DISTINCT a.person_id) / count(DISTINCT s.person_id)), 1) AS activation_pct
FROM signups s
LEFT JOIN activated a ON s.person_id = a.person_id
`.trim(),
      },
    },
  },
  {
    name: "2. Multi-player pull — % of active projects with collaboration",
    description:
      "Share of active projects (project_created or version_saved) that have a collaborator added (project_member_added), a Merge Proposal (merge_proposal_created), or an opened review link (review_link_opened).",
    query: {
      kind: "DataVisualizationNode",
      source: {
        kind: "HogQLQuery",
        filters: { filterTestAccounts: true },
        query: `
WITH active_projects AS (
  SELECT DISTINCT properties.project_id AS project_id
  FROM events
  WHERE event IN ('project_created', 'version_saved')
    AND properties.project_id IS NOT NULL
    AND timestamp >= now() - INTERVAL 90 DAY
),
collab_projects AS (
  SELECT DISTINCT properties.project_id AS project_id
  FROM events
  WHERE event IN ('project_member_added', 'merge_proposal_created', 'review_link_opened', 'comment_created')
    AND properties.project_id IS NOT NULL
    AND timestamp >= now() - INTERVAL 90 DAY
)
SELECT
  count(DISTINCT a.project_id) AS active_projects,
  count(DISTINCT c.project_id) AS collaborative_projects,
  round(if(count(DISTINCT a.project_id) = 0, 0, 100.0 * count(DISTINCT c.project_id) / count(DISTINCT a.project_id)), 1) AS multiplayer_pull_pct
FROM active_projects a
LEFT JOIN collab_projects c ON a.project_id = c.project_id
`.trim(),
      },
    },
  },
  {
    name: "3. Weekly Active Arrangers (WAA)",
    description:
      "Weekly unique users saving versions (version_saved), viewing diffs (diff_viewed), or merging drafts (merge_succeeded).",
    query: {
      kind: "InsightVizNode",
      source: {
        kind: "TrendsQuery",
        interval: "week",
        dateRange: { date_from: "-12w" },
        filterTestAccounts: true,
        series: [
          {
            kind: "EventsNode",
            event: "version_saved",
            name: "Saved version (unique arrangers)",
            math: "dau",
          },
          {
            kind: "EventsNode",
            event: "diff_viewed",
            name: "Viewed diff (unique arrangers)",
            math: "dau",
          },
          {
            kind: "EventsNode",
            event: "merge_succeeded",
            name: "Merged draft (unique arrangers)",
            math: "dau",
          },
        ],
      },
    },
  },
  {
    name: "4. Silent failures — Plugin install, Score upload, & Merge error rates",
    description:
      "Weekly counts of plugin_install_failed, score_upload_failed, and merge_failed alongside their corresponding successes.",
    query: {
      kind: "InsightVizNode",
      source: {
        kind: "TrendsQuery",
        interval: "week",
        dateRange: { date_from: "-8w" },
        filterTestAccounts: true,
        series: [
          {
            kind: "EventsNode",
            event: "plugin_install_failed",
            name: "Plugin install failed",
            math: "total",
          },
          {
            kind: "EventsNode",
            event: "score_upload_failed",
            name: "Score upload failed",
            math: "total",
          },
          {
            kind: "EventsNode",
            event: "merge_failed",
            name: "Merge failed",
            math: "total",
          },
          {
            kind: "EventsNode",
            event: "score_upload_succeeded",
            name: "Score upload succeeded",
            math: "total",
          },
          {
            kind: "EventsNode",
            event: "merge_succeeded",
            name: "Merge succeeded",
            math: "total",
          },
        ],
      },
    },
  },
];

function buildTestAccountFilters(existing = []) {
  const filters = Array.isArray(existing) ? [...existing] : [];
  const hasHostFilter = filters.some(
    (f) => f?.key === "$host" && f?.operator === "not_regex",
  );
  if (!hasHostFilter) {
    filters.push({
      key: "$host",
      value: "^(localhost|127\\.0\\.0\\.1)(:\\d+)?$",
      operator: "not_regex",
      type: "event",
    });
  }
  for (const email of internalEmails) {
    const exists = filters.some(
      (f) =>
        f?.key === "email" &&
        f?.type === "person" &&
        f?.operator === "is_not" &&
        (f?.value === email || (Array.isArray(f?.value) && f.value.includes(email))),
    );
    if (!exists) {
      filters.push({
        key: "email",
        value: [email],
        operator: "is_not",
        type: "person",
      });
    }
  }
  return filters;
}

async function phFetch(path, options = {}) {
  const res = await fetch(`${APP_HOST}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`PostHog API ${res.status} ${path}: ${JSON.stringify(json)}`);
  }
  return json;
}

async function main() {
  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          appHost: APP_HOST,
          dashboard: { name: DASHBOARD_NAME, description: DASHBOARD_DESCRIPTION },
          testAccountFiltersToEnsure: buildTestAccountFilters([]),
          insights: INSIGHTS.map((i) => ({ name: i.name, description: i.description, query: i.query })),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!API_KEY || !PROJECT_ID) {
    console.error(
      "Missing required environment variables: POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID.\n" +
        "Create a Personal API Key in PostHog (Account Settings → Personal API Keys with project/dashboard/insight write scopes) and run:\n\n" +
        '  POSTHOG_PERSONAL_API_KEY="phx_..." POSTHOG_PROJECT_ID="<id>" node scripts/setup-posthog-dashboard.mjs --internal-emails="you@example.com"\n\n' +
        "Tip: run with --dry-run to preview all payloads without making network calls.",
    );
    process.exit(1);
  }

  // 1. Check & optionally update internal/test user filtering on the project.
  const project = await phFetch(`/api/projects/${PROJECT_ID}/`);
  const currentFilters = Array.isArray(project.test_account_filters)
    ? project.test_account_filters
    : [];
  const nextFilters = buildTestAccountFilters(currentFilters);
  if (JSON.stringify(nextFilters) !== JSON.stringify(currentFilters)) {
    await phFetch(`/api/projects/${PROJECT_ID}/`, {
      method: "PATCH",
      body: JSON.stringify({
        test_account_filters: nextFilters,
        test_account_filters_default_checked: true,
      }),
    });
    console.log(`Updated internal/test user filters (${nextFilters.length} rules active, default-checked).`);
  } else {
    console.log(`Internal/test user filters already active (${currentFilters.length} rules).`);
  }

  // 2. Find or create the Phase 1 dashboard.
  const dashboardsRes = await phFetch(`/api/projects/${PROJECT_ID}/dashboards/?limit=100`);
  let dashboard = (dashboardsRes.results || []).find((d) => d.name === DASHBOARD_NAME && !d.deleted);
  if (!dashboard) {
    dashboard = await phFetch(`/api/projects/${PROJECT_ID}/dashboards/`, {
      method: "POST",
      body: JSON.stringify({
        name: DASHBOARD_NAME,
        description: DASHBOARD_DESCRIPTION,
      }),
    });
    console.log(`Created dashboard "${DASHBOARD_NAME}" (id=${dashboard.id}).`);
  } else {
    console.log(`Using existing dashboard "${DASHBOARD_NAME}" (id=${dashboard.id}).`);
  }

  // 3. Find or create each of the 4 saved insights attached to the dashboard.
  const insightsRes = await phFetch(`/api/projects/${PROJECT_ID}/insights/?limit=200`);
  const existingInsights = (insightsRes.results || []).filter((i) => !i.deleted);

  for (const spec of INSIGHTS) {
    const found = existingInsights.find((i) => i.name === spec.name);
    if (found) {
      console.log(`Insight already exists: "${spec.name}" (short_id=${found.short_id})`);
      continue;
    }
    const created = await phFetch(`/api/projects/${PROJECT_ID}/insights/`, {
      method: "POST",
      body: JSON.stringify({
        name: spec.name,
        description: spec.description,
        query: spec.query,
        dashboards: [dashboard.id],
        saved: true,
      }),
    });
    console.log(`Created insight: "${spec.name}" (short_id=${created.short_id})`);
  }

  console.log(`\nDone! View dashboard at: ${APP_HOST}/project/${PROJECT_ID}/dashboard/${dashboard.id}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
