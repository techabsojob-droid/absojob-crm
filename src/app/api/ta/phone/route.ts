import { existsSync } from "fs";
import { join } from "path";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { callActivities, externalCalls, addAudit } from "@/lib/mock/data";
import { bad, body } from "@/lib/mock/fin/http";
import { lastTen } from "@/lib/calls";
import { PHONE_ROLES, newPairingCode, phoneInbox, phoneState } from "@/lib/mock/phone-sync";

/**
 * Where the Android app can be downloaded: NEXT_PUBLIC_CALLS_APK_URL (a full https link, or a path under public/),
 * else public/downloads/absojob-calls.apk. A local file that isn't there yet gives null, so the page says so instead of a 404.
 */
function apkUrl(): string | null {
    const raw = (process.env.NEXT_PUBLIC_CALLS_APK_URL || "/downloads/absojob-calls.apk").trim();
    if (/^https?:\/\//i.test(raw)) return raw;
    // "public/downloads/x.apk", "downloads/x.apk" and "/downloads/x.apk" all mean the same file
    const path = "/" + raw.replace(/^\/+/, "").replace(/^public\//, "");
    if (path.includes("..")) return null;
    return existsSync(join(process.cwd(), "public", path)) ? path : null;
}

// GET: my connected phones, calls from the phone that need a decision, and calls logged by themselves that still need feedback
export async function GET() {
    const auth = await requireRole(...PHONE_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const st = phoneState(me);
    const pending = [
        ...callActivities.filter((c) => c.recruiterId === me.id && c.fromPhone && c.feedbackPending).map((c) => ({ id: c.id, kind: "candidate" as const, personId: c.candidateId, calledAt: c.calledAt })),
        ...externalCalls.filter((c) => c.recruiterId === me.id && c.fromPhone && c.feedbackPending).map((c) => ({ id: c.id, kind: "outside" as const, personId: null, calledAt: c.calledAt })),
    ];
    return NextResponse.json({
        devices: st.devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSyncAt: d.lastSyncAt })),
        pairing: st.pairing && Date.parse(st.pairing.expiresAt) > Date.now() ? { expiresAt: st.pairing.expiresAt } : null,
        inbox: phoneInbox(me),
        feedbackPending: pending.length,
        apkUrl: apkUrl(),
        serverUrl: process.env.NEXT_PUBLIC_APP_URL || null,
    });
}

// POST { action: "code" }                → a new 6-digit code to type into the app
//      { action: "ignore", id | phone }  → drop a call (or every call with that number) from my list
export async function POST(request: Request) {
    const auth = await requireRole(...PHONE_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const st = phoneState(me);
    if (b.action === "code") return NextResponse.json(newPairingCode(me));
    if (b.action === "ignore") {
        const p10 = b.phone ? lastTen(String(b.phone)) : "";
        const before = st.inbox.length;
        st.inbox = st.inbox.filter((i) => (p10 ? lastTen(i.phone) !== p10 : i.id !== b.id));
        return NextResponse.json({ ok: true, removed: before - st.inbox.length });
    }
    return bad("Unknown action");
}

// DELETE ?deviceId= : disconnects a phone (its token stops working at once)
export async function DELETE(request: Request) {
    const auth = await requireRole(...PHONE_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const id = new URL(request.url).searchParams.get("deviceId");
    const st = phoneState(me);
    const d = st.devices.find((x) => x.id === id);
    if (!d) return bad("Phone not found", 404);
    st.devices = st.devices.filter((x) => x.id !== id);
    addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "PHONE_DISCONNECTED", entity: "User", entityId: me.id, detail: `Disconnected the phone "${d.name}"` });
    return NextResponse.json({ ok: true });
}
