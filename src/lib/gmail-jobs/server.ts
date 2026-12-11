// ─── Shared bits of the Gmail job import APIs (server only) ──
import { NextResponse } from "next/server";
import { clients, jobs, users } from "@/lib/mock/data";
import { canCreateForClient } from "@/lib/mock/pipeline";
import { personalSender, type PersonalSender } from "@/lib/mailer";
import type { User } from "@/lib/types";
import { clientDomains, type ClientForMatch } from "./parse";
import { GmailReadError, jobQuery } from "./imap";

/** The signed-in person's connected Gmail, or a response explaining how to connect it. */
export function senderOrError(me: User): { sender: PersonalSender } | { error: Response } {
    const record = users.find((u) => u.id === me.id);
    const sender = personalSender(record);
    if (!sender) {
        return { error: NextResponse.json({ error: "Connect your Gmail first (address + App Password).", code: "GMAIL_NOT_CONNECTED" }, { status: 409 }) };
    }
    return { sender };
}

/** Clients this person may raise a job for, with the email domains that identify them. */
export function matchableClients(me: User): ClientForMatch[] {
    const orgJobs = jobs.filter((j) => j.orgId === me.orgId);
    return clients
        .filter((c) => c.orgId === me.orgId && c.status !== "CHURNED" && canCreateForClient(me, c.id))
        .map((c) => ({
            id: c.id,
            name: c.companyName,
            domains: clientDomains([c.contactEmail, ...(c.billing?.billingEmails ?? []), ...orgJobs.filter((j) => j.clientId === c.id).map((j) => j.clientContactEmail)], c.website),
        }));
}

/** Jobs already created from an email, by its Message-ID, and by Message-ID + part for emails listing several jobs. */
export function importedJobs(orgId: string): Map<string, { id: string; requisitionCode: string | null; title: string }> {
    const out = new Map<string, { id: string; requisitionCode: string | null; title: string }>();
    for (const j of jobs) {
        if (j.orgId !== orgId || !j.sourceEmail?.messageId) continue;
        const row = { id: j.id, requisitionCode: j.requisitionCode ?? null, title: j.title };
        out.set(j.sourceEmail.messageId, row);
        if (j.sourceEmail.part) out.set(partKey(j.sourceEmail.messageId, j.sourceEmail.part), row);
    }
    return out;
}

export const partKey = (messageId: string, part: string) => `${messageId}::${part}`;

export function gmailErrorResponse(e: unknown): Response {
    if (e instanceof GmailReadError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("Gmail job import failed:", e);
    return NextResponse.json({ error: "Could not read your Gmail right now. Try again in a minute." }, { status: 502 });
}

/** The default job-mail search for this person: also everything from known clients and from people whose mail became a job before. */
export function jobQueryFor(me: User): string {
    const domains = matchableClients(me).flatMap((c) => c.domains);
    const senders = jobs.filter((j) => j.orgId === me.orgId && j.sourceEmail?.from).map((j) => /<([^>]+)>/.exec(j.sourceEmail!.from)?.[1] ?? j.sourceEmail!.from)
        .filter((a) => a.includes("@"));
    return jobQuery([...domains, ...senders]);
}
