// ─── Candidate tracker for one job opening (server only) ──
// Turns the chosen candidates and the ticked columns into table rows (Excel / PDF / email)
// or a plain-text message (WhatsApp).

import type { Application, JobRequisition, TrackerSend, User } from "@/lib/types";
import { stageLabel } from "@/lib/types";
import { callActivities, candidates, clients, interviews, storedFiles, users } from "@/lib/mock/data";
import { TRACKER_FIELDS, type TrackerFieldKey } from "@/lib/tracker-fields";

export const TRACKER_MARK = "{{tracker}}";

type Row = Record<string, string>;

const IST = "Asia/Kolkata";
const words = (v: unknown) => (typeof v === "string" && v ? v.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : "");
export const day = (v: string | null | undefined) => {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(+d) ? v : d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
};
const dayTime = (v: string) => {
    const d = new Date(v);
    return Number.isNaN(+d) ? v : d.toLocaleString("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
const lpa = (n: number | null | undefined) => (n == null || Number.isNaN(Number(n)) ? "" : `${n} LPA`);
const years = (n: number | null | undefined) => (n == null ? "" : `${n} ${n === 1 ? "year" : "years"}`);
const ROUND: Record<string, string> = { SCREENING_CALL: "Screening call", TECH_1: "Technical 1", TECH_2: "Technical 2", CLIENT_ROUND: "Client round", HR_ROUND: "HR round", FINAL: "Final round" };
const OUTCOME: Record<string, string> = { PENDING: "result pending", STRONG_HIRE: "strong yes", HIRE: "selected", MAYBE: "on hold", NO_HIRE: "not selected" };
const round = (r: string) => ROUND[r] ?? words(r);

function interviewResult(i: { status: string; outcome: string }) {
    if (i.status === "COMPLETED") return OUTCOME[i.outcome] ?? words(i.outcome);
    if (i.status === "SCHEDULED" || i.status === "RESCHEDULED") return "scheduled";
    if (i.status === "NO_SHOW") return "did not attend";
    return words(i.status);
}

function valuesFor(app: Application): Record<TrackerFieldKey, string> {
    const c = candidates.find((x) => x.id === app.candidateId);
    const ivs = interviews.filter((i) => i.applicationId === app.id).sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
    const upcoming = ivs.find((i) => ["SCHEDULED", "RESCHEDULED"].includes(i.status) && +new Date(i.scheduledAt) > Date.now());
    const withFeedback = [...ivs].reverse().find((i) => i.status === "COMPLETED" && i.feedback?.trim());
    const call = callActivities.filter((x) => x.applicationId === app.id).sort((a, b) => +new Date(b.calledAt) - +new Date(a.calledAt))[0];
    const edu = c?.education?.[0];
    return {
        name: c?.name ?? "Unknown candidate",
        phone: c?.phone || c?.whatsappNumber || "",
        email: c?.email || "",
        location: c?.currentCity || c?.location || "",
        company: c?.currentCompany || "",
        designation: c?.currentDesignation || "",
        education: edu ? [edu.degree, edu.fieldOfStudy, edu.institution || edu.college].filter(Boolean).join(", ") : "",
        skills: (c?.primarySkills?.length ? c.primarySkills : c?.skills ?? []).slice(0, 12).join(", "),
        totalExp: years(c?.totalExperienceYears),
        relevantExp: years(c?.relevantExperienceYears),
        currentCtc: lpa(c?.currentCtcLpa),
        expectedCtc: lpa(c?.expectedCtcLpa),
        notice: c?.noticePeriodDays == null ? "" : c.noticePeriodDays === 0 ? "Immediate" : `${c.noticePeriodDays} days`,
        stage: stageLabel(app.stage),
        updated: day(app.updatedAt || app.createdAt),
        interviews: [...new Set(ivs.filter((i) => i.status !== "CANCELLED").map((i) => `${round(i.round)} (${day(i.scheduledAt)}): ${interviewResult(i)}`))].join("; "),
        nextInterview: upcoming ? `${round(upcoming.round)}, ${dayTime(upcoming.scheduledAt)}` : "",
        feedback: withFeedback ? `${round(withFeedback.round)}: ${withFeedback.feedback!.trim()}` : "",
        lastCall: call ? `${call.callOutcome?.trim() || words(call.callStatus)} (${day(call.calledAt)})` : "",
        remarks: app.screeningNotes?.trim() || "",
        reason: (app.stage === "ON_HOLD" ? app.holdReason : app.rejectionReason)?.trim() || "",
        joining: day(app.actualJoinDate || app.expectedJoinDate),
        recruiter: users.find((u) => u.id === app.recruiterId)?.name ?? "",
        source: [words(c?.source), app.appliedVia ? `applied via ${app.appliedVia === "LINK" ? "link" : words(app.appliedVia)}` : ""].filter(Boolean).join(", "),
        added: day(app.createdAt),
    };
}

/** Column order follows TRACKER_FIELDS, whatever order the boxes were ticked in. */
export function trackerColumns(fields: string[]) {
    const set = new Set(fields);
    set.add("name");
    return TRACKER_FIELDS.filter((f) => set.has(f.key));
}

export function trackerRows(apps: Application[], fields: string[]): Row[] {
    const cols = trackerColumns(fields);
    return apps.map((a, n) => {
        const v = valuesFor(a);
        const row: Row = { "S.No.": String(n + 1) };
        for (const f of cols) row[f.label] = v[f.key];
        return row;
    });
}

export function trackerTitle(job: JobRequisition) {
    return [job.title, job.requisitionCode].filter(Boolean).join(" · ");
}

/** WhatsApp text: one short block per candidate, empty values left out. */
export function trackerText(job: JobRequisition, apps: Application[], fields: string[], note: string, sender: User) {
    const cols = trackerColumns(fields).filter((f) => f.key !== "name");
    const blocks = apps.map((a, n) => {
        const v = valuesFor(a);
        const lines = cols.filter((f) => v[f.key]).map((f) => `${f.label}: ${v[f.key]}`);
        return [`*${n + 1}. ${v.name}*`, ...lines].join("\n");
    });
    const head = `*Candidate tracker: ${trackerTitle(job)}*\n${day(new Date().toISOString())} · ${apps.length} candidate${apps.length === 1 ? "" : "s"}`;
    const list = [head, ...blocks].join("\n\n");
    const text = note.trim();
    if (!text) return `${list}\n\nRegards,\n${sender.name}`;
    // A template's {{tracker}} says where the list goes; otherwise it follows the message
    return text.includes(TRACKER_MARK) ? text.split(TRACKER_MARK).join(list) : `${text}\n\n${list}`;
}

/** People the tracker usually goes to. The client's contact is only offered to team leads. */
export function trackerRecipients(job: JobRequisition, me: User, manager: boolean) {
    const out: { label: string; email: string | null; phone: string | null }[] = [];
    const client = clients.find((c) => c.id === job.clientId);
    if (manager && client && (client.contactEmail || client.contactPhone)) {
        out.push({ label: `${client.contactPerson || "Client contact"} (${client.companyName})`, email: client.contactEmail || null, phone: client.contactPhone || null });
    }
    for (const id of [job.taManagerId, job.primaryRecruiterId]) {
        const u = users.find((x) => x.id === id);
        if (u && u.id !== me.id && !out.some((o) => o.email === u.email)) {
            out.push({ label: `${u.name} (${u.id === job.taManagerId ? "TA manager" : "recruiter"})`, email: u.email || null, phone: u.phone || null });
        }
    }
    return out;
}

export function logTracker(job: JobRequisition, me: User, entry: Omit<TrackerSend, "id" | "at" | "byId" | "byName">) {
    const rec: TrackerSend = { id: `trk-${crypto.randomUUID().slice(0, 8)}`, at: new Date().toISOString(), byId: me.id, byName: me.name, ...entry };
    job.trackerLog = [rec, ...(job.trackerLog ?? [])].slice(0, 50);
    return rec;
}

/** Total size of CVs we put in one email or ZIP (email services cap attachments around 40 MB). */
export const TRACKER_CV_MAX_BYTES = 25 * 1024 * 1024;

/**
 * The candidate's latest CV, if it was uploaded into the CRM. CVs that are only an outside
 * link are not fetched (the server never downloads from addresses typed into a profile).
 */
export function resumeFile(app: Application) {
    const c = candidates.find((x) => x.id === app.candidateId);
    if (!c) return null;
    const urls = [
        ...(c.documents ?? []).filter((d) => d.type === "RESUME").sort((a, b) => (b.version ?? 0) - (a.version ?? 0)).map((d) => d.fileUrl),
        c.resumeUrl,
    ];
    for (const url of urls) {
        const id = /^\/api\/files\/([\w-]+)$/.exec(url ?? "")?.[1];
        const f = id ? storedFiles.find((x) => x.id === id && x.orgId === app.orgId) : undefined;
        if (f?.dataBase64) return { name: f.name, mimeType: f.mimeType, dataBase64: f.dataBase64, size: f.size };
    }
    return null;
}

/** "3. Rahul Sharma - CV.pdf": numbered like the tracker rows so the two match up. */
export function resumeName(n: number, candidateName: string, original: string) {
    const ext = /\.[a-z0-9]{2,5}$/i.exec(original)?.[0]?.toLowerCase() ?? ".pdf";
    return `${n}. ${candidateName.replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 60) || "Candidate"} - CV${ext}`;
}
