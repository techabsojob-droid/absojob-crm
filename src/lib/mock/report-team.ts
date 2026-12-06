// Who can read whose daily report.

import type { User } from "@/lib/types";
import { users } from "./data";
import { recruitmentTeam } from "./pipeline";
import { istNow } from "./ess";

// Everyone who works inside the company sends a daily report; outside partners (agents) don't.
export const REPORT_ROLES = ["SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER", "HR_ADMIN", "FINANCE_ADMIN", "EMPLOYEE"] as const;

/** Today or up to 31 days back (IST); null when out of range. */
export function checkDay(v: string | null | undefined): string | null {
    const today = istNow().date;
    const day = v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : today;
    if (day > today) return null;
    if ((Date.parse(today) - Date.parse(day)) / 86400000 > 31) return null;
    return day;
}

/** People whose daily reports this person reviews (not counting themself). */
export function reportTeam(me: User): User[] {
    const internal = users.filter((u) => u.orgId === me.orgId && u.status === "ACTIVE" && u.role !== "AGENT" && u.id !== me.id);
    // Owners and HR see everyone's reports
    if (me.role === "SUPER_ADMIN" || me.role === "HR_ADMIN") return internal;
    const ids = new Set(internal.filter((u) => u.reportingTo === me.id).map((u) => u.id));
    if (me.role === "TA_MANAGER") for (const u of recruitmentTeam(me)) ids.add(u.id);
    return internal.filter((u) => ids.has(u.id));
}

export function canReadReport(me: User, userId: string) {
    return userId === me.id || reportTeam(me).some((u) => u.id === userId);
}
