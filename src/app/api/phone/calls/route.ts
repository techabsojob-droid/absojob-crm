import { NextResponse } from "next/server";
import { dbErrorResponse, syncRequest } from "@/lib/db/request";
import { bad, body } from "@/lib/mock/fin/http";
import { maintenanceBlocks } from "@/lib/security";
import { deviceFromRequest, ingestPhoneCalls, parsePhoneCalls } from "@/lib/mock/phone-sync";

async function auth(request: Request) {
    try { await syncRequest(); } catch (e) { return { error: dbErrorResponse(e) }; }
    const d = deviceFromRequest(request);
    if (!d) return { error: bad("This phone is not connected any more. Connect it again from the CRM (Calls → Connect phone).", 401) };
    if (maintenanceBlocks(d.user)) return { error: bad("The CRM is in maintenance mode. Calls will be sent later.", 503) };
    return d;
}

// GET (Bearer token): who this phone belongs to and from when it should send calls
export async function GET(request: Request) {
    const a = await auth(request);
    if ("error" in a) return a.error;
    return NextResponse.json({ user: { name: a.user.name, email: a.user.email }, device: a.device.name, since: a.device.lastCallAt, lastSyncAt: a.device.lastSyncAt });
}

// POST { calls: [{ number, name, type, date (ms), duration (secs) }] } (Bearer token): saves the phone's new calls
export async function POST(request: Request) {
    const a = await auth(request);
    if ("error" in a) return a.error;
    const b = await body(request);
    const calls = parsePhoneCalls(b.calls);
    const r = ingestPhoneCalls(a.user, a.device, calls);
    return NextResponse.json({ ok: true, ...r, since: a.device.lastCallAt });
}
