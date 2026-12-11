import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { bad } from "@/lib/mock/fin/http";
import { users } from "@/lib/mock/data";
import { personalSender } from "@/lib/mailer";
import { listJobEmails, type JobEmailSummary } from "@/lib/gmail-jobs/imap";
import { importedJobs, jobQueryFor } from "@/lib/gmail-jobs/server";
import { cacheGet, cacheSet } from "@/lib/assistant/cache";

export const runtime = "nodejs";

// New job emails in the signed-in manager's Gmail, for the "Create Job" counter and the toast.
// Only the Gmail list is read (subject, sender, date): no email is opened and no AI is used.
//  GET  → { connected, count, pending: [...], fresh: [...] }  (fresh = not announced before)
//  POST { dismiss: messageId } | { dismissAll: true }  → "not a job": stops counting it
// "Pending" = a job-like email that arrived after watching started (a day before the first check),
// with no job created from it yet and not dismissed.

interface WatchState { since: string; notified: string[]; dismissed: string[] }
const STATE_TTL = 365 * 24 * 3600;
const LIST_CACHE_MS = 90_000; // Gmail is asked at most this often per person, however many tabs poll
const MAX_IDS = 300;

const recent = new Map<string, { at: number; list: JobEmailSummary[] }>();
const stateKey = (userId: string) => `gmail-watch:${userId}`;

async function loadState(userId: string): Promise<{ st: WatchState; saved: boolean }> {
    const st = await cacheGet<WatchState>(stateKey(userId));
    return st ? { st, saved: true } : { st: { since: new Date(Date.now() - 24 * 3600_000).toISOString(), notified: [], dismissed: [] }, saved: false };
}
const saveState = (userId: string, st: WatchState) => cacheSet(stateKey(userId), `gmail-watch:${userId}`, {
    since: st.since, notified: st.notified.slice(-MAX_IDS), dismissed: st.dismissed.slice(-MAX_IDS),
}, STATE_TTL);

async function auth() {
    const a = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in a) return a;
    return { me: a.user, sender: personalSender(users.find((u) => u.id === a.user.id)) };
}

export async function GET(request: Request) {
    const a = await auth();
    if ("error" in a) return a.error;
    const { me, sender } = a;
    if (!sender) return NextResponse.json({ connected: false, count: 0, pending: [], fresh: [] });

    const force = new URL(request.url).searchParams.get("force") === "1";
    let hit = recent.get(me.id);
    if (!hit || Date.now() - hit.at > (force ? 10_000 : LIST_CACHE_MS)) {
        try {
            hit = { at: Date.now(), list: await listJobEmails(sender, jobQueryFor(me), 30) };
            recent.set(me.id, hit);
        } catch (e) {
            // A failed check keeps the last known list; the counter never breaks a page
            if (!hit) return NextResponse.json({ connected: true, count: 0, pending: [], fresh: [], error: (e as Error).message });
        }
    }

    const { st, saved } = await loadState(me.id);
    const done = importedJobs(me.orgId);
    const dismissed = new Set(st.dismissed);
    const pending = hit.list
        .filter((m) => (m.date ?? "") >= st.since && !done.has(m.messageId) && !dismissed.has(m.messageId))
        .map((m) => ({ uid: m.uid, messageId: m.messageId, subject: m.subject, fromName: m.fromName, fromAddress: m.fromAddress, date: m.date }));
    const announced = new Set(st.notified);
    const fresh = pending.filter((m) => !announced.has(m.messageId));
    if (fresh.length || !saved) {
        st.notified.push(...fresh.map((m) => m.messageId));
        await saveState(me.id, st);
    }
    return NextResponse.json({ connected: true, account: sender.address, checkedAt: new Date(hit.at).toISOString(), count: pending.length, pending, fresh });
}

export async function POST(request: Request) {
    const a = await auth();
    if ("error" in a) return a.error;
    const { me } = a;
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { st } = await loadState(me.id);
    if (b.dismissAll === true) {
        // Everything so far is handled: count only emails arriving from now on
        st.since = new Date().toISOString();
    } else if (typeof b.dismiss === "string" && b.dismiss.length <= 500) {
        if (!st.dismissed.includes(b.dismiss)) st.dismissed.push(b.dismiss);
    } else {
        return bad("Send dismiss (an email's messageId) or dismissAll");
    }
    await saveState(me.id, st);
    return NextResponse.json({ ok: true });
}
