import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { addAudit, applications, candidates, interviews, jobs } from "@/lib/mock/data";
import { applyClosed, ensureApplyToken, interviewMessage, jdMessage, type ShareMessage } from "@/lib/mock/apply-link";
import { bad, body } from "@/lib/mock/fin/http";
import { sendEmail } from "@/lib/mock/finance";
import { emailConfigured, personalSender } from "@/lib/mailer";
import { canAccessJob, canWorkOnApplication, isRecruitmentManager } from "@/lib/mock/pipeline";
import { esc } from "@/lib/mock/recruiter";

const ROLES = ["SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER"] as const;
const emailReady = (me: Parameters<typeof personalSender>[0]) => !!personalSender(me) || emailConfigured();

function baseUrl(request: Request) {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
    const h = request.headers;
    const host = h.get("x-forwarded-host") ?? h.get("host");
    return host ? `${h.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "")}://${host}` : new URL(request.url).origin;
}

// GET ?jobId= | ?applicationId= | ?interviewId= — the opening's apply link and ready-to-send messages.
// With an application or interview the messages are addressed to that candidate.
export async function GET(request: Request) {
    const auth = await requireRole(...ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const q = new URL(request.url).searchParams;

    const interview = q.get("interviewId") ? interviews.find((i) => i.id === q.get("interviewId") && i.orgId === me.orgId) : undefined;
    if (q.get("interviewId") && !interview) return bad("Interview not found", 404);
    const appId = interview?.applicationId ?? q.get("applicationId");
    const app = appId ? applications.find((a) => a.id === appId && a.orgId === me.orgId) : undefined;
    if (appId && !app) return bad("Application not found", 404);
    const job = jobs.find((j) => j.id === (app?.jobId ?? q.get("jobId")) && j.orgId === me.orgId);
    if (!job) return bad("Job opening not found", 404);
    if (app ? !canWorkOnApplication(me, app) : !canAccessJob(me, job)) return bad("This job opening is not assigned to you", 403);
    const cand = app ? candidates.find((c) => c.id === app.candidateId) : undefined;

    const closed = applyClosed(job);
    // No page is created for drafts and the like until the opening is live
    const link = closed ? null : `${baseUrl(request)}/apply/${ensureApplyToken(job)}?by=${encodeURIComponent(me.id)}`;
    const messages: ShareMessage[] = [];
    if (app && cand) {
        const next = interview ?? interviews
            .filter((i) => i.applicationId === app.id && ["SCHEDULED", "RESCHEDULED"].includes(i.status) && +new Date(i.scheduledAt) > Date.now())
            .sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt))[0];
        if (next) messages.push(interviewMessage(next, app, job, me, cand));
    }
    messages.push(jdMessage(job, link, me, cand));
    return NextResponse.json({
        job: { id: job.id, title: job.title }, link, closed, messages, emailReady: emailReady(me),
        showClient: !!job.applyShowClient, canManage: isRecruitmentManager(me) && canAccessJob(me, job),
        applied: applications.filter((a) => a.jobId === job.id && a.appliedVia).length,
        candidate: cand ? { id: cand.id, name: cand.name, email: cand.email || null, phone: cand.whatsappNumber || cand.phone || null, applicationId: app!.id, blocked: !!(cand.doNotContact || cand.blacklisted) } : null,
    });
}

// POST { jobId, to, subject, message } — email the opening to someone who is not in the database yet
export async function POST(request: Request) {
    const auth = await requireRole(...ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const job = jobs.find((j) => j.id === b.jobId && j.orgId === me.orgId);
    if (!canAccessJob(me, job)) return bad("This job opening is not assigned to you", 403);
    const to = String(b.to ?? "").trim().toLowerCase();
    const message = String(b.message ?? "").trim();
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) return bad("Enter a valid email address");
    if (!message || message.length > 5000) return bad("Message is empty or too long");
    if (!emailReady(me)) return bad("Email sending is not set up in the CRM", 409);
    const known = candidates.find((c) => c.orgId === me.orgId && c.email?.toLowerCase() === to);
    if (known && (known.doNotContact || known.blacklisted)) return bad(`${known.name} is marked do-not-contact`, 409);
    const mail = sendEmail(me.orgId, me, {
        sendAs: personalSender(me),
        to: [to], subject: String(b.subject ?? "").trim().slice(0, 200) || `Job opening: ${job!.title}`, replyTo: me.email, relatedType: "Job", relatedId: job!.id,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${esc(message).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</div>`,
    });
    if (mail.status === "FAILED") return bad(mail.error ?? "Email could not be sent");
    addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "JOB_SHARED", entity: "Job", entityId: job!.id, detail: `${job!.title} emailed to ${to}` });
    return NextResponse.json({ ok: true });
}

// PATCH { jobId, off?, showClient? } — team leads control the public page
export async function PATCH(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const job = jobs.find((j) => j.id === b.jobId && j.orgId === me.orgId);
    if (!job || !canAccessJob(me, job)) return bad("This job opening is not assigned to you", 403);
    const did: string[] = [];
    if (typeof b.off === "boolean") { job.applyLinkOff = b.off; did.push(b.off ? "apply link turned off" : "apply link turned on"); }
    if (typeof b.showClient === "boolean") { job.applyShowClient = b.showClient; did.push(b.showClient ? "client name shown" : "client name hidden"); }
    if (!did.length) return bad("Nothing to change");
    job.updatedAt = new Date().toISOString();
    addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "APPLY_LINK_UPDATED", entity: "Job", entityId: job.id, detail: `${job.title}: ${did.join(", ")}` });
    return NextResponse.json({ ok: true });
}
