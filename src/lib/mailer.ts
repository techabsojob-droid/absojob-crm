// ─── Email delivery (server only) ──
// Two ways to send, picked from the server's environment:
//  • SMTP (e.g. a Gmail account with an App Password): SMTP_USER + SMTP_PASS
//    (+ SMTP_HOST / SMTP_PORT for anything other than Gmail)
//  • Resend: RESEND_API_KEY (+ MAIL_FROM on a verified domain)
// With neither set, emails are only logged in Finance › Outbox.
// A user can also connect their own Gmail (address + App Password); emails they send from
// trackers and candidate messages then go from that account (see personalSender).

import { openSecret } from "@/lib/totp";
import type { User } from "@/lib/types";

export interface OutgoingMail {
    to: string[];
    cc?: string[];
    replyTo?: string;
    subject: string;
    html: string;
    attachments?: { filename: string; content: string }[]; // content = base64
}

/** One person's own mailbox, for emails they send themselves. */
export interface PersonalSender { name: string; address: string; pass: string }

export function personalSender(u: Pick<User, "name" | "mailAddress" | "mailPassEnc"> | null | undefined): PersonalSender | null {
    const pass = u?.mailAddress ? openSecret(u.mailPassEnc) : null;
    return pass ? { name: u!.name, address: u!.mailAddress!, pass } : null;
}

/** Gmail and Google Workspace accounts both send through smtp.gmail.com. */
function smtpTransport(user: string, pass: string) {
    return import("nodemailer").then(({ default: nodemailer }) => {
        const port = Number(process.env.SMTP_PORT) || 465;
        return nodemailer.createTransport({
            host: process.env.SMTP_HOST || "smtp.gmail.com",
            port, secure: port === 465,
            // Google shows App Passwords in groups of four; the spaces are not part of it
            auth: { user, pass: pass.replace(/\s+/g, "") },
            connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000,
        });
    });
}

function explain(e: unknown) {
    const text = String((e as Error)?.message ?? e);
    // The usual Gmail mistake: the normal password instead of an App Password
    if (/535|Username and Password not accepted|Invalid login|BadCredentials/i.test(text)) return "Gmail did not accept the login. Use a Google App Password (16 letters), not the normal Gmail password.";
    if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET/i.test(text)) return "Could not reach Gmail. Check the internet connection and try again.";
    return text.slice(0, 300);
}

/** Logs in to the mailbox without sending anything, to check the App Password. */
export async function verifyPersonalSender(address: string, pass: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        await (await smtpTransport(address, pass)).verify();
        return { ok: true };
    } catch (e) {
        return { ok: false, error: explain(e) };
    }
}

export type EmailProvider = "smtp" | "resend";

export function emailProvider(): EmailProvider | null {
    if (process.env.SMTP_USER && process.env.SMTP_PASS) return "smtp";
    if (process.env.RESEND_API_KEY) return "resend";
    return null;
}

export const emailConfigured = () => emailProvider() !== null;

/** Who the email shows as sent from. Gmail always sends as the signed-in account. */
export function senderAddress() {
    if (emailProvider() === "smtp") return process.env.MAIL_FROM || `AbsoJob <${process.env.SMTP_USER}>`;
    return process.env.MAIL_FROM || "AbsoJob <notifications@absojob.com>";
}

export async function deliver(msg: OutgoingMail, own?: PersonalSender | null): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
    if (own) {
        try {
            const info = await (await smtpTransport(own.address, own.pass)).sendMail({
                // Replies come back to the same mailbox, where the sent copy is too
                from: { name: own.name, address: own.address }, to: msg.to, cc: msg.cc?.length ? msg.cc : undefined,
                subject: msg.subject, html: msg.html,
                attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: a.content, encoding: "base64" })),
            });
            return { ok: true, id: info.messageId ?? null };
        } catch (e) {
            return { ok: false, error: `${own.address}: ${explain(e)}` };
        }
    }
    const provider = emailProvider();
    if (!provider) return { ok: false, error: "Email sending is not set up" };
    try {
        if (provider === "smtp") {
            const user = process.env.SMTP_USER!;
            const transport = await smtpTransport(user, process.env.SMTP_PASS!);
            const info = await transport.sendMail({
                from: senderAddress(), to: msg.to, cc: msg.cc?.length ? msg.cc : undefined, replyTo: msg.replyTo,
                subject: msg.subject, html: msg.html,
                attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: a.content, encoding: "base64" })),
            });
            return { ok: true, id: info.messageId ?? null };
        }
        const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from: senderAddress(), to: msg.to, subject: msg.subject, html: msg.html, ...(msg.cc?.length ? { cc: msg.cc } : {}), ...(msg.replyTo ? { reply_to: msg.replyTo } : {}), ...(msg.attachments?.length ? { attachments: msg.attachments } : {}) }),
        });
        const body = (await r.json().catch(() => ({}))) as { id?: string };
        return r.ok ? { ok: true, id: body.id ?? null } : { ok: false, error: JSON.stringify(body).slice(0, 300) };
    } catch (e) {
        return { ok: false, error: explain(e) };
    }
}
