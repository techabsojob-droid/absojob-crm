import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { bad } from "@/lib/mock/fin/http";
import { tooMany } from "@/lib/throttle";
import { gmailErrorResponse, senderOrError } from "@/lib/gmail-jobs/server";
import { readEmailJobs } from "@/lib/gmail-jobs/read";
import { createRequisition } from "@/lib/requisition-server";
import { EMPTY_QUICK, quickToForm } from "@/components/ta/requisition/quick-values";
import { withLocations } from "@/components/ta/requisition/location-fields";

export const runtime = "nodejs";
// Reading an email with AI (and creating several jobs) can take a while
export const maxDuration = 120;

type Result = {
    job: number; title: string | null; location: string | null;
    status: "created" | "already_imported" | "possible_duplicate" | "needs_fixing" | "failed";
    id?: string; requisitionCode?: string | null; jobStatus?: string; error?: string; fieldErrors?: Record<string, string>;
};

// POST { intent?: "submit" | "draft", jobs?: number[] (1-based; default all), clientId?, allowDuplicate? }
// Reads one Gmail job email (AI reading is cached, so this costs no tokens after the first time)
// and creates its job(s) exactly as Create Job › Import from Gmail would. Used by the assistant.
// Jobs already created from this email are skipped; a possible duplicate is reported, not created,
// unless allowDuplicate is set.
export async function POST(request: Request, { params }: { params: Promise<{ uid: string }> }) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const uid = Number((await params).uid);
    if (!Number.isInteger(uid) || uid <= 0) return bad("Invalid email");
    const s = senderOrError(me);
    if ("error" in s) return s.error;
    if (tooMany(request, `gmail-create:${me.id}`, 30)) return bad("Too many jobs created from email. Wait a few minutes and try again.", 429);

    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const intent = b.intent === "draft" ? "draft" : "submit";
    try {
        const r = await readEmailJobs(me, s.sender, uid);
        const clientId = (typeof b.clientId === "string" && b.clientId) || r.values.clientId || null;
        if (!clientId) {
            return NextResponse.json({
                error: `The client in this email isn't recognised${r.clientNameMentioned ? ` ("${r.clientNameMentioned}")` : ""}. Send clientId (from ta/requisition-options), or add the client first.`,
                jobs: r.jobs.map((j, i) => ({ job: i + 1, title: j.values.title ?? null })),
            }, { status: 422 });
        }
        const wanted = Array.isArray(b.jobs) && b.jobs.length
            ? new Set(b.jobs.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= r.jobs.length))
            : new Set(r.jobs.map((_, i) => i + 1));

        const results: Result[] = [];
        for (const [i, j] of r.jobs.entries()) {
            if (!wanted.has(i + 1)) continue;
            const base = { job: i + 1, title: j.values.title ?? null, location: j.values.locationCityName ?? null };
            if (j.importedJob) {
                results.push({ ...base, status: "already_imported", id: j.importedJob.id, requisitionCode: j.importedJob.requisitionCode });
                continue;
            }
            const form = { ...quickToForm({ ...EMPTY_QUICK, ...j.values }), ...j.extra, clientId };
            const res = await createRequisition(me, {
                intent, allowDuplicate: b.allowDuplicate === true, ...withLocations(form),
                sourceEmail: { ...r.sourceEmail, part: j.part, partLabel: j.partLabel },
            });
            const d = await res.json().catch(() => ({}));
            if (res.ok) results.push({ ...base, status: "created", id: d.id, requisitionCode: d.requisitionCode ?? null, jobStatus: d.status });
            else if (res.status === 409) results.push({ ...base, status: "possible_duplicate", error: d.error });
            else if (res.status === 422 && d.fieldErrors) results.push({ ...base, status: "needs_fixing", error: d.error, fieldErrors: d.fieldErrors });
            else results.push({ ...base, status: "failed", error: d.error ?? `HTTP ${res.status}` });
        }
        return NextResponse.json({
            email: r.sourceEmail.subject, readBy: r.readBy, clientId, intent,
            created: results.filter((x) => x.status === "created").length,
            results,
        });
    } catch (e) {
        return gmailErrorResponse(e);
    }
}
