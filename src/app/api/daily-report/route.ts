import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { addNotification, auditLogs, users } from "@/lib/mock/data";
import { bad, body } from "@/lib/mock/fin/http";
import { sendEmailNow } from "@/lib/mock/finance";
import { emailConfigured, personalSender } from "@/lib/mailer";
import { istNow } from "@/lib/mock/ess";
import { AUTO_LISTS, cleanManual, profileFor, reportDayLabel, reportPath, reportText, showsRecruitment, type AutoListKey, type DailyReportData } from "@/lib/daily-report";
import { REPORT_ACTION, dailyAuto, latestReport, previousReport, reportHtml, reportJobs, type StoredReport } from "@/lib/mock/daily-report";
import { REPORT_ROLES, canReadReport, checkDay, reportTeam } from "@/lib/mock/report-team";
import type { User } from "@/lib/types";

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Who a report usually goes to: the person's manager, then the usual leads for their role, then a copy to themself. */
function recipients(u: User) {
    const out: { label: string; email: string; phone: string | null }[] = [];
    const add = (x: User | undefined, label: string) => {
        if (x?.email && !out.some((o) => o.email === x.email)) out.push({ label: `${x.name} (${label})`, email: x.email, phone: x.phone || null });
    };
    add(users.find((x) => x.id === u.reportingTo && x.status === "ACTIVE"), "manager");
    const active = users.filter((x) => x.orgId === u.orgId && x.status === "ACTIVE" && x.id !== u.id);
    if (u.role === "TA_RECRUITER" || u.role === "TA_MANAGER") for (const x of active.filter((x) => x.role === "TA_MANAGER").slice(0, 4)) add(x, "TA manager");
    if (u.role === "EMPLOYEE") for (const x of active.filter((x) => x.role === "HR_ADMIN").slice(0, 2)) add(x, "HR");
    for (const x of active.filter((x) => x.role === "SUPER_ADMIN").slice(0, 2)) add(x, "admin");
    add(u, "me, a copy");
    return out;
}

// GET ?day=YYYY-MM-DD&userId= : the day's auto-filled work, the saved report (if any) and send options
export async function GET(request: Request) {
    const auth = await requireRole(...REPORT_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const q = new URL(request.url).searchParams;
    const day = checkDay(q.get("day"));
    if (!day) return bad("Pick today or a day in the last month");
    const userId = q.get("userId") || me.id;
    if (!canReadReport(me, userId)) return bad("You can only see your own report or your team's", 403);
    const u = users.find((x) => x.id === userId && x.orgId === me.orgId);
    if (!u) return bad("User not found", 404);

    const own = u.id === me.id;
    const profile = profileFor(u.role);
    const saved = latestReport(me.orgId, u.id, day);
    const auto = dailyAuto(u, day);
    const prev = own ? previousReport(me.orgId, u.id, day) : undefined;
    return NextResponse.json({
        day, dayLabel: reportDayLabel(day), today: istNow().date,
        user: { id: u.id, name: u.name, role: u.role },
        own, profile,
        auto,
        jobs: own && showsRecruitment(profile, auto) ? reportJobs(u, auto) : [],
        saved: saved ? { at: saved.createdAt, report: saved.report } : null,
        // "Same as last time": the manual part of the person's previous report
        previous: prev?.report ? { day: prev.report.day, manual: prev.report.manual } : null,
        recipients: own ? recipients(u) : [],
        emailReady: !!personalSender(me) || emailConfigured(),
        canManage: reportTeam(me).length > 0,
    });
}

// POST { day, manual, hidden, email?: { to } } : saves (submits) the report, emails it if asked,
// tells the manager, and returns the plain-text version (WhatsApp / mail app)
export async function POST(request: Request) {
    const auth = await requireRole(...REPORT_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const day = checkDay(String(b.day ?? ""));
    if (!day) return bad("Pick today or a day in the last month");

    const profile = profileFor(me.role);
    const auto = dailyAuto(me, day);
    const jobs = new Map((showsRecruitment(profile, auto) ? reportJobs(me, auto) : []).map((j) => [j.id, j.title]));
    const manual = cleanManual(b.manual, profile, jobs);
    const hidden = (Array.isArray(b.hidden) ? b.hidden : []).filter((k: string) => AUTO_LISTS.some((l) => l.key === k)) as AutoListKey[];

    const split = (v: unknown) => String(v ?? "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const to = split(b.email?.to);
    const wrong = to.find((e) => !EMAIL_RE.test(e));
    if (wrong) return bad(`"${wrong}" is not a valid email address`);
    if (to.length > 10) return bad("Send to at most 10 email addresses at once");

    const report: DailyReportData = { day, profile: profile.id, auto, manual, hidden, sentTo: to };
    let emailed = false;
    if (to.length) {
        if (!personalSender(me) && !emailConfigured()) return bad("Email is not set up. Connect your Gmail first, or untick email and submit.", 409);
        const mail = await sendEmailNow(me.orgId, me, {
            to, replyTo: me.email, sendAs: personalSender(me), relatedType: "DailyReport", relatedId: `${me.id}:${day}`,
            subject: `Daily report: ${me.name} | ${reportDayLabel(day)}`,
            html: reportHtml(me.name, report),
        });
        if (mail.status === "FAILED") return bad(`The report was not sent: ${mail.error ?? "unknown error"}`, 502);
        emailed = true;
    }

    const again = !!latestReport(me.orgId, me.id, day);
    (auditLogs as StoredReport[]).unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`, orgId: me.orgId, actorUserId: me.id, actorRole: me.role,
        action: REPORT_ACTION, entity: "DailyReport", entityId: `${me.id}:${day}`,
        detail: `${me.name} ${again ? "updated" : "submitted"} the daily report for ${reportDayLabel(day)}${emailed ? ` and emailed it to ${to.join(", ")}` : ""}`,
        createdAt: new Date().toISOString(), report,
    });
    const mgr = users.find((x) => x.id === me.reportingTo && x.status === "ACTIVE");
    if (mgr && !again) {
        addNotification({ orgId: me.orgId, userId: mgr.id, title: "Daily report submitted", message: `${me.name} submitted the report for ${reportDayLabel(day)}`, link: `${reportPath(mgr.role)}?tab=team&day=${day}&userId=${me.id}` });
    }
    return NextResponse.json({ ok: true, emailed, text: reportText(me.name, report), at: new Date().toISOString() });
}
