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

/** Gmail search used when the person doesn't type their own. */
export const DEFAULT_JOB_QUERY =
    'newer_than:30d (subject:(requirement OR hiring OR opening OR openings OR vacancy OR position OR positions OR "job description" OR JD OR urgent) OR "no. of positions" OR "job location")';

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
    return withMailbox(sender, async (client) => {
        const uids = await client.search({ gmraw: query.trim() || DEFAULT_JOB_QUERY }, { uid: true });
        if (!uids || !uids.length) return [];
        const pick = [...uids].sort((a, b) => b - a).slice(0, limit);
        const out: JobEmailSummary[] = [];
        for await (const m of client.fetch(pick.join(","), { uid: true, envelope: true, bodyStructure: true, internalDate: true }, { uid: true })) {
            const from = addr(m.envelope?.from);
            const parts = JSON.stringify(m.bodyStructure ?? {});
            out.push({
                uid: m.uid,
                messageId: m.envelope?.messageId ?? `uid-${m.uid}`,
                subject: m.envelope?.subject?.trim() || "(no subject)",
                fromName: from.name, fromAddress: from.address,
                date: iso(m.envelope?.date) ?? iso(m.internalDate),
                hasAttachments: /"disposition":"attachment"/i.test(parts),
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
