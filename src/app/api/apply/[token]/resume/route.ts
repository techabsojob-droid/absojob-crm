import { NextResponse } from "next/server";
import { applyClosed, APPLY_RESUME_MAX, jobByToken } from "@/lib/mock/apply-link";
import { bad, body } from "@/lib/mock/fin/http";
import { dbErrorResponse, syncRequest } from "@/lib/db/request";
import { extractResumeText, parseResumeText, ResumeParseError } from "@/lib/resume/parse";
import { tooMany } from "@/lib/throttle";

export const runtime = "nodejs";

// POST (public) { mimeType, dataBase64 } → the applicant's own details read from their resume, to pre-fill the form.
// Nothing is stored here, and nothing from the candidate database is ever returned.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
    if (tooMany(request, "apply-resume", 40)) return bad("Too many uploads. Please fill in the form, or try again in a few minutes.", 429);
    try { await syncRequest(); } catch (e) { return dbErrorResponse(e); }
    const job = jobByToken((await params).token);
    if (!job || applyClosed(job)) return bad("This opening is not accepting applications", 404);

    const b = await body(request);
    const data = String(b.dataBase64 ?? "");
    if (!data) return bad("Choose a resume file");
    if ((data.length * 3) / 4 > APPLY_RESUME_MAX) return bad("Resume is larger than 3 MB");
    try {
        const { text } = await extractResumeText(Buffer.from(data, "base64"), String(b.mimeType ?? ""));
        const f = parseResumeText(text);
        return NextResponse.json({
            name: f.name, email: f.email, phone: f.phone, location: f.location, currentCompany: f.currentCompany, currentDesignation: f.currentDesignation,
            totalExperienceYears: f.totalExperienceYears, noticePeriodDays: f.noticePeriodDays, currentCtcLpa: f.currentCtcLpa, expectedCtcLpa: f.expectedCtcLpa, skills: f.skills,
        });
    } catch (e) {
        return bad(e instanceof ResumeParseError ? e.message : "Could not read this resume. It will still be attached; please fill in the details.", 422);
    }
}
