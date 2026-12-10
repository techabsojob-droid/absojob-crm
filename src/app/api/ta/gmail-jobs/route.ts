import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { bad } from "@/lib/mock/fin/http";
import { tooMany } from "@/lib/throttle";
import { DEFAULT_JOB_QUERY, listJobEmails } from "@/lib/gmail-jobs/imap";
import { gmailErrorResponse, importedJobs, senderOrError } from "@/lib/gmail-jobs/server";

export const runtime = "nodejs";

// GET ?q=<Gmail search> — recent job emails in the signed-in person's own Gmail (read-only).
// Each is marked with the job already created from it, if any.
export async function GET(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const s = senderOrError(me);
    if ("error" in s) return s.error;
    if (tooMany(request, `gmail-list:${me.id}`, 40)) return bad("Too many Gmail searches. Wait a few minutes and try again.", 429);

    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 300);
    try {
        const list = await listJobEmails(s.sender, q, 25);
        const done = importedJobs(me.orgId);
        return NextResponse.json({
            account: s.sender.address,
            query: q || DEFAULT_JOB_QUERY,
            emails: list.map((m) => ({ ...m, importedJob: done.get(m.messageId) ?? null })),
        });
    } catch (e) {
        return gmailErrorResponse(e);
    }
}
