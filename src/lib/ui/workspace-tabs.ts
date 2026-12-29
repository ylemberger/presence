import { NAV_ITEMS } from "@/lib/constants";

export const WORKSPACE_STORAGE_KEY = "presence-workspace-tabs";
export const WORKSPACE_TAB_LIMIT = 8;

export type WorkspaceTab = {
  id: string;
  href: string;
  title: string;
};

export type WorkspaceState = {
  tabs: WorkspaceTab[];
  activeId: string;
};

export function workspaceHref(pathname: string, search: string): string {
  const path = pathname || "/";
  const query = search.startsWith("?") ? search.slice(1) : search;
  return query ? `${path}?${query}` : path;
}

const REPORT_RETURN_KEYS = [
  "gradeId",
  "classId",
  "trackId",
  "specializationId",
  "teacherId",
  "subject",
  "studentId",
  "minAbsence",
  "ruleId",
  "chetz",
  "lessonId",
  "occurrenceId",
] as const;

/** Student card opened from reports, remembering that report's filters. */
export function studentCardFromReportHref(studentId: string, reportHref: string): string {
  const query = reportHref.split("?")[1] ?? "";
  const params = new URLSearchParams({ fromReport: query || "run=1" });
  return `/students/${studentId}?${params.toString()}`;
}

/** Rebuilds a reports URL from the remembered filters. Only known report filters pass. */
export function reportReturnHref(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 2000) return null;
  const source = new URLSearchParams(value);
  const target = new URLSearchParams();
  for (const key of REPORT_RETURN_KEYS) {
    const item = source.get(key);
    if (item && item.length <= 200) target.set(key, item);
  }
  target.set("run", "1");
  return `/reports?${target.toString()}`;
}

function isCardFromReport(href: string): boolean {
  const [path, query = ""] = href.split("?");
  if (!/^\/students\/[^/]+$/.test(path)) return false;
  return new URLSearchParams(query).has("fromReport");
}

export function workspaceSection(href: string): string {
  if (isCardFromReport(href)) return "/reports";
  const path = (href.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  if (path === "/") return "/";
  const first = path.split("/").filter(Boolean)[0];
  return first ? `/${first}` : "/";
}

export function workspaceTitle(href: string): string {
  const path = href.split("?")[0] || "/";
  if (isCardFromReport(href)) return "דוחות · כרטיס תלמידה";
  if (/^\/students\/[^/]+$/.test(path)) return "כרטיס תלמידה";
  if (/^\/teachers\/[^/]+$/.test(path)) return "כרטיס מורה";
  const section = workspaceSection(path);
  const item = NAV_ITEMS.find((nav) => nav.href === section);
  return item?.label ?? "מסך";
}

export function newWorkspaceTab(href: string): WorkspaceTab {
  return {
    id: `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    href,
    title: workspaceTitle(href),
  };
}

export function readWorkspaceState(): WorkspaceState | null {
  try {
    const raw = sessionStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceState;
    if (!parsed || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) return null;
    const tabs = parsed.tabs
      .filter((tab) => tab && typeof tab.id === "string" && typeof tab.href === "string")
      .map((tab) => ({
        id: tab.id,
        href: tab.href,
        title: workspaceTitle(tab.href),
      }));
    if (tabs.length === 0) return null;
    const activeId = tabs.some((tab) => tab.id === parsed.activeId)
      ? parsed.activeId
      : tabs[0].id;
    return { tabs, activeId };
  } catch {
    return null;
  }
}

export function writeWorkspaceState(state: WorkspaceState) {
  try {
    sessionStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Ctrl+click: a real browser window, so two screens stay open side by side. */
export function openWorkspaceWindow(href: string) {
  if (!href.startsWith("/") || href.startsWith("//")) return;
  const url = new URL(href, window.location.origin);
  if (url.origin !== window.location.origin) return;
  window.open(url.href, "_blank", "noopener,noreferrer");
}
