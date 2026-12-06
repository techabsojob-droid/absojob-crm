import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { addAudit, users } from "@/lib/mock/data";
import { bad, body } from "@/lib/mock/fin/http";
import { emailConfigured, senderAddress, verifyPersonalSender } from "@/lib/mailer";
import { sealSecret } from "@/lib/totp";
import { tooMany } from "@/lib/throttle";

// The signed-in user's own Gmail, used when they send trackers and candidate emails.
// The App Password is stored encrypted and never sent back to the browser.

const ROLES = ["SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER", "HR_ADMIN", "FINANCE_ADMIN"] as const;
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

async function me() {
    const auth = await requireRole(...ROLES);
    if ("error" in auth) return { error: auth.error };
    const user = users.find((u) => u.id === auth.user.id);
    return user ? { user } : { error: bad("User not found", 404) };
}

export async function GET() {
    const r = await me();
    if ("error" in r) return r.error;
    const u = r.user;
    return NextResponse.json({
        address: u.mailPassEnc ? u.mailAddress ?? null : null,
        verifiedAt: u.mailPassEnc ? u.mailVerifiedAt ?? null : null,
        // What is used when the user has not connected their own Gmail
        shared: emailConfigured() ? senderAddress() : null,
    });
}

// POST { address, appPassword } — checks the login with Gmail, then saves it
export async function POST(request: Request) {
    const r = await me();
    if ("error" in r) return r.error;
    const u = r.user;
    if (tooMany(request, `mail-verify:${u.id}`, 10)) return bad("Too many tries. Wait 10 minutes and try again.", 429);
    const b = await body(request);
    const address = String(b.address ?? "").trim().toLowerCase();
    const pass = String(b.appPassword ?? "").replace(/\s+/g, "");
    if (!EMAIL_RE.test(address)) return bad("Enter your Gmail address");
    if (!/^[a-z]{16}$/i.test(pass)) return bad("The App Password is 16 letters (Google shows it in four groups of four)");
    const check = await verifyPersonalSender(address, pass);
    if (!check.ok) return bad(check.error, 400);
    u.mailAddress = address;
    u.mailPassEnc = sealSecret(pass);
    u.mailVerifiedAt = new Date().toISOString();
    addAudit({ orgId: u.orgId, actorUserId: u.id, actorRole: u.role, action: "MAIL_ACCOUNT_CONNECTED", entity: "User", entityId: u.id, detail: `${u.name} connected ${address} for sending email` });
    return NextResponse.json({ address, verifiedAt: u.mailVerifiedAt });
}

export async function DELETE() {
    const r = await me();
    if ("error" in r) return r.error;
    const u = r.user;
    const was = u.mailAddress;
    u.mailAddress = null;
    u.mailPassEnc = null;
    u.mailVerifiedAt = null;
    addAudit({ orgId: u.orgId, actorUserId: u.id, actorRole: u.role, action: "MAIL_ACCOUNT_REMOVED", entity: "User", entityId: u.id, detail: `${u.name} disconnected ${was ?? "their email"}` });
    return NextResponse.json({ ok: true });
}
