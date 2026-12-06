import { NextResponse } from "next/server";
import { dbErrorResponse, syncRequest } from "@/lib/db/request";
import { bad, body } from "@/lib/mock/fin/http";
import { tooMany } from "@/lib/throttle";
import { pairDevice } from "@/lib/mock/phone-sync";

// POST { code, deviceName } from the Android app: exchanges the 6-digit code shown in the CRM
// (Calls → Connect phone) for this phone's own sync token. Signed out, so it is throttled per IP.
export async function POST(request: Request) {
    try { await syncRequest(); } catch (e) { return dbErrorResponse(e); }
    if (tooMany(request, "phone-pair", 10)) return bad("Too many tries. Wait 10 minutes and get a new code from the CRM.", 429);
    const b = await body(request);
    const r = pairDevice(String(b.code ?? ""), String(b.deviceName ?? ""));
    if (!r) return bad("That code is wrong or has expired. In the CRM open Calls → Connect phone for a new one.", 401);
    return NextResponse.json({ token: r.token, deviceId: r.device.id, user: { name: r.user.name, email: r.user.email }, since: r.device.lastCallAt });
}
