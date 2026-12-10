import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { bad } from "@/lib/mock/fin/http";
import { tooMany } from "@/lib/throttle";
import { gmailErrorResponse, senderOrError } from "@/lib/gmail-jobs/server";
import { readEmailJobs } from "@/lib/gmail-jobs/read";

export const runtime = "nodejs";
// Reading an email with AI (and creating several jobs) can take a while
export const maxDuration = 120;

// GET — reads one email and returns Quick Create fields filled from it, plus the email's
// details to save on the job (so the same email isn't imported twice).
// With an OpenAI key the AI reads it (title worked out even when unlabelled, full-form
// fields too); the rule-based parser fills anything the AI left out, and is used alone
// when there is no key or the AI call fails.
export async function GET(request: Request, { params }: { params: Promise<{ uid: string }> }) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const uid = Number((await params).uid);
    if (!Number.isInteger(uid) || uid <= 0) return bad("Invalid email");
    const s = senderOrError(me);
    if ("error" in s) return s.error;
    if (tooMany(request, `gmail-read:${me.id}`, 60)) return bad("Too many emails opened. Wait a few minutes and try again.", 429);

    try {
        return NextResponse.json(await readEmailJobs(me, s.sender, uid));
    } catch (e) {
        return gmailErrorResponse(e);
    }
}
