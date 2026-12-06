import { NextResponse } from "next/server";
import { zipSync } from "fflate";
import { requireRole } from "@/lib/mock/server";
import { addAudit, applications, candidates, clients, jobs, messageTemplates, organizations } from "@/lib/mock/data";
import { bad, body } from "@/lib/mock/fin/http";
import { sendEmailNow } from "@/lib/mock/finance";
import { emailConfigured, emailProvider, personalSender, senderAddress } from "@/lib/mailer";
import { canAccessJob, isRecruitmentManager } from "@/lib/mock/pipeline";
import { esc } from "@/lib/mock/recruiter";
import { renderExport } from "@/lib/export-formats";
import { stageLabel, type User } from "@/lib/types";
import { TRACKER_FIELD_KEYS, TRACKER_MAX_CANDIDATES } from "@/lib/tracker-fields";
import { TRACKER_CV_MAX_BYTES, TRACKER_MARK, day, logTracker, resumeFile, resumeName, trackerColumns, trackerRecipients, trackerRows, trackerText, trackerTitle } from "@/lib/mock/tracker";

const ROLES = ["SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER"] as const;
const emailReady = (me: User) => !!personalSender(me) || emailConfigured();
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function findJob(me: User, id: unknown) {
    const job = jobs.find((j) => j.id === id && j.orgId === me.orgId);
    return job && canAccessJob(me, job) ? job : null;
}

// GET ?jobId= : candidates of the opening, suggested recipients and the send history
export async function GET(request: Request) {
    const auth = await requireRole(...ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const job = findJob(me, new URL(request.url).searchParams.get("jobId"));
    if (!job) return bad("This job opening is not assigned to you", 404);
    const manager = isRecruitmentManager(me);
    const list = applications
        .filter((a) => a.jobId === job.id && a.orgId === me.orgId)
        .sort((a, b) => +new Date(b.updatedAt || b.createdAt) - +new Date(a.updatedAt || a.createdAt))
        .map((a) => {
            const c = candidates.find((x) => x.id === a.candidateId);
            return { id: a.id, name: c?.name ?? "Unknown candidate", stage: a.stage, stageLabel: stageLabel(a.stage), company: c?.currentCompany || "", exp: c?.totalExperienceYears ?? null, mine: a.recruiterId === me.id, hasCv: !!resumeFile(a) };
        });
    const client = clients.find((c) => c.id === job.clientId);
    return NextResponse.json({
        job: { id: job.id, title: trackerTitle(job), clientName: manager ? client?.companyName ?? null : null },
        candidates: list,
        recipients: trackerRecipients(job, me, manager),
        emailReady: emailReady(me),
        // The address the email will go out from
        sender: me.mailPassEnc && me.mailAddress ? { address: me.mailAddress, own: true } : emailConfigured() ? { address: senderAddress(), own: false } : null,
        // Filled into templates in the dialog. The client's contact is only shown to team leads.
        vars: {
            jobTitle: job.title, clientName: client?.companyName ?? null, contactPerson: manager ? client?.contactPerson || null : null,
            recruiterName: me.name, companyName: organizations.find((o) => o.id === me.orgId)?.name ?? "AbsoJob",
        },
        // Client templates saved on the Templates page
        templates: messageTemplates
            .filter((t) => t.orgId === me.orgId && t.audience === "CLIENT" && (t.channel === "EMAIL" || t.channel === "WHATSAPP"))
            .map((t) => ({ id: t.id, name: t.name, channel: t.channel, subject: t.subject ?? null, body: t.body })),
        history: (job.trackerLog ?? []).slice(0, 10).map((h) => ({ id: h.id, byName: h.byName, channel: h.channel, to: h.to, format: h.format, count: h.applicationIds.length, day: day(h.at) })),
    });
}

// POST { jobId, applicationIds, fields, action: download|email|whatsapp, format: xlsx|pdf, to?, cc?, subject?, note? }
export async function POST(request: Request) {
    const auth = await requireRole(...ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const job = findJob(me, b.jobId);
    if (!job) return bad("This job opening is not assigned to you", 404);

    const ids = Array.isArray(b.applicationIds) ? [...new Set(b.applicationIds.map(String))] : [];
    if (!ids.length) return bad("Tick at least one candidate");
    if (ids.length > TRACKER_MAX_CANDIDATES) return bad(`A tracker can hold up to ${TRACKER_MAX_CANDIDATES} candidates`);
    // Keep the order the candidates were listed in the dialog
    const apps = ids.map((id) => applications.find((a) => a.id === id && a.jobId === job.id && a.orgId === me.orgId));
    if (apps.some((a) => !a)) return bad("Some candidates are not in this job opening. Reopen the tracker and try again.");
    const fields = (Array.isArray(b.fields) ? b.fields.map(String) : []).filter((f: string) => TRACKER_FIELD_KEYS.has(f));
    const action = String(b.action ?? "");
    const format = b.format === "pdf" ? "pdf" : "xlsx";
    const note = String(b.note ?? "").slice(0, 4000);
    const list = apps as NonNullable<(typeof apps)[number]>[];
    const columns = trackerColumns(fields).map((f) => f.key);
    const withCvs = b.withCvs === true;
    // CVs uploaded into the CRM, numbered like the tracker rows
    const cvs = () => {
        const out: { name: string; data: Buffer }[] = [];
        const missing: string[] = [];
        let total = 0;
        list.forEach((a, i) => {
            const f = resumeFile(a);
            const who = candidates.find((c) => c.id === a.candidateId)?.name ?? "Candidate";
            if (!f) { missing.push(who); return; }
            const data = Buffer.from(f.dataBase64, "base64");
            total += data.length;
            out.push({ name: resumeName(i + 1, who, f.name), data });
        });
        return { out, missing, total };
    };
    const audit = (detail: string) => addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "TRACKER_SENT", entity: "JobRequisition", entityId: job.id, detail: `${trackerTitle(job)}: ${detail}` });

    const file = async () => {
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        const slug = (job.title || "job").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
        return renderExport(format, {
            title: `Candidate tracker · ${trackerTitle(job)}`,
            subtitle: `${list.length} candidate${list.length === 1 ? "" : "s"} · ${day(new Date().toISOString())} · shared by ${me.name}`,
            filename: `${slug}-tracker-${today}`,
            sections: [{ key: "tracker", title: "Candidate tracker", rows: trackerRows(list, fields) }],
        });
    };

    // The email body: the message with the candidate table where {{tracker}} is (or after the message)
    const mailHtml = (cvCount: number) => {
        const rows = trackerRows(list, fields);
        const heads = Object.keys(rows[0] ?? {});
        const cell = "border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top";
        const table = `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px;margin:8px 0">`
            + `<thead><tr>${heads.map((h) => `<th style="${cell};background:#1e2a4a;color:#ffffff;font-weight:bold;white-space:nowrap">${esc(h)}</th>`).join("")}</tr></thead>`
            + `<tbody>${rows.slice(0, 50).map((r, i) => `<tr${i % 2 ? ' style="background:#f8fafc"' : ""}>${heads.map((h) => `<td style="${cell}${String(r[h] ?? "").length <= 24 ? ";white-space:nowrap" : ""}">${esc(r[h] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
        const extra = `${rows.length > 50 ? `<p>Showing 50 of ${rows.length}. The attached file has everyone.</p>` : ""}${cvCount ? `<p>${cvCount} CV${cvCount === 1 ? " is" : "s are"} attached.</p>` : ""}`;
        const para = (t: string) => (t.trim() ? `<p>${esc(t.trim()).replace(/\n/g, "<br>")}</p>` : "");
        const body = !note.trim()
            ? `<p>Please find the candidate tracker for <b>${esc(trackerTitle(job))}</b> below.</p>${table}${extra}<p>Regards,<br>${esc(me.name)}</p>`
            : note.includes(TRACKER_MARK)
                ? note.split(TRACKER_MARK).map(para).join(`${table}${extra}`)
                : `${para(note)}${table}${extra}`;
        return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#111827">${body}</div>`;
    };

    // Preview, or the message to paste into a mail app: nothing is sent or logged
    if (action === "preview") {
        return NextResponse.json({ html: mailHtml(withCvs ? list.filter((a) => resumeFile(a)).length : 0) });
    }

    if (action === "download") {
        const res = await file();
        let out: Response = res;
        if (withCvs) {
            const cv = cvs();
            if (cv.total > TRACKER_CV_MAX_BYTES * 2) return bad("The CVs are too large to download together. Tick fewer candidates.");
            const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `tracker.${format}`;
            const entries: Record<string, Uint8Array> = { [name]: new Uint8Array(await res.arrayBuffer()) };
            for (const f of cv.out) entries[f.name] = new Uint8Array(f.data);
            const zip = zipSync(entries, { level: 6 });
            const zipName = name.replace(/\.(xlsx|pdf)$/, "-with-CVs.zip");
            out = new Response(Buffer.from(zip), { headers: {
                "Content-Type": "application/zip",
                "Content-Disposition": `attachment; filename="${zipName}"`,
                "X-Cv-Count": String(cv.out.length),
                "X-Cv-Missing": encodeURIComponent(cv.missing.join(", ")),
            } });
        }
        logTracker(job, me, { channel: "DOWNLOAD", to: null, format, applicationIds: ids, fields: columns });
        audit(`tracker of ${list.length} candidates downloaded as ${format.toUpperCase()}${withCvs ? " with CVs" : ""}`);
        return out;
    }

    if (action === "whatsapp") {
        const to = String(b.to ?? "").replace(/\D/g, "");
        if (to && (to.length < 10 || to.length > 15)) return bad("Enter a valid WhatsApp number, or leave it empty to choose a contact in WhatsApp");
        const text = trackerText(job, list, fields, note, me);
        logTracker(job, me, { channel: "WHATSAPP", to: to || null, format: "text", applicationIds: ids, fields: columns });
        audit(`tracker of ${list.length} candidates shared on WhatsApp${to ? ` with ${to}` : ""}`);
        return NextResponse.json({ text, link: `https://wa.me/${to ? (to.length === 10 ? `91${to}` : to) : ""}?text=${encodeURIComponent(text)}` });
    }

    if (action === "email") {
        const split = (v: unknown) => String(v ?? "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
        const to = split(b.to);
        const cc = split(b.cc);
        if (!to.length) return bad("Enter the email address to send the tracker to");
        const wrong = [...to, ...cc].find((e) => !EMAIL_RE.test(e));
        if (wrong) return bad(`"${wrong}" is not a valid email address`);
        if (to.length + cc.length > 10) return bad("Send to at most 10 email addresses at once");
        if (!emailReady(me)) return bad("Email sending is not set up in the CRM yet. Download the file and attach it in your mail app.", 409);

        const cv = withCvs ? cvs() : { out: [], missing: [] as string[], total: 0 };
        // Gmail allows 25 MB per email and base64 adds about a third, so keep SMTP mails under ~17 MB of files
        const own = personalSender(me);
        if (cv.total > (own || emailProvider() === "smtp" ? 17 * 1024 * 1024 : TRACKER_CV_MAX_BYTES)) return bad("The CVs are too large for one email. Tick fewer candidates and send in two emails.");
        const res = await file();
        const content = Buffer.from(await res.arrayBuffer()).toString("base64");
        const filename = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `tracker.${format}`;
        const mail = await sendEmailNow(me.orgId, me, {
            to, cc, replyTo: me.email, relatedType: "Job", relatedId: job.id, sendAs: own,
            subject: String(b.subject ?? "").trim().slice(0, 200) || `Candidate tracker: ${trackerTitle(job)}`,
            html: mailHtml(cv.out.length),
            attachments: [{ filename, content }, ...cv.out.map((f) => ({ filename: f.name, content: f.data.toString("base64") }))],
        });
        if (mail.status === "FAILED") return bad(`Email was not sent: ${mail.error ?? "unknown error"}`, 502);
        logTracker(job, me, { channel: "EMAIL", to: [...to, ...cc].join(", "), format, applicationIds: ids, fields: columns });
        audit(`tracker of ${list.length} candidates${cv.out.length ? ` and ${cv.out.length} CVs` : ""} emailed to ${[...to, ...cc].join(", ")}`);
        return NextResponse.json({ ok: true, cvCount: cv.out.length, cvMissing: cv.missing });
    }

    return bad("Choose download, email or WhatsApp");
}
