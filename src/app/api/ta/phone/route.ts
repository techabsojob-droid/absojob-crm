import { existsSync } from "fs";
import { join } from "path";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { callActivities, candidates, externalCalls, tasks, addAudit, nextIds } from "@/lib/mock/data";
import { bad, body } from "@/lib/mock/fin/http";
import { EXTERNAL_SOURCES, istDay, lastTen, pick, text } from "@/lib/calls";
import { PHONE_ROLES, QUICK_RESULTS, applyQuickResult, newPairingCode, phoneInbox, phoneQueue, phoneState, wipePhoneData } from "@/lib/mock/phone-sync";
import type { ExternalCallLog } from "@/lib/types";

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

// GET: my connected phones, and the calls from the phone that need a word from me
//   queue: calls with people the CRM knows (logged by themselves) that need the result
//   inbox: new numbers, to name and log in one go
export async function GET() {
    const auth = await requireRole(...PHONE_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const st = phoneState(me);
    return NextResponse.json({
        devices: st.devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSyncAt: d.lastSyncAt })),
        skipSavedContacts: st.skipSavedContacts !== false,
        queue: phoneQueue(me),
        inbox: phoneInbox(me),
        apkUrl: apkUrl(),
        serverUrl: process.env.NEXT_PUBLIC_APP_URL || null,
    });
}

/*
 * POST
 *   { action: "code" }                                   a new 6-digit code to type into the app
 *   { action: "quick", kind, id, result, note? }          one tap on a known call (kind: candidate | outside)
 *   { action: "new", inboxId, name, source, result, note? }  log a new number from the list as an outside contact
 *   { action: "ignore", id | phone }                      drop a call (or every call with that number) from the list
 *   { action: "settings", skipSavedContacts }
 *   { action: "wipe" }                                    delete everything the phone sent that I haven't worked on
 */
export async function POST(request: Request) {
    const auth = await requireRole(...PHONE_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const b = await body(request);
    const st = phoneState(me);

    if (b.action === "code") return NextResponse.json(newPairingCode(me));

    if (b.action === "quick") {
        const result = pick([...QUICK_RESULTS], b.result);
        if (!result) return bad("Choose what happened on the call");
        const note = text(b.note, 1000);
        if (b.kind === "candidate") {
            const call = callActivities.find((c) => c.id === b.id && c.recruiterId === me.id && c.fromPhone);
            if (!call) return bad("Call not found", 404);
            const cand = candidates.find((c) => c.id === call.candidateId);
            applyQuickResult(me, call, result, note, { title: `Call back ${cand?.name ?? "candidate"}`, relatedType: "CANDIDATE", relatedId: call.candidateId });
            // A real conversation takes care of reminders to call this candidate that are due
            if (call.callStatus === "CONNECTED") {
                const today = istDay(new Date().toISOString());
                for (const t of tasks.filter((t) => t.orgId === me.orgId && t.type === "FOLLOW_UP" && !t.completed && t.relatedType === "CANDIDATE" && t.relatedId === call.candidateId && t.assignedToId === me.id && t.id !== call.followUpTaskId && (!t.dueDate || t.dueDate <= today))) {
                    t.completed = true; t.status = "DONE"; t.completedAt = new Date().toISOString();
                }
            }
            addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "CANDIDATE_CALLED", entity: "Candidate", entityId: call.candidateId, detail: `Call from phone updated: ${call.remarks}` });
            return NextResponse.json({ ok: true });
        }
        if (b.kind === "outside") {
            const call = externalCalls.find((c) => c.id === b.id && c.recruiterId === me.id && c.fromPhone);
            if (!call) return bad("Call not found", 404);
            applyQuickResult(me, call, result, note, { title: `Call back ${call.personName} (${call.phone})`, relatedType: null, relatedId: call.id });
            return NextResponse.json({ ok: true });
        }
        return bad("Unknown call");
    }

    if (b.action === "new") {
        const item = st.inbox.find((i) => i.id === b.inboxId);
        if (!item) return bad("This call is no longer in your list", 404);
        const result = pick([...QUICK_RESULTS], b.result);
        if (!result) return bad("Choose what happened on the call");
        const name = text(b.name, 120);
        if (!name) return bad("Type the person's name");
        const source = pick(EXTERNAL_SOURCES, b.source) ?? "OTHER";
        const now = new Date().toISOString();
        const row: ExternalCallLog = {
            id: nextIds.externalCall(), orgId: me.orgId, recruiterId: me.id, personName: name, phone: item.phone, email: null,
            source, sourceDetail: null, currentCompany: null, currentDesignation: null, totalExperienceYears: null, skills: [], jobId: null,
            calledAt: item.calledAt, durationMins: item.durationSecs ? Math.max(1, Math.round(item.durationSecs / 60)) : null,
            callType: item.direction === "OUTGOING" ? "OUTGOING" : "INCOMING", callStatus: "NOT_ANSWERED", purpose: "INITIAL_SCREENING",
            remarks: "", fromPhone: true, phoneCallKey: item.key, followUpTaskId: null, convertedCandidateId: null, convertedAt: null, createdAt: now,
        };
        applyQuickResult(me, row, result, text(b.note, 1000), { title: `Call back ${name} (${item.phone})`, relatedType: null, relatedId: row.id });
        externalCalls.push(row);
        // Every call with this number leaves the list (later calls get logged on this person by themselves)
        const p10 = lastTen(item.phone);
        st.inbox = st.inbox.filter((i) => lastTen(i.phone) !== p10);
        addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "EXTERNAL_CALL_LOGGED", entity: "ExternalCall", entityId: row.id, detail: `Call from phone with ${name} (${source.toLowerCase()}): ${row.remarks}` });
        return NextResponse.json({ ok: true, id: row.id });
    }

    if (b.action === "ignore") {
        const p10 = b.phone ? lastTen(String(b.phone)) : "";
        const before = st.inbox.length;
        st.inbox = st.inbox.filter((i) => (p10 ? lastTen(i.phone) !== p10 : i.id !== b.id));
        return NextResponse.json({ ok: true, removed: before - st.inbox.length });
    }

    if (b.action === "settings") {
        st.skipSavedContacts = b.skipSavedContacts !== false;
        return NextResponse.json({ ok: true, skipSavedContacts: st.skipSavedContacts });
    }

    if (b.action === "wipe") return NextResponse.json({ ok: true, ...wipePhoneData(me) });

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
