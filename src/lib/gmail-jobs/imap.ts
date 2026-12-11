// ─── Reading job emails from a person's own Gmail (server only) ──
// Uses the Gmail address + App Password the person already connected for sending
// (Daily Report / tracker › My email account). Gmail accepts the same App Password for IMAP.
// The mailbox is opened read-only: nothing is marked read, moved or deleted.

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { PersonalSender } from "@/lib/mailer";
import { extractResumeText, RESUME_MAX_BYTES, RESUME_TYPES } from "@/lib/resume/parse";
import { htmlToText } from "./parse";

export class GmailReadError extends Error {
    constructor(message: string, readonly status = 502) { super(message); }
}

// Job-like mail: subject or body words, plus anything from a known client or from someone whose mail
// already became a job. Plain Gmail syntax only (no nested OR groups), so Gmail reads it the same every time.
const JOB_SUBJECT = 'subject:(requirement OR requirements OR hiring OR opening OR openings OR vacancy OR vacancies OR position OR positions OR "job description" OR JD OR urgent OR mandate OR profiles OR profile OR candidates OR CV OR CVs OR resume OR recruitment OR role OR roles OR "walk-in" OR job OR jobs OR required OR manpower OR hire)';
const JOB_BODY = '"job description" OR "no. of positions" OR "no of positions" OR "number of positions" OR "no. of openings" OR "no of openings" OR "job location" OR "years of experience" OR "share profiles" OR "share suitable" OR "relevant profiles"';

export function jobQuery(senders: string[] = [], days = 30): string {
    const from = [...new Set(senders.map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z0-9.@_-]+\.[a-z]{2,}$/.test(x)))].slice(0, 40);
    const known = from.length ? ` OR from:(${from.join(" OR ")})` : "";
    return `newer_than:${days}d -in:drafts -in:chats -category:social (${JOB_SUBJECT} OR ${JOB_BODY}${known})`;
}
export const DEFAULT_JOB_QUERY = jobQuery();
/** Everything that came into the inbox lately (no promotions / social). Nothing is hidden for not "looking like" a job. */
export const inboxQuery = (days = 14) => `newer_than:${days}d in:inbox -category:promotions -category:social`;

export interface JobEmailSummary {
    uid: number;
    messageId: string;
    subject: string;
    fromName: string;
    fromAddress: string;
    date: string | null;
    hasAttachments?: boolean;
}

export interface JobEmailFull extends JobEmailSummary {
    text: string;
    attachmentText: string;
    attachmentNames: string[];
}

/** Opens the person's All Mail (or Inbox) read-only, runs `fn`, and always signs out. */
async function withMailbox<T>(sender: PersonalSender, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = new ImapFlow({
        host: "imap.gmail.com", port: 993, secure: true,
        // Google shows App Passwords in groups of four; the spaces are not part of it
        auth: { user: sender.address, pass: sender.pass.replace(/\s+/g, "") },
        logger: false, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 45000,
    });
    client.on("error", () => { /* surfaced through the awaited calls below */ });
    try {
        await client.connect();
    } catch (e) {
        const msg = String((e as { responseText?: string; message?: string }).responseText ?? (e as Error).message ?? "");
        if (/auth|credential|password|invalid/i.test(msg)) throw new GmailReadError("Gmail refused the App Password. Reconnect your Gmail in My email account and try again.", 401);
        throw new GmailReadError("Could not reach Gmail. Check the internet connection and try again.");
    }
    try {
        const boxes = await client.list();
        const path = boxes.find((b) => b.specialUse === "\\All")?.path ?? "INBOX";
        const lock = await client.getMailboxLock(path, { readOnly: true });
        try {
            return await fn(client);
        } finally {
            lock.release();
        }
    } finally {
        await client.logout().catch(() => client.close());
    }
}

const addr = (list?: { name?: string; address?: string }[]) => ({ name: list?.[0]?.name?.trim() || "", address: list?.[0]?.address?.toLowerCase() || "" });
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : typeof d === "string" && d ? new Date(d).toISOString() : null);

/** Newest matching emails first (at most `limit`). `query` uses Gmail's search syntax. */
export async function listJobEmails(sender: PersonalSender, query: string, limit = 25): Promise<JobEmailSummary[]> {
    return (await listMail(sender, [], query.trim() || DEFAULT_JOB_QUERY, limit)).map((m) => {
        const { jobLike, ...rest } = m;
        void jobLike;
        return rest;
    });
}

/**
 * The import list: the recent inbox AND the job search together, newest first, so a job mail is never missed
 * because its subject didn't match. Mails found by the job search are marked `jobLike`.
 * Mail only in Sent (sent by me, not received) is left out; mail I sent to myself stays.
 */
export async function listMail(sender: PersonalSender, plain: string[], job: string | null, limit = 40): Promise<(JobEmailSummary & { jobLike: boolean })[]> {
    return withMailbox(sender, async (client) => {
        const found = async (q: string) => ((await client.search({ gmraw: q }, { uid: true })) || []) as number[];
        const jobUids = new Set(job ? await found(job) : []);
        const all = new Set<number>(jobUids);
        for (const q of plain) for (const u of await found(q)) all.add(u);
        if (!all.size) return [];
        const pick = [...all].sort((a, b) => b - a).slice(0, limit);
        const out: (JobEmailSummary & { jobLike: boolean })[] = [];
        for await (const m of client.fetch(pick.join(","), { uid: true, envelope: true, bodyStructure: true, internalDate: true, labels: true }, { uid: true })) {
            const labels = m.labels ?? new Set<string>();
            if (labels.has("\\Sent") && !labels.has("\\Inbox")) continue;
            const from = addr(m.envelope?.from);
            const parts = JSON.stringify(m.bodyStructure ?? {});
            out.push({
                uid: m.uid,
                messageId: m.envelope?.messageId ?? `uid-${m.uid}`,
                subject: m.envelope?.subject?.trim() || "(no subject)",
                fromName: from.name, fromAddress: from.address,
                date: iso(m.envelope?.date) ?? iso(m.internalDate),
                hasAttachments: /"disposition":"attachment"/i.test(parts),
                jobLike: jobUids.has(m.uid),
            });
        }
        return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    });
}

/** One email in full: body text, plus the text of up to two PDF / Word attachments (a JD). */
export async function readJobEmail(sender: PersonalSender, uid: number): Promise<JobEmailFull> {
    return withMailbox(sender, async (client) => {
        const m = await client.fetchOne(String(uid), { uid: true, source: true, envelope: true }, { uid: true });
        if (!m || !m.source) throw new GmailReadError("That email is no longer in your Gmail.", 404);
        if (m.source.length > 25 * 1024 * 1024) throw new GmailReadError("That email is too large to read.", 413);
        const parsed = await simpleParser(m.source);
        // The HTML keeps one table row per line ("Location : Pune"), which the plain-text part often loses
        const html = typeof parsed.html === "string" ? htmlToText(parsed.html) : "";
        const text = (html || parsed.text?.trim() || "").slice(0, 50000);

        const docs = (parsed.attachments ?? []).filter((a) => a.contentType in RESUME_TYPES && a.size <= RESUME_MAX_BYTES).slice(0, 2);
        const texts: string[] = [];
        for (const a of docs) {
            try {
                const t = (await extractResumeText(a.content, a.contentType)).text.trim();
                if (t) texts.push(t.slice(0, 20000));
            } catch { /* an unreadable attachment is skipped; the email body still fills the form */ }
        }
        const from = addr(m.envelope?.from);
        return {
            uid,
            messageId: m.envelope?.messageId ?? parsed.messageId ?? `uid-${uid}`,
            subject: m.envelope?.subject?.trim() || parsed.subject?.trim() || "(no subject)",
            fromName: from.name, fromAddress: from.address,
            date: iso(m.envelope?.date) ?? iso(parsed.date),
            text,
            attachmentText: texts.join("\n\n"),
            attachmentNames: docs.map((a) => a.filename ?? "attachment"),
        };
    });
}
