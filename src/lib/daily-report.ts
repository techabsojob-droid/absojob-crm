// ─── Daily work report: shared by the page (click-to-fill options) and the server ──
// Every internal user (recruitment, HR, finance, admin, employees) sends one a day.
// The CRM fills in what it already knows (attendance, tasks, everything done in the CRM,
// and for recruiters calls, pipeline moves, submissions, interviews and trackers); the
// person adds the rest mostly by clicking chips picked for their role.

import type { UserRole } from "@/lib/types";

export interface ReportItem { text: string; sub?: string; call?: CallDetail }
/** One call in the report: who, when, how long and what came of it. */
export interface CallDetail {
    time: string; phone: string; direction: "Incoming" | "Outgoing"; mins: number | null;
    status: string; interest: string | null; job: string | null; notes: string | null; next: string | null;
    kind: "Candidate" | "New number"; fromPhone: boolean;
}

export interface DailyAuto {
    day: string;
    attendance: { checkIn: string | null; checkOut: string | null; workedMins: number; breakMins: number; status: string } | null;
    counts: {
        calls: number; connected: number; sourced: number; contacted: number; shortlisted: number; submitted: number;
        interviewsScheduled: number; interviewsAttended: number; selected: number; offersReleased: number; joined: number;
        tasksDone: number; trackersSent: number; actions: number;
    };
    lists: Record<AutoListKey, ReportItem[]>;
}

export type AutoListKey = "activity" | "tasks" | "added" | "submitted" | "interviews" | "moves" | "calls" | "trackers" | "followUps";

/** recruitment: shown to recruiters, and to anyone else only on a day they did that work. */
export const AUTO_LISTS: { key: AutoListKey; label: string; recruitment?: boolean }[] = [
    { key: "added", label: "Candidates added", recruitment: true },
    { key: "submitted", label: "Profiles shared with clients", recruitment: true },
    { key: "interviews", label: "Interviews (set up or held)", recruitment: true },
    { key: "moves", label: "Status changes", recruitment: true },
    { key: "calls", label: "Calls", recruitment: true },
    { key: "trackers", label: "Trackers sent", recruitment: true },
    { key: "followUps", label: "Follow-ups for tomorrow", recruitment: true },
    { key: "tasks", label: "Tasks completed" },
    { key: "activity", label: "Work done in the CRM" },
];

export const STAT_TILES: { key: keyof DailyAuto["counts"]; label: string; recruitment?: boolean }[] = [
    { key: "calls", label: "Calls", recruitment: true },
    { key: "connected", label: "Connected", recruitment: true },
    { key: "sourced", label: "Sourced", recruitment: true },
    { key: "shortlisted", label: "Shortlisted", recruitment: true },
    { key: "submitted", label: "CVs shared", recruitment: true },
    { key: "interviewsScheduled", label: "Interviews", recruitment: true },
    { key: "interviewsAttended", label: "Interviews done", recruitment: true },
    { key: "selected", label: "Selected", recruitment: true },
    { key: "offersReleased", label: "Offers", recruitment: true },
    { key: "joined", label: "Joined", recruitment: true },
    { key: "trackersSent", label: "Trackers sent", recruitment: true },
    { key: "tasksDone", label: "Tasks done" },
    { key: "actions", label: "CRM actions" },
];

/** Recruitment parts are shown for recruiters, or when someone else did recruitment work that day. */
export function showsRecruitment(profile: ReportProfile, auto: DailyAuto) {
    return profile.recruitment || STAT_TILES.some((t) => t.recruitment && auto.counts[t.key] > 0);
}

// ─── What each role clicks ───────────────────────────────────

export interface ReportProfile {
    id: "ta" | "hr" | "finance" | "admin" | "employee";
    recruitment: boolean; // recruitment tiles, lists and "openings worked on"
    areasTitle: string;
    areasHint: string;
    areas: string[];
    numbers: { key: string; label: string; hint: string }[];
    blockers: string[];
    plans: string[];
}

const COMMON_BLOCKERS = ["Waiting for inputs", "Approval pending", "System / CRM issue", "Too many urgent tasks"];

export const PROFILES: Record<ReportProfile["id"], ReportProfile> = {
    ta: {
        id: "ta", recruitment: true,
        areasTitle: "Sourcing", areasHint: "Where you looked for candidates, and the work the CRM doesn't see",
        areas: ["Naukri", "LinkedIn", "Indeed", "Shine", "Foundit", "Apna", "WorkIndia", "Internal database", "Referrals", "Job posting", "WhatsApp groups", "Walk-ins"],
        numbers: [
            { key: "screened", label: "Profiles screened", hint: "CVs you went through" },
            { key: "downloaded", label: "CVs downloaded", hint: "From job portals" },
            { key: "whatsapp", label: "WhatsApp messages", hint: "Sent to candidates" },
            { key: "outsideCalls", label: "Calls not logged in CRM", hint: "From your phone" },
        ],
        blockers: ["Low response from candidates", "Candidates not interested", "CTC mismatch", "Long notice period", "Client feedback pending", "Interview slots not given", "JD not clear", "Few relevant profiles", "Candidate dropped / backed out", "Portal access issue", "No active requirement"],
        plans: ["Follow up pending candidates", "Source fresh profiles", "Share CVs with client", "Schedule interviews", "Get client feedback", "Interview reminders", "Offer / joining follow-up", "Collect documents", "Update CRM pipeline"],
    },
    hr: {
        id: "hr", recruitment: false,
        areasTitle: "Work areas", areasHint: "What you worked on today",
        areas: ["Onboarding", "Exit formalities", "Attendance & leave", "Payroll inputs", "Employee queries", "Documentation", "Background verification", "Training", "Performance reviews", "Policies", "Engagement activity", "Compliance", "Interview coordination"],
        numbers: [
            { key: "queries", label: "Employee queries handled", hint: "Calls, chats and walk-ins" },
            { key: "documents", label: "Documents verified", hint: "Joining, exit, BGV papers" },
            { key: "meetings", label: "Meetings / discussions", hint: "With employees or managers" },
            { key: "calls", label: "Calls made", hint: "Joiners, references, vendors" },
        ],
        blockers: ["Documents not submitted", "Manager input pending", "Payroll data delayed", "Employee not responding", ...COMMON_BLOCKERS],
        plans: ["Onboard new joiners", "Follow up pending documents", "Process payroll inputs", "Close exit formalities", "Resolve employee queries", "Update HR records", "Plan engagement activity", "Training follow-up"],
    },
    finance: {
        id: "finance", recruitment: false,
        areasTitle: "Work areas", areasHint: "What you worked on today",
        areas: ["Invoicing", "Payment follow-up", "Vendor payments", "Bank reconciliation", "GST / TDS", "Expense claims", "Payroll", "Accounting entries", "Budget / MIS reports", "Audit support", "Client billing queries"],
        numbers: [
            { key: "invoices", label: "Invoices raised", hint: "Including drafts sent" },
            { key: "followUps", label: "Payment follow-ups", hint: "Calls / emails to clients" },
            { key: "bills", label: "Bills processed", hint: "Vendor bills and claims" },
            { key: "entries", label: "Entries reconciled", hint: "Bank or ledger lines" },
        ],
        blockers: ["Client payment delayed", "Bills / documents missing", "Bank or portal issue", "Data from team pending", ...COMMON_BLOCKERS],
        plans: ["Follow up overdue payments", "Raise pending invoices", "Process vendor payments", "Bank reconciliation", "GST / TDS filing", "Clear expense claims", "Prepare MIS report", "Month-end closing"],
    },
    admin: {
        id: "admin", recruitment: false,
        areasTitle: "Work areas", areasHint: "What you worked on today",
        areas: ["Team review", "Client meetings", "Business development", "Approvals", "Hiring decisions", "Finance review", "Operations", "Strategy / planning", "Vendor / partner meetings", "Process improvement"],
        numbers: [
            { key: "meetings", label: "Meetings", hint: "Internal and client" },
            { key: "calls", label: "Calls", hint: "Clients, partners, team" },
            { key: "approvals", label: "Approvals given", hint: "Outside the CRM too" },
            { key: "leads", label: "New leads / opportunities", hint: "Business you followed" },
        ],
        blockers: ["Client decision pending", "Team capacity", "Cash flow", ...COMMON_BLOCKERS],
        plans: ["Review team reports", "Client follow-ups", "Clear pending approvals", "Business development", "Finance review", "Hiring discussions", "Plan next week"],
    },
    employee: {
        id: "employee", recruitment: false,
        areasTitle: "Work areas", areasHint: "What you worked on today",
        areas: ["Client work", "Internal project", "Meetings", "Documentation", "Support / tickets", "Learning / training", "Reporting", "Coordination", "Field work"],
        numbers: [
            { key: "meetings", label: "Meetings", hint: "Internal and client" },
            { key: "calls", label: "Calls", hint: "Work calls" },
            { key: "emails", label: "Emails / follow-ups", hint: "Sent today" },
            { key: "items", label: "Items completed", hint: "Tickets, deliverables" },
        ],
        blockers: ["Unclear priority", "Waiting for teammate", ...COMMON_BLOCKERS],
        plans: ["Finish pending work", "Follow up with team", "Prepare report", "Attend meetings", "Learning / training", "Plan next tasks"],
    },
};

export function profileFor(role: UserRole | string | undefined): ReportProfile {
    if (role === "TA_MANAGER" || role === "TA_RECRUITER") return PROFILES.ta;
    if (role === "HR_ADMIN") return PROFILES.hr;
    if (role === "FINANCE_ADMIN") return PROFILES.finance;
    if (role === "SUPER_ADMIN") return PROFILES.admin;
    return PROFILES.employee;
}

/** Where each role's portal keeps the Daily Report page. */
export function reportPath(role: UserRole | string | undefined) {
    if (role === "TA_MANAGER" || role === "TA_RECRUITER") return "/ta/daily-report";
    if (role === "HR_ADMIN") return "/hr/daily-report";
    if (role === "FINANCE_ADMIN") return "/finance/daily-report";
    if (role === "SUPER_ADMIN") return "/admin/daily-report";
    return "/portal/daily-report";
}

// ─── The manual part ─────────────────────────────────────────

export interface DailyManual {
    jobs: { id: string; title: string }[]; // openings worked on (recruitment)
    areas: string[]; // sourcing portals for recruiters, work areas for everyone else
    numbers: Record<string, number>;
    blockers: string[];
    blockerNote: string;
    plan: string[];
    planNote: string;
    remarks: string;
}

export const emptyManual = (): DailyManual => ({ jobs: [], areas: [], numbers: {}, blockers: [], blockerNote: "", plan: [], planNote: "", remarks: "" });

/** Cleans whatever the browser sent into a manual section we can store. */
export function cleanManual(v: unknown, profile: ReportProfile, allowedJobs: Map<string, string>): DailyManual {
    const m = (v ?? {}) as Partial<DailyManual>;
    const list = (x: unknown) => (Array.isArray(x) ? [...new Set(x.map(String).map((s) => s.trim().slice(0, 120)).filter(Boolean))] : []).slice(0, 30);
    const text = (x: unknown, n = 1000) => String(x ?? "").trim().slice(0, n);
    const raw = (m.numbers ?? {}) as Record<string, unknown>;
    const numbers: Record<string, number> = {};
    for (const f of profile.numbers) {
        const n = Math.max(0, Math.min(9999, Math.round(Number(raw[f.key]) || 0)));
        if (n) numbers[f.key] = n;
    }
    return {
        jobs: (Array.isArray(m.jobs) ? m.jobs : []).map((j) => String((j as { id?: string })?.id ?? "")).filter((id) => allowedJobs.has(id)).slice(0, 30).map((id) => ({ id, title: allowedJobs.get(id)! })),
        areas: list(m.areas).slice(0, 20),
        numbers,
        blockers: list(m.blockers),
        blockerNote: text(m.blockerNote),
        plan: list(m.plan),
        planNote: text(m.planNote),
        remarks: text(m.remarks, 2000),
    };
}

export interface DailyReportData {
    day: string;
    profile: ReportProfile["id"];
    auto: DailyAuto;
    manual: DailyManual;
    hidden: AutoListKey[]; // auto lists the person chose to leave out
    sentTo: string[];
}

const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "—");
const dur = (mins: number) => `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
export const reportDayLabel = (day: string) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** The parts of a report that have something in them, in display order. Used for text and email. */
export function reportParts(r: DailyReportData) {
    const profile = PROFILES[r.profile] ?? PROFILES.employee;
    const a = r.auto, m = r.manual;
    const rec = showsRecruitment(profile, a);
    return {
        profile,
        attendance: a.attendance?.checkIn ? `${hm(a.attendance.checkIn)} to ${a.attendance.checkOut ? hm(a.attendance.checkOut) : "still working"} · worked ${dur(a.attendance.workedMins)}` : null,
        numbers: [
            ...STAT_TILES.filter((t) => (rec || !t.recruitment) && a.counts[t.key]).map((t) => [t.label, a.counts[t.key]] as const),
            ...profile.numbers.filter((f) => m.numbers[f.key]).map((f) => [f.label, m.numbers[f.key]] as const),
        ],
        jobs: m.jobs.map((j) => j.title),
        areas: m.areas,
        lists: AUTO_LISTS.filter((l) => (rec || !l.recruitment) && a.lists[l.key]?.length && !r.hidden.includes(l.key)).map((l) => ({ label: l.label, items: a.lists[l.key] })),
        blockers: [...m.blockers, ...(m.blockerNote ? [m.blockerNote] : [])],
        plan: [...m.plan, ...(m.planNote ? [m.planNote] : [])],
        remarks: m.remarks,
    };
}

/** The report as plain text (WhatsApp, copy, mail app). */
export function reportText(name: string, r: DailyReportData): string {
    const p = reportParts(r);
    const out: string[] = [`*Daily report: ${name}*`, reportDayLabel(r.day)];
    if (p.attendance) out.push(`Attendance: ${p.attendance}`);
    if (p.numbers.length) out.push(`*Numbers*\n${p.numbers.map(([k, v]) => `${k}: ${v}`).join("\n")}`);
    if (p.jobs.length) out.push(`*Openings worked on*\n${p.jobs.map((j) => `• ${j}`).join("\n")}`);
    if (p.areas.length) out.push(`*${p.profile.recruitment ? "Sourced from" : "Worked on"}*: ${p.areas.join(", ")}`);
    for (const l of p.lists) out.push(`*${l.label}* (${l.items.length})\n${l.items.slice(0, 25).map((i) => `• ${i.text}${i.sub ? ` – ${i.sub}` : ""}`).join("\n")}${l.items.length > 25 ? `\n…and ${l.items.length - 25} more` : ""}`);
    if (p.blockers.length) out.push(`*Challenges*\n${p.blockers.map((b) => `• ${b}`).join("\n")}`);
    if (p.plan.length) out.push(`*Plan for tomorrow*\n${p.plan.map((x) => `• ${x}`).join("\n")}`);
    if (p.remarks) out.push(`*Remarks*\n${p.remarks}`);
    return out.join("\n\n");
}
