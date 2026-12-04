import { NextResponse } from "next/server";
import type { Application, Candidate } from "@/lib/types";
import { addAudit, addNotification, applications, candidates, nextIds, storedFiles } from "@/lib/mock/data";
import { applicationOwner, applyClosed, APPLY_RESUME_MAX, APPLY_VIA, jobByToken } from "@/lib/mock/apply-link";
import { bad, body } from "@/lib/mock/fin/http";
import { fileUrl } from "@/lib/mock/finance";
import { syncReferralFromApplication } from "@/lib/mock/pipeline";
import { dbErrorResponse, syncRequest } from "@/lib/db/request";
import { extractResumeText, parseResumeText, ResumeParseError, type ParsedResume } from "@/lib/resume/parse";
import { fitScore, nextCandidateCode } from "@/lib/fit";
import { tooMany } from "@/lib/throttle";

export const runtime = "nodejs";

const lastTen = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-10);
const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

// POST (public) — an applicant submits the form on /apply/<token>.
// New person → new candidate + application. Someone already in the database → only their blank fields are filled
// (the sender is not verified, so existing details are never overwritten) and what they typed is kept on the application.
// The reply is the same in every case, so the page can't be used to find out who is in the database.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
    if (tooMany(request, "apply", 40)) return bad("Too many applications from this connection. Please try again in a few minutes.", 429);
    try { await syncRequest(); } catch (e) { return dbErrorResponse(e); }
    const job = jobByToken((await params).token);
    if (!job || applyClosed(job)) return bad("This opening is not accepting applications any more", 404);

    const b = await body(request);
    const done = NextResponse.json({ ok: true }, { status: 201 });
    if (text(b.website, 50)) return done; // hidden field only bots fill in

    const name = text(b.name, 100).replace(/[<>]/g, "");
    const email = text(b.email, 160).toLowerCase();
    const phone = text(b.phone, 20).replace(/[^\d+ ]/g, "");
    const digits = phone.replace(/\D/g, "");
    if (name.length < 2) return bad("Enter your full name");
    if (digits.length < 10 || digits.length > 15) return bad("Enter a valid mobile number");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return bad("Enter a valid email address");
    if (b.consent !== true) return bad("Please agree to share your details so we can process your application");

    const nums: Record<string, number | null> = {};
    for (const [k, max, label] of [["totalExperienceYears", 60, "experience"], ["currentCtcLpa", 1000, "current salary"], ["expectedCtcLpa", 1000, "expected salary"], ["noticePeriodDays", 365, "notice period"]] as const) {
        const raw = text(b[k], 12);
        const n = raw === "" ? null : Number(raw);
        if (n !== null && (!Number.isFinite(n) || n < 0 || n > max)) return bad(`Check your ${label}`);
        nums[k] = n;
    }
    if (nums.totalExperienceYears === null) return bad("Enter your total experience (0 if you are a fresher)");
    const given = {
        location: text(b.location, 100), currentCompany: text(b.currentCompany, 120), currentDesignation: text(b.currentDesignation, 120),
        skills: text(b.skills, 600).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 40), message: text(b.message, 1000),
    };

    let resume: { name: string; mimeType: string; data: string; size: number } | null = null;
    let cv: ParsedResume | null = null;
    if (b.resume?.dataBase64) {
        const data = String(b.resume.dataBase64);
        const buf = Buffer.from(data, "base64");
        if (buf.length > APPLY_RESUME_MAX) return bad("Resume is larger than 3 MB");
        resume = { name: text(b.resume.name, 120).replace(/[^\w .()-]/g, "_") || "resume.pdf", mimeType: text(b.resume.mimeType, 100), data: buf.toString("base64"), size: buf.length };
        try {
            cv = parseResumeText((await extractResumeText(buf, resume.mimeType)).text);
        } catch (e) {
            // Wrong or disguised file type is refused; a scanned or unreadable CV is still kept
            if (e instanceof ResumeParseError && /must be|does not match/.test(e.message)) return bad("Resume must be a PDF or Word file");
        }
    }

    const owner = applicationOwner(job, text(b.by, 60) || null);
    if (!owner) return bad("This opening is not accepting applications right now", 503);
    const via = APPLY_VIA[b.via as keyof typeof APPLY_VIA] ?? "LINK";
    const viaLabel = { WHATSAPP: "WhatsApp link", EMAIL: "email link", LINK: "apply link" }[via];
    const now = new Date().toISOString();
    const link = `/ta/requisitions/${job.id}`;
    const audit = (action: string, entity: string, entityId: string, detail: string) =>
        addAudit({ orgId: job.orgId, actorUserId: owner.id, actorRole: owner.role, action, entity, entityId, detail: `[Public apply page] ${detail}` });

    const mine = candidates.filter((c) => c.orgId === job.orgId);
    let cand = mine.find((c) => c.email?.toLowerCase() === email) ?? mine.find((c) => lastTen(c.phone) === lastTen(digits));
    const isNew = !cand;

    if (cand?.blacklisted) {
        audit("APPLICATION_BLOCKED", "Candidate", cand.id, `${cand.name} is blacklisted and tried to apply for ${job.title}`);
        addNotification({ orgId: job.orgId, userId: owner.id, title: "Blacklisted candidate applied", message: `${cand.name} tried to apply for ${job.title}. No application was created.`, link });
        return done;
    }

    if (!cand) {
        cand = {
            id: nextIds.candidate(), candidateCode: nextCandidateCode(candidates, job.orgId), orgId: job.orgId, status: "NEW", tags: ["New Lead", "Apply Link"],
            name, email, phone, whatsappNumber: phone,
            currentCompany: given.currentCompany || null, currentDesignation: given.currentDesignation || null,
            headline: [given.currentDesignation, given.currentCompany].filter(Boolean).join(" at ") || null,
            totalExperienceYears: nums.totalExperienceYears, relevantExperienceYears: cv?.relevantExperienceYears ?? nums.totalExperienceYears,
            currentCtcLpa: nums.currentCtcLpa ?? 0, expectedCtcLpa: nums.expectedCtcLpa ?? 0, noticePeriodDays: nums.noticePeriodDays ?? 30,
            location: given.location, skills: given.skills, primarySkills: given.skills.slice(0, 3),
            linkedinUrl: cv?.linkedinUrl ?? null, githubUrl: cv?.githubUrl ?? null, portfolioUrl: cv?.portfolioUrl ?? null,
            resumeUrl: null, rating: 3, source: "APPLY_LINK", sourceCampaign: `${job.requisitionCode ?? job.title} · ${viaLabel}`,
            referredByUserId: null, blacklisted: false, blacklistReason: null,
            compliance: {
                dataProcessingConsent: true, communicationConsent: true, resumeSharingConsent: true, clientSubmissionConsent: true, consentDate: now,
                consentSource: "Public apply page", dataRetentionUntil: new Date(Date.now() + 2 * 365 * 86400000).toISOString().slice(0, 10), anonymizationStatus: "ACTIVE",
            },
            createdAt: now, updatedAt: now,
        } satisfies Candidate;
        candidates.push(cand);
        audit("CANDIDATE_CREATED", "Candidate", cand.id, `${name} added from the ${viaLabel} for ${job.title}`);
    } else {
        if (!cand.location) cand.location = given.location;
        if (!cand.currentCompany) cand.currentCompany = given.currentCompany || null;
        if (!cand.currentDesignation) cand.currentDesignation = given.currentDesignation || null;
        if (!cand.totalExperienceYears) cand.totalExperienceYears = nums.totalExperienceYears;
        if (!cand.currentCtcLpa) cand.currentCtcLpa = nums.currentCtcLpa ?? 0;
        if (!cand.expectedCtcLpa) cand.expectedCtcLpa = nums.expectedCtcLpa ?? 0;
        if (!cand.skills?.length) cand.skills = given.skills;
        if (!cand.phone) cand.phone = phone;
        if (!cand.whatsappNumber) cand.whatsappNumber = cand.phone;
        cand.updatedAt = now;
    }
    // History from the CV, only where the profile has none
    const uid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
    if (cv && !cand.workExperience?.length) {
        const work = cv.workExperience.filter((w) => w.company || w.designation).slice(0, 15);
        if (work.length) cand.workExperience = work.map((w) => ({ id: uid("wexp"), company: w.company ?? "", designation: w.designation ?? "", startDate: w.startDate ?? "", endDate: w.current ? null : w.endDate, currentlyWorking: w.current }));
    }
    if (cv && !cand.education?.length) {
        const edu = cv.education.filter((e) => e.degree).slice(0, 8);
        if (edu.length) cand.education = edu.map((e) => ({ id: uid("edu"), degree: e.degree!, fieldOfStudy: "", institution: e.institution ?? "", endYear: e.year ?? undefined }));
    }
    if (resume) {
        const fileId = `file-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
        storedFiles.push({ id: fileId, orgId: job.orgId, name: resume.name, mimeType: resume.mimeType, size: resume.size, dataBase64: resume.data, ownerUserId: owner.id, purpose: "resume", createdAt: now });
        const version = Math.max(0, ...(cand.documents ?? []).filter((d) => d.type === "RESUME").map((d) => d.version)) + 1;
        cand.documents = [{ id: uid("cdoc"), name: resume.name, type: "RESUME", fileUrl: fileUrl(fileId), fileSizeKb: Math.ceil(resume.size / 1024), version, uploadedBy: "Candidate (apply page)", uploadDate: now, verified: false }, ...(cand.documents ?? [])];
        if (!cand.resumeUrl) cand.resumeUrl = fileUrl(fileId);
    }

    // One application per person per opening, whatever became of the first one
    const before = applications.find((a) => a.orgId === job.orgId && a.candidateId === cand.id && a.jobId === job.id);
    if (before) {
        addNotification({ orgId: job.orgId, userId: before.recruiterId, title: "Candidate applied again", message: `${cand.name} filled the form again for ${job.title}${resume ? " and sent a new resume" : ""}.`, link });
        audit("APPLICATION_REPEATED", "Application", before.id, `${cand.name} applied again for ${job.title}`);
        return done;
    }

    const answers = [
        `Applied through the ${viaLabel}${isNew ? "" : " (was already in the database)"}.`,
        ...(isNew ? [] : [`Details given: ${[name, phone, email, given.currentDesignation, given.currentCompany, given.location, `${nums.totalExperienceYears} yrs`,
            nums.currentCtcLpa !== null && `current ${nums.currentCtcLpa} LPA`, nums.expectedCtcLpa !== null && `expected ${nums.expectedCtcLpa} LPA`, nums.noticePeriodDays !== null && `notice ${nums.noticePeriodDays} days`].filter(Boolean).join(" · ")}`]),
        ...(given.message ? [`Message: ${given.message}`] : []),
    ].join("\n");
    const app: Application = {
        id: nextIds.application(), orgId: job.orgId, candidateId: cand.id, jobId: job.id, stage: "SOURCED", recruiterId: owner.id, fitScore: fitScore(cand, job),
        screeningNotes: answers, rejectionReason: null, expectedJoinDate: null, actualJoinDate: null, appliedVia: via, createdAt: now, updatedAt: now,
    };
    applications.push(app);
    syncReferralFromApplication(app, owner);
    audit("CANDIDATE_APPLIED", "Application", app.id, `${cand.name} applied for ${job.title} through the ${viaLabel}`);
    addNotification({ orgId: job.orgId, userId: owner.id, title: "New application", message: `${cand.name} applied for ${job.title} through the ${viaLabel} (${app.fitScore}% match).`, link });
    return done;
}
