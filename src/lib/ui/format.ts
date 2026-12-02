import { PROJECT_ROLES, type ProjectRole } from "@/lib/api/contract";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function fmtDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return "Today";
  }
  return `${WEEKDAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

export function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const BRANCH_PALETTE = ["#9a6a0e", "#7a46a8", "#17808a", "#5A97BF", "#b3475c"];

export function branchColor(name: string): string {
  if (name === "main") return "#3E537E";
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return BRANCH_PALETTE[hash % BRANCH_PALETTE.length];
}

export function avatarInfo(label: string | null | undefined): {
  initials: string;
  bg: string;
} {
  const clean = (label ?? "?").trim();
  const parts = clean.split(/[\s._@-]+/).filter(Boolean);
  let initials = "?";
  if (parts.length >= 2) {
    initials = `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  } else if (clean.length >= 2) {
    initials = clean.slice(0, 2).toUpperCase();
  } else if (clean.length === 1) {
    initials = clean.toUpperCase();
  }

  let hue = 215;
  for (let i = 0; i < clean.length; i += 1) {
    hue = (hue * 33 + clean.charCodeAt(i)) % 360;
  }
  return { initials, bg: `hsl(${hue} 44% 38%)` };
}

export function hasRole(userRole: ProjectRole, minRole: ProjectRole): boolean {
  return PROJECT_ROLES.indexOf(userRole) >= PROJECT_ROLES.indexOf(minRole);
}
