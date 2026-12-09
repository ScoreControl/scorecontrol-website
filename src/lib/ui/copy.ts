import type { ProjectRole } from "./api";

/**
 * Composer-friendly display copy for version-control concepts.
 * Keeps underlying API/DB values ("main", "editor", "structural_diff", etc.) untouched
 * while presenting clear musical language across the UI.
 */

export function displayBranch(name: string | null | undefined): string {
  if (!name) return "Removed draft";
  return name === "main" ? "Main Score" : name;
}

export function formatRole(role: ProjectRole): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "admin":
      return "Manager";
    case "editor":
      return "Collaborator";
    case "viewer":
      return "Viewer";
  }
}

export function roleDescription(role: ProjectRole): string {
  switch (role) {
    case "owner":
      return "Full control over the project, collaborators, and settings";
    case "admin":
      return "Can manage collaborators, settings, and archived drafts";
    case "editor":
      return "Can save versions, create drafts, and combine changes";
    case "viewer":
      return "Read-only — can view, listen, and download scores";
  }
}

export function formatPullStatus(status: "open" | "merged" | "closed" | "all"): string {
  switch (status) {
    case "open":
      return "Open";
    case "merged":
      return "Combined";
    case "closed":
      return "Closed";
    case "all":
      return "All";
  }
}

export function formatBasis(basis: string): string {
  switch (basis) {
    case "structural_diff":
      return "Measure-by-measure comparison";
    case "simple_diff":
      return "Quick measure comparison";
    case "unchanged":
      return "No notation changes";
    case "initial_commit":
      return "First version";
    case "unavailable":
      return "Comparison unavailable";
    default:
      return basis;
  }
}

export function formatSuggestionSource(model: string, basis: string): string {
  const isAi = model.startsWith("anthropic/");
  if (basis === "initial_commit") {
    return isAi ? "Suggested with AI from your score" : "Drafted from your score title and parts";
  }
  return isAi
    ? "Suggested with AI from your musical changes"
    : "Drafted automatically from your musical changes";
}

export function formatLayer(layer: string): string {
  switch (layer.toLowerCase()) {
    case "notation":
      return "Music notation";
    case "audio":
      return "Playback & mixer";
    case "metadata":
      return "Score info";
    case "part":
      return "Parts & instruments";
    case "style":
      return "Page layout & engraving";
    case "automation":
      return "Playback automation";
    case "spanner":
      return "Markings & expression";
    case "file":
      return "Attached file";
    default:
      return layer;
  }
}

export function formatFileRole(role: string): string {
  switch (role.toLowerCase()) {
    case "primary":
      return "Sheet music preview";
    case "native":
      return "MuseScore project";
    case "attachment":
      return "Attachment";
    default:
      return role;
  }
}

export function formatFileFormat(format: string): string {
  switch (format.toUpperCase()) {
    case "MUSICXML":
      return "MusicXML";
    case "MXL":
      return "Compressed MusicXML";
    case "MSCZ":
      return "MuseScore 4";
    case "MSCX":
      return "MuseScore (uncompressed)";
    default:
      return "File";
  }
}

export function formatBarRange(from: number, to: number): string {
  return from === to ? `Bar ${from}` : `Bars ${from}–${to}`;
}

export function friendlyApiError(
  code: string,
  serverMessage: string | undefined,
  status: number,
  details?: Record<string, unknown>,
): string {
  switch (code) {
    case "UNAUTHENTICATED":
    case "TOKEN_EXPIRED":
      return "Your session ended. Please sign in again.";
    case "FORBIDDEN":
      return "Your permission level on this project doesn't allow that action.";
    case "RATE_LIMITED":
      return "You're making requests too quickly. Wait a moment and try again.";
    case "STALE_PARENT": {
      const branch =
        typeof details?.branch === "string"
          ? displayBranch(details.branch)
          : "this draft";
      return `A newer version was saved to ${branch} while you were working. Save your changes as a new draft so nothing is lost.`;
    }
    case "NO_CHANGES":
      return "No changes detected compared to the previous version.";
    case "BRANCH_EXISTS":
      return "A draft with that name already exists. Choose a different name.";
    case "BRANCH_ARCHIVED":
      return "That draft is archived. Restore it or switch to an active draft first.";
    case "PR_EXISTS": {
      const num = typeof details?.number === "number" ? ` #${details.number}` : "";
      return `A merge proposal${num} is already open between these two drafts.`;
    }
    case "MEMBER_EXISTS":
      return "That collaborator is already a member of this project.";
    case "FILE_TOO_LARGE":
      return "That file is larger than the 25 MB limit.";
    case "TOO_MANY_FILES":
      return "This project has reached its file limit (100 files across active drafts).";
    case "SERVICE_UNAVAILABLE":
      return "The service is temporarily unavailable. Please try again in a moment.";
    default:
      if (serverMessage && serverMessage.trim()) return serverMessage;
      if (status >= 500) return "Something went wrong on our side. Please try again in a moment.";
      return "We couldn't complete that action. Please try again.";
  }
}
