// ─── Workspace access (single source of truth) ───────────────
// Used by the proxy, every workspace layout and the workspace switcher.

import { roleHome, type User, type UserRole, type Workspace } from "@/lib/types";
import { apiPathAllowed, pagePathAllowed, sectionLanding } from "@/lib/page-access";

export type { Workspace } from "@/lib/types";

export const WORKSPACE_PREFIX: Record<Workspace, string> = {
    ADMIN: "/admin",
    TA: "/ta",
    HR: "/hr",
    FINANCE: "/finance",
    PORTAL: "/portal",
};

export const WORKSPACE_LABEL: Record<Workspace, string> = {
    ADMIN: "Admin Console",
    TA: "Recruitment (TA)",
    HR: "HRMIS",
    FINANCE: "Finance",
    PORTAL: "My Workspace",
};

const ACCESS: Record<UserRole, Workspace[]> = {
    SUPER_ADMIN: ["ADMIN", "TA", "HR", "FINANCE", "PORTAL"],
    HR_ADMIN: ["HR", "PORTAL"],
    FINANCE_ADMIN: ["FINANCE", "PORTAL"],
    TA_MANAGER: ["TA", "PORTAL"],
    TA_RECRUITER: ["TA", "PORTAL"],
    AGENT: ["PORTAL"],
    EMPLOYEE: ["PORTAL"],
};

/** Who may raise new job requisitions (create, duplicate, submit). Recruiters may not. */
const REQUISITION_CREATORS: UserRole[] = ["SUPER_ADMIN", "TA_MANAGER"];
export function canCreateRequisition(role: UserRole | null | undefined): boolean {
    return !!role && REQUISITION_CREATORS.includes(role);
}

/** What a role opens by default, before any per-person change by the Super Admin. */
export function workspacesFor(role: UserRole): Workspace[] {
    return ACCESS[role] ?? ["PORTAL"];
}

export function workspaceOfPath(pathname: string): Workspace | null {
    for (const [ws, prefix] of Object.entries(WORKSPACE_PREFIX) as [Workspace, string][]) {
        if (pathname === prefix || pathname.startsWith(prefix + "/")) return ws;
    }
    return null;
}

// ─── Per-person access (set by the Super Admin) ──────────────
// A person's `workspaceAccess` replaces their role's sections. The Admin Console
// stays with the Super Admin role, My Workspace is always on, and the Super Admin's
// own access can't be narrowed (so nobody is locked out of the console).

type AccessSubject = Pick<User, "role" | "workspaceAccess" | "pageAccess">;

const ORDER: Workspace[] = ["ADMIN", "TA", "HR", "FINANCE", "PORTAL"];

/** Sections the Super Admin can switch on or off for one person. */
export const GRANTABLE_WORKSPACES: Workspace[] = ["TA", "HR", "FINANCE"];

/** The role a person works as inside a section their own role doesn't open. */
export const GRANT_ROLE: Record<"TA" | "HR" | "FINANCE", UserRole> = {
    TA: "TA_RECRUITER",
    HR: "HR_ADMIN",
    FINANCE: "FINANCE_ADMIN",
};

export function hasCustomAccess(u: AccessSubject): boolean {
    return u.role !== "SUPER_ADMIN" && Array.isArray(u.workspaceAccess);
}

/** The sections this person can open. */
/** Whether this person may use the AI chatbot (the Super Admin can turn it off per person). */
export const assistantAllowed = (u: { role: string; assistantAccess?: boolean | null }) => u.role === "SUPER_ADMIN" || u.assistantAccess !== false;

export function workspacesForUser(u: AccessSubject): Workspace[] {
    if (!hasCustomAccess(u)) return workspacesFor(u.role);
    const chosen = new Set(u.workspaceAccess!.filter((w) => GRANTABLE_WORKSPACES.includes(w)));
    return ORDER.filter((w) => w === "PORTAL" || chosen.has(w));
}

export function canAccessWorkspace(u: AccessSubject, ws: Workspace): boolean {
    return workspacesForUser(u).includes(ws);
}

/** The role this person acts as inside a section: their own, or the section's role if it was granted to them. */
export function sectionRole(u: AccessSubject, ws: Workspace): UserRole {
    if (ws === "PORTAL" || ws === "ADMIN" || workspacesFor(u.role).includes(ws)) return u.role;
    return GRANT_ROLE[ws];
}

/** Section → acting role, for each section the person can open (sent to the browser for menus). */
export function sectionRoles(u: AccessSubject): Partial<Record<Workspace, UserRole>> {
    return Object.fromEntries(workspacesForUser(u).map((ws) => [ws, sectionRole(u, ws)]));
}

export const WORKSPACE_HOME: Record<Workspace, string> = {
    ADMIN: "/admin/dashboard",
    TA: "/ta/dashboard",
    HR: "/hr/dashboard",
    FINANCE: "/finance/dashboard",
    PORTAL: "/portal/dashboard",
};

/** Where this person lands in a section: its dashboard, or the first page picked for them there. */
export function sectionHome(u: AccessSubject, ws: Workspace): string {
    return u.role === "SUPER_ADMIN" ? WORKSPACE_HOME[ws] : sectionLanding(u.pageAccess, ws, WORKSPACE_HOME[ws]);
}

/** Section → landing page, for each section the person can open (sent to the browser). */
export function sectionHomes(u: AccessSubject): Partial<Record<Workspace, string>> {
    return Object.fromEntries(workspacesForUser(u).map((ws) => [ws, sectionHome(u, ws)]));
}

/** Where this person lands: their role's home, or the first section still open to them. */
export function userHome(u: AccessSubject): string {
    const home = roleHome(u.role);
    const ws = workspaceOfPath(home);
    if (!ws) return home;
    if (canAccessWorkspace(u, ws)) return sectionHome(u, ws);
    const first = workspacesForUser(u).find((w) => w !== "PORTAL") ?? "PORTAL";
    return sectionHome(u, first);
}

/** Browser-side check for menus: hides links to sections or pages the signed-in person can't open. */
export function navAllowed(u: { role?: UserRole; workspaces?: Workspace[]; pageAccess?: string[] | null } | null | undefined, href: string): boolean {
    if (!u?.role || u.role === "SUPER_ADMIN") return true;
    const path = href.split("?")[0];
    const ws = workspaceOfPath(path);
    if (ws && u.workspaces && !u.workspaces.includes(ws)) return false;
    return pagePathAllowed(u.pageAccess, path);
}

/** Whether this person may open a page: its section must be open to them, and the page picked if the section is limited. */
export function canOpenPath(u: AccessSubject, pathname: string): boolean {
    const ws = workspaceOfPath(pathname);
    if (!ws) return true;
    if (!canAccessWorkspace(u, ws)) return false;
    return u.role === "SUPER_ADMIN" || pagePathAllowed(u.pageAccess, pathname);
}

// ─── API checks ───────────────────────────────────────────────

/** Request header the proxy sets to the request's path (any value sent by the browser is overwritten). */
export const PATH_HEADER = "x-crm-path";

/** APIs that belong to one section. Everything else (/api/admin, /api/tasks, …) is shared and goes by role. */
const API_SECTIONS: [string, Workspace][] = [["/api/ta", "TA"], ["/api/hr", "HR"], ["/api/finance", "FINANCE"]];

export function workspaceOfApiPath(pathname: string): Workspace | null {
    for (const [prefix, ws] of API_SECTIONS) {
        if (pathname === prefix || pathname.startsWith(prefix + "/")) return ws;
    }
    return null;
}

/**
 * The roles an API request may be checked against, most fitting first; empty = no access.
 * - A section's own API: the role the person acts as there. Closed if a section of their
 *   role was switched off, or the API belongs to none of the pages picked for them there.
 * - An API of a section granted on top of the role but outside the picked pages, and APIs of
 *   sections they don't have (other pages use some, e.g. recruiters' leave requests): their own role.
 * - Shared APIs: their own role (or Employee, once every section of that role is switched off),
 *   plus the role of each section granted on top.
 */
export function actingRoles(u: AccessSubject, apiPath: string): UserRole[] {
    if (u.role === "SUPER_ADMIN") return [u.role];
    const apiWs = workspaceOfApiPath(apiPath);
    const own: Workspace[] = workspacesFor(u.role).filter((w) => w !== "PORTAL");
    const keepsRole = own.length === 0 || own.some((w) => canAccessWorkspace(u, w));
    const baseRole: UserRole = keepsRole ? u.role : "EMPLOYEE";
    if (apiWs && canAccessWorkspace(u, apiWs)) {
        if (apiPathAllowed(u.pageAccess, apiWs, apiPath)) return [sectionRole(u, apiWs)];
        return own.includes(apiWs) ? [] : [baseRole];
    }
    // A section of their role that was switched off is closed
    if (apiWs && own.includes(apiWs)) return [];
    if (apiWs) return [baseRole];
    const granted = workspacesForUser(u).filter((w) => w !== "PORTAL" && !own.includes(w)).map((w) => sectionRole(u, w));
    return [...new Set<UserRole>([baseRole, ...granted])];
}

/** Name and description of the KPI section for the viewer's role (sidebar, page title, export). */
export function kpiSection(role: UserRole | null | undefined): { title: string; hint: string; subtitle: string; fileSlug: string } {
    if (role === "TA_RECRUITER") return {
        title: "My KPIs", hint: "Your KPIs: daily, weekly, monthly", fileSlug: "my-kpis",
        subtitle: "Your numbers from sourcing to joining, counted live from your calls, pipeline moves, submissions, interviews and offers",
    };
    if (role === "TA_MANAGER") return {
        title: "Team KPIs", hint: "Your team's KPIs, recruiter by recruiter", fileSlug: "team-kpis",
        subtitle: "Your team from sourcing to joining, counted live from calls, pipeline moves, submissions, interviews and offers",
    };
    return {
        title: "Recruitment KPIs", hint: "Every recruiter's KPIs: daily, weekly, monthly", fileSlug: "recruitment-kpis",
        subtitle: "All recruiters from sourcing to joining, counted live from calls, pipeline moves, submissions, interviews and offers",
    };
}
