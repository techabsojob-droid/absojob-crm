// ─── Public apply page & sharing ──────────────────────────────
// Each opening gets its own page, /apply/<token>, that anyone with the link can open without signing in.
// Nothing internal (fees, notes, contacts, recruiters, hiring progress) may leave through publicJob().

import { randomBytes } from "crypto";
import type { Application, Candidate, Interview, JobRequisition, User } from "@/lib/types";
import { OPEN_JOB_STATUSES } from "@/lib/requisition-options";
import { securityPolicy } from "@/lib/security";
import { clients, jobs, organizations, users } from "./data";
import { jobOverviewFor } from "./job-overview";
import { canAccessJob } from "./pipeline";

export const APPLY_VIA = { wa: "WHATSAPP", em: "EMAIL", ln: "LINK" } as const;
export const APPLY_RESUME_MAX = 3 * 1024 * 1024; // base64 of this still fits the hosting limit of 4.5 MB per request

export function ensureApplyToken(job: JobRequisition): string {
    if (!job.applyToken) job.applyToken = randomBytes(12).toString("base64url");
    return job.applyToken;
}

export function jobByToken(token: string): JobRequisition | undefined {
    return /^[\w-]{16}$/.test(token) ? jobs.find((j) => j.applyToken === token) : undefined;
}

/** Why the page is not taking applications, or null when it is. */
export function applyClosed(job: JobRequisition): "OFF" | "CLOSED" | "PAUSED" | null {
    if (job.applyLinkOff) return "OFF";
    if (securityPolicy(job.orgId).maintenanceMode) return "PAUSED";
    if (!(OPEN_JOB_STATUSES as readonly string[]).includes(job.status) || (job.filled || 0) >= (job.openings || 1)) return "CLOSED";
    return null;
}

/** Takes the client's name out of free text (job descriptions often mention it). */
function withoutClient<T>(value: T, name: string | undefined): T {
    const n = name?.trim();
    if (!n) return value;
    const names = [n, n.replace(/&/g, "&amp;")].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const re = new RegExp(names.join("|"), "gi");
    const walk = (v: unknown): unknown =>
        typeof v === "string" ? v.replace(re, "our client")
            : Array.isArray(v) ? v.map(walk)
                : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
                    : v;
    return walk(value) as T;
}

export function publicJob(job: JobRequisition) {
    const client = clients.find((c) => c.id === job.clientId);
    const o = jobOverviewFor(job, { internal: false });
    const data = {
        code: o.code, title: o.title, location: o.location, workMode: o.workMode, employmentType: o.employmentType, experience: o.experience,
        salaryMinLpa: o.salaryMinLpa, salaryMaxLpa: o.salaryMaxLpa, openPositions: o.openPositions, department: o.department,
        qualification: o.qualification, noticePeriod: o.noticePeriod, skills: job.skills ?? [], preferredSkills: job.preferredSkills ?? [],
        description: o.description, descriptionHtml: o.descriptionHtml, responsibilities: o.responsibilities, responsibilitiesHtml: o.responsibilitiesHtml,
        benefits: job.benefits ?? null,
    };
    return {
        orgName: organizations.find((x) => x.id === job.orgId)?.name ?? "AbsoJob",
        clientName: job.applyShowClient ? client?.companyName ?? null : null,
        industry: client?.industry ?? null,
        ...(job.applyShowClient ? data : withoutClient(data, client?.companyName)),
    };
}
export type PublicJob = ReturnType<typeof publicJob>;

/** Who gets the application: the recruiter who shared the link, else the opening's own recruiter, else its lead. */
export function applicationOwner(job: JobRequisition, sharedById: string | null): User | undefined {
    const active = (id: string | null | undefined) => users.find((u) => u.id === id && u.orgId === job.orgId && u.status === "ACTIVE");
    const sharer = active(sharedById);
    if (sharer && ["TA_RECRUITER", "TA_MANAGER"].includes(sharer.role) && canAccessJob(sharer, job)) return sharer;
    for (const id of [job.primaryRecruiterId, ...(job.assignedTas ?? []), job.taManagerId, job.requestedById]) {
        const u = active(id);
        if (u && ["TA_RECRUITER", "TA_MANAGER", "SUPER_ADMIN"].includes(u.role)) return u;
    }
    return users.find((u) => u.orgId === job.orgId && u.status === "ACTIVE" && u.role === "SUPER_ADMIN");
}

// ─── Ready-to-send messages ───────────────────────────────────

export interface ShareMessage { kind: "JD" | "INTERVIEW"; label: string; subject: string; text: string }

const enumLabel = (s: string | null | undefined) => (s ? s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : "");
const salary = (min: number, max: number) => (max ? `₹${min}–${max} LPA` : null);

export function jdMessage(job: JobRequisition, link: string | null, me: User, cand?: Candidate): ShareMessage {
    const p = publicJob(job);
    const about = (p.description ?? "").replace(/\s+\n/g, "\n").trim();
    const lines = [
        `Hi${cand ? ` ${cand.name.split(" ")[0]}` : ""},`,
        "",
        `We are hiring for *${p.title}*.`,
        "",
        ...(p.clientName ? [`Company: ${p.clientName}`] : []),
        `Location: ${p.location}${p.workMode ? ` (${enumLabel(p.workMode)})` : ""}`,
        `Experience: ${p.experience}`,
        ...(salary(p.salaryMinLpa, p.salaryMaxLpa) ? [`Salary: ${salary(p.salaryMinLpa, p.salaryMaxLpa)}`] : []),
        ...(p.skills.length ? [`Skills: ${p.skills.slice(0, 8).join(", ")}`] : []),
        ...(about ? ["", "*About the role*", about.length > 600 ? `${about.slice(0, 600).trimEnd()}…` : about] : []),
        ...(link ? ["", "See the full job description and apply here:", link] : []),
        "",
        `${me.name}`, p.orgName,
    ];
    return { kind: "JD", label: "Job description", subject: `Job opening: ${p.title} — ${p.location}`, text: lines.join("\n") };
}

export function interviewMessage(i: Interview, app: Application, job: JobRequisition, me: User, cand: Candidate): ShareMessage {
    const when = new Date(i.scheduledAt);
    const ist = (o: Intl.DateTimeFormatOptions) => when.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });
    const date = ist({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = ist({ hour: "numeric", minute: "2-digit", hour12: true });
    const client = clients.find((c) => c.id === job.clientId)?.companyName;
    const a = job.officeAddress;
    const inOffice = ["ONSITE", "IN_PERSON"].includes(i.mode as string);
    const venue = inOffice ? [a?.building, a?.street, job.locationLocality, job.city || job.location].filter(Boolean).join(", ") : "";
    const lines = [
        `Hi ${cand.name.split(" ")[0]},`,
        "",
        `Your interview for *${job.title}*${client ? ` at ${client}` : ""} is ${i.status === "RESCHEDULED" ? "rescheduled" : "scheduled"}.`,
        "",
        `Date: ${date}`,
        `Time: ${time} IST (${i.durationMins} mins)`,
        `Round: ${ROUND_LABEL[i.round] ?? enumLabel(i.round)}`,
        `Mode: ${inOffice ? "In person" : i.mode === "PHONE" ? "Phone call" : "Video call"}`,
        ...(i.meetingLink ? [`Link: ${i.meetingLink}`] : []),
        ...(venue ? [`Venue: ${venue}`] : []),
        "",
        "Please reply to confirm you will attend.",
        "",
        me.name, organizations.find((x) => x.id === app.orgId)?.name ?? "AbsoJob",
    ];
    return { kind: "INTERVIEW", label: "Interview details", subject: `Interview for ${job.title} — ${date}, ${time}`, text: lines.join("\n") };
}
const ROUND_LABEL: Record<string, string> = {
    SCREENING_CALL: "Initial screening", TECH_1: "Technical round 1", TECH_2: "Technical round 2", CLIENT_ROUND: "Client round", HR_ROUND: "HR round", FINAL: "Final round",
};
