const rawSiteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.APP_ORIGIN ||
  "https://scorecontrol.vercel.app";

export const SITE_URL = rawSiteUrl.replace(/\/+$/, "");
export const SITE_NAME = "ScoreControl";
export const SITE_TITLE =
  "ScoreControl — MuseScore 4 Version Control for Musicians";
export const SITE_DESCRIPTION =
  "A free MuseScore 4 plugin and web workspace for sheet music version control. Save score versions, compare changes bar by bar with audio playback, and combine arrangements cleanly with collaborators.";
