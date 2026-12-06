// ─── Daily work report (server only) ──
// What the CRM already knows about one person's day, and where submitted reports live.
// A submitted report is kept as an audit-log entry (action DAILY_REPORT_SUBMITTED) carrying
// the report data, so no new database table is needed; the latest entry per person and day wins.

import type { AuditLog, User } from "@/lib/types";
import { stageLabel } from "@/lib/types";
import { applications, attendance, auditLogs, callActivities, candidates, clients, externalCalls, interviews, jobs, tasks } from "./data";
import { countEvents, kpiEvents } from "./kpi";
import { istNow } from "./ess";
import { pausedMs, workedMs } from "@/lib/attendance-time";
import { canAccessJob } from "./pipeline";
import type { CallDetail, DailyAuto, DailyReportData, ReportItem } from "@/lib/daily-report";
import { reportDayLabel, reportParts } from "@/lib/daily-report";

export const REPORT_ACTION = "DAILY_REPORT_SUBMITTED";
export type StoredReport = AuditLog & { report?: DailyReportData };

const dayOf = (iso: string | null | undefined) => (iso ? istNow(new Date(iso)).date : null);
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const candName = (id: string) => candidates.find((c) => c.id === id)?.name ?? "Candidate";
const jobTitle = (id: string | null | undefined) => jobs.find((j) => j.id === id)?.title ?? "";
const ROUND: Record<string, string> = { SCREENING_CALL: "Screening call", TECH_1: "Technical 1", TECH_2: "Technical 2", CLIENT_ROUND: "Client round", HR_ROUND: "HR round", FINAL: "Final round" };
const words = (v: string) => v.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** A call (database candidate or new number) with its details, for the report. */
function callItem(c: (typeof callActivities)[number] | (typeof externalCalls)[number]): ReportItem {
    const isNew = "personName" in c;
    const cand = isNew ? undefined : candidates.find((x) => x.id === c.candidateId);
    const job = c.jobId ? jobs.find((j) => j.id === c.jobId) : undefined;
    const client = job ? clients.find((x) => x.id === job.clientId)?.companyName : undefined;
    const raw = (c.callOutcome?.trim() || c.remarks || "").trim();
    // Notes the phone wrote by itself mean the recruiter hasn't filled the call in yet
    const notes = !raw ? null : c.fromPhone && raw.includes("(from phone)") ? (c.feedbackPending ? "Details not filled in yet" : null) : raw;
    const call: CallDetail = {
        time: time(c.calledAt), phone: isNew ? c.phone : cand?.phone ?? "", direction: c.callType === "INCOMING" ? "Incoming" : "Outgoing",
        mins: c.durationMins ?? null, status: words(c.callStatus), interest: c.candidateInterest ? words(c.candidateInterest) : null,
        job: job ? `${job.title}${client ? ` (${client})` : ""}` : null, notes, next: c.nextAction ? `${words(c.nextAction)}${c.followUpDate ? ` by ${c.followUpDate}` : ""}` : null,
        kind: isNew ? "New number" : "Candidate", fromPhone: !!c.fromPhone,
    };
    const name = isNew ? c.personName : cand?.name ?? "Candidate";
    const sub = [call.time, call.direction, call.mins ? `${call.mins} min` : null, call.status, call.interest, call.job, call.notes, call.next ? `Next: ${call.next}` : null].filter(Boolean).join(" · ");
    return { text: `${name}${call.phone ? ` (${call.phone})` : ""}${isNew ? " [new number]" : ""}`, sub, call };
}

export function nextDay(day: string) {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

/** Everything the CRM recorded for this person on this (IST) day. */
export function dailyAuto(u: User, day: string): DailyAuto {
    const rec = attendance.find((a) => a.userId === u.id && a.date === day && a.orgId === u.orgId);
    const kpi = countEvents(kpiEvents(u.orgId).filter((e) => e.recruiterId === u.id && e.day === day));

    // Every call that day: candidates in the database and new numbers (outside contacts)
    const calls = [...callActivities, ...externalCalls].filter((c) => c.orgId === u.orgId && c.recruiterId === u.id && dayOf(c.calledAt) === day)
        .sort((a, b) => +new Date(a.calledAt) - +new Date(b.calledAt));
    const added = applications.filter((a) => a.orgId === u.orgId && a.recruiterId === u.id && dayOf(a.createdAt) === day);
    const submitted = candidates.filter((c) => c.orgId === u.orgId).flatMap((c) => (c.clientSubmissions ?? [])
        .filter((s) => s.submittedBy === u.name && dayOf(s.submittedAt) === day)
        .map((s) => ({ text: c.name, sub: `${s.clientName}${s.jobTitle ? ` · ${s.jobTitle}` : ""}` })));
    // Interviews this person set up that day, or that took place that day for their candidates
    const mine = new Set(applications.filter((a) => a.orgId === u.orgId && a.recruiterId === u.id).map((a) => a.id));
    const ivs = interviews.filter((i) => i.orgId === u.orgId && i.status !== "CANCELLED"
        && ((i.createdBy === u.id && dayOf(i.createdAt) === day) || (mine.has(i.applicationId) && dayOf(i.scheduledAt) === day)))
        .sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
    const moves = auditLogs.filter((l) => l.orgId === u.orgId && l.actorUserId === u.id && l.entity === "Application" && (l.action === "STAGE_MOVED" || l.action === "CANDIDATE_REJECTED") && dayOf(l.createdAt) === day);
    const done = tasks.filter((t) => t.orgId === u.orgId && t.assignedToId === u.id && t.completedAt && dayOf(t.completedAt) === day);
    const trackers = jobs.filter((j) => j.orgId === u.orgId).flatMap((j) => (j.trackerLog ?? [])
        .filter((h) => h.byId === u.id && dayOf(h.at) === day && h.channel !== "DOWNLOAD")
        .map((h) => ({ text: j.title, sub: `${h.applicationIds.length} candidate${h.applicationIds.length === 1 ? "" : "s"} · ${h.channel === "EMAIL" ? "email" : "WhatsApp"}${h.to ? ` to ${h.to}` : ""}` })));
    const tomorrow = nextDay(day);
    const followUps = [...callActivities, ...externalCalls].filter((c) => c.orgId === u.orgId && c.recruiterId === u.id && c.followUpDate === tomorrow);

    // Everything else the person did in the CRM that day (HR, finance, admin work...), from the audit log
    const covered = new Set(["STAGE_MOVED", "CANDIDATE_REJECTED", "TRACKER_SENT", REPORT_ACTION, "CANDIDATE_CALLED", "EXTERNAL_CALL_LOGGED", "PHONE_CALLS_SYNCED", "MAIL_ACCOUNT_CONNECTED", "MAIL_ACCOUNT_REMOVED", "JOB_DATA_EXPORTED"]);
    const activity = auditLogs
        .filter((l) => l.orgId === u.orgId && l.actorUserId === u.id && !covered.has(l.action) && !/LOGIN|LOGOUT|SESSION|PASSWORD|MFA/.test(l.action) && dayOf(l.createdAt) === day)
        .slice(0, 150).reverse()
        .map((l) => ({ text: words(l.action), sub: l.detail.length > 160 ? `${l.detail.slice(0, 157)}…` : l.detail }));

    const connected = calls.filter((c) => c.callStatus === "CONNECTED").length;
    const breakMins = rec?.checkIn ? Math.round(pausedMs(rec) / 60000) : 0;
    return {
        day,
        attendance: rec?.checkIn ? { checkIn: rec.checkIn, checkOut: rec.checkOut, workedMins: Math.round(workedMs(rec) / 60000), breakMins, status: rec.status } : null,
        counts: {
            calls: calls.length, connected, sourced: kpi.sourced, contacted: kpi.contacted, shortlisted: kpi.shortlisted,
            submitted: Math.max(kpi.submitted, submitted.length), interviewsScheduled: ivs.length,
            interviewsAttended: kpi.interviewsAttended, selected: kpi.selected, offersReleased: kpi.offersReleased, joined: kpi.joined,
            tasksDone: done.length, trackersSent: trackers.length, actions: activity.length,
        },
        lists: {
            added: added.map((a) => ({ text: candName(a.candidateId), sub: jobTitle(a.jobId) })),
            submitted,
            interviews: ivs.map((i) => {
                const app = applications.find((a) => a.id === i.applicationId);
                return { text: app ? candName(app.candidateId) : "Candidate", sub: `${ROUND[i.round] ?? words(i.round)} · ${words(i.status)} · ${new Date(i.scheduledAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` };
            }),
            moves: moves.map((l) => {
                const app = applications.find((a) => a.id === l.entityId);
                const m = /([A-Z_]+) → ([A-Z_]+)/.exec(l.detail);
                return { text: app ? candName(app.candidateId) : l.detail.split(":")[0], sub: m ? `${stageLabel(m[1])} → ${stageLabel(m[2])}` : l.action === "CANDIDATE_REJECTED" ? "Rejected" : "" };
            }),
            calls: calls.map(callItem),
            tasks: done.map((t) => ({ text: t.title, sub: t.key ?? "" })),
            trackers,
            activity,
            followUps: [...new Map(followUps.map((c) => "personName" in c
                ? [`tel:${c.phone}`, { text: `${c.personName} (${c.phone})`, sub: jobTitle(c.jobId) || "New number" } as ReportItem]
                : [c.candidateId, { text: candName(c.candidateId), sub: jobTitle(c.jobId) } as ReportItem])).values()],
        },
    };
}

/** Openings the person can work on that are still live, with a flag for those touched that day. */
export function reportJobs(u: User, auto: DailyAuto) {
    const touched = new Set([
        ...applications.filter((a) => a.recruiterId === u.id && (dayOf(a.createdAt) === auto.day || dayOf(a.updatedAt) === auto.day)).map((a) => a.jobId),
        ...callActivities.filter((c) => c.recruiterId === u.id && dayOf(c.calledAt) === auto.day && c.jobId).map((c) => c.jobId!),
    ]);
    const live = ["APPROVED", "SOURCING", "SCREENING", "CLIENT_REVIEW", "INTERVIEWING", "OFFER_STAGE", "JOINING"];
    return jobs
        .filter((j) => j.orgId === u.orgId && live.includes(j.status) && canAccessJob(u, j) && (u.role !== "SUPER_ADMIN" || touched.has(j.id) || j.primaryRecruiterId === u.id || (j.assignedTas ?? []).includes(u.id)))
        .map((j) => ({ id: j.id, title: j.title, touched: touched.has(j.id) }))
        .sort((a, b) => Number(b.touched) - Number(a.touched) || a.title.localeCompare(b.title))
        .slice(0, 60);
}

export function latestReport(orgId: string, userId: string, day: string): StoredReport | undefined {
    return (auditLogs as StoredReport[]).find((l) => l.orgId === orgId && l.action === REPORT_ACTION && l.entityId === `${userId}:${day}` && l.report);
}

export function previousReport(orgId: string, userId: string, before: string): StoredReport | undefined {
    return (auditLogs as StoredReport[]).find((l) => l.orgId === orgId && l.action === REPORT_ACTION && l.actorUserId === userId && l.report && l.report.day < before);
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The report as an email. */
export function reportHtml(name: string, r: DailyReportData): string {
    const p = reportParts(r);
    const h = (t: string) => `<h3 style="font-size:14px;margin:18px 0 6px;color:#1e2a4a">${esc(t)}</h3>`;
    const ul = (items: string[]) => `<ul style="margin:0;padding-left:18px">${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
    const parts: string[] = [`<h2 style="font-size:17px;margin:0 0 2px">Daily report: ${esc(name)}</h2><p style="margin:0;color:#6b7280">${esc(reportDayLabel(r.day))}</p>`];
    if (p.attendance) parts.push(`<p style="margin:10px 0 0">Attendance: <b>${esc(p.attendance)}</b></p>`);
    if (p.numbers.length) parts.push(h("Numbers") + `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px">${p.numbers.map(([k, v]) => `<tr><td style="border:1px solid #e5e7eb;padding:5px 10px">${esc(k)}</td><td style="border:1px solid #e5e7eb;padding:5px 10px;font-weight:bold;text-align:right">${v}</td></tr>`).join("")}</table>`);
    if (p.jobs.length) parts.push(h("Openings worked on") + ul(p.jobs.map(esc)));
    if (p.areas.length) parts.push(h(p.profile.recruitment ? "Sourced from" : "Worked on") + `<p style="margin:0">${esc(p.areas.join(", "))}</p>`);
    const td = (v: string, extra = "") => `<td style="border:1px solid #e5e7eb;padding:5px 8px;vertical-align:top${extra}">${v}</td>`;
    for (const l of p.lists) {
        if (l.items.some((i) => i.call)) {
            // Calls as a table: who, when, how long, result, job, notes
            const head = ["Time", "Called", "Call", "Result", "Job", "Notes / next step"].map((t) => `<th style="border:1px solid #e5e7eb;padding:5px 8px;background:#1e2a4a;color:#fff;text-align:left;font-size:12px">${t}</th>`).join("");
            const rows = l.items.slice(0, 100).map((i) => {
                const c = i.call;
                if (!c) return `<tr>${td(esc(i.text), ";") }</tr>`;
                return `<tr>${td(esc(c.time), ";white-space:nowrap")}${td(`<b>${esc(i.text.replace(/ \(.*$/, ""))}</b><br><span style="color:#6b7280">${esc(c.phone)}${c.kind === "New number" ? " · new number" : ""}</span>`)}${td(`${c.direction}${c.mins ? ` · ${c.mins} min` : ""}`, ";white-space:nowrap")}${td(`${esc(c.status)}${c.interest ? `<br>${esc(c.interest)}` : ""}`, ";white-space:nowrap")}${td(esc(c.job ?? "—"))}${td(`${esc(c.notes ?? "—")}${c.next ? `<br><b>Next:</b> ${esc(c.next)}` : ""}`)}</tr>`;
            }).join("");
            parts.push(h(`${l.label} (${l.items.length})`) + `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;width:100%">${`<tr>${head}</tr>`}${rows}</table>`);
            continue;
        }
        parts.push(h(`${l.label} (${l.items.length})`) + ul(l.items.slice(0, 60).map((i) => `${esc(i.text)}${i.sub ? ` <span style="color:#6b7280">– ${esc(i.sub)}</span>` : ""}`)));
    }
    if (p.blockers.length) parts.push(h("Challenges") + ul(p.blockers.map(esc)));
    if (p.plan.length) parts.push(h("Plan for tomorrow") + ul(p.plan.map(esc)));
    if (p.remarks) parts.push(h("Remarks") + `<p style="margin:0">${esc(p.remarks).replace(/\n/g, "<br>")}</p>`);
    return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#111827">${parts.join("")}</div>`;
}
