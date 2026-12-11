// ─── Phone call-log sync ────────────────────────────────────────
// A recruiter pairs the "AbsoJob Calls" Android app with their CRM login using a short code.
// The app then sends the phone's call log. Each call is matched by number:
//   candidate in the database   → logged on the candidate by itself (feedback can be added later)
//   earlier outside contact     → logged as an outside call by itself
//   colleague                   → dropped
//   client contact / unknown    → kept in the recruiter's private "From your phone" list to log or ignore
// Personal numbers nobody acts on are deleted after INBOX_DAYS.

import { createHash, randomBytes, randomInt } from "crypto";
import { nextTaskKey } from "@/lib/tasks";
import { applications, callActivities, candidates, clients, externalCalls, jobs, tasks, users, addAudit, nextIds } from "./data";
import { istDay, lastTen } from "@/lib/calls";
import type { CallActivity, CallGeo, CallStatus, ExternalCallLog, PhoneDevice, PhoneInboxItem, PhoneSyncState, User } from "@/lib/types";

export const PHONE_ROLES: User["role"][] = ["SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER"];
const PAIR_MINS = 10;
const INBOX_DAYS = 14;
const INBOX_MAX = 300;
const MAX_DEVICES = 3;
const CLOSED = ["REJECTED", "JOINED", "BACKED_OUT", "NOT_INTERESTED", "WITHDRAWN"];

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function phoneState(u: User): PhoneSyncState {
    u.phoneSync ??= { devices: [], pairing: null, inbox: [] };
    u.phoneSync.devices ??= [];
    u.phoneSync.inbox ??= [];
    return u.phoneSync;
}

/** A new 6-digit pairing code, valid for 10 minutes. Only its hash is kept. */
export function newPairingCode(u: User) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(Date.now() + PAIR_MINS * 60_000).toISOString();
    phoneState(u).pairing = { codeHash: sha(`${u.orgId}:${code}`), expiresAt };
    return { code, expiresAt };
}

/** Exchanges a pairing code for a device token (shown to the app once). */
export function pairDevice(code: string, deviceName: string) {
    const clean = code.replace(/\D/g, "");
    if (clean.length !== 6) return null;
    const now = Date.now();
    const u = users.find((x) => x.status === "ACTIVE" && PHONE_ROLES.includes(x.role) && x.phoneSync?.pairing
        && Date.parse(x.phoneSync.pairing.expiresAt) > now && x.phoneSync.pairing.codeHash === sha(`${x.orgId}:${clean}`));
    if (!u) return null;
    const st = phoneState(u);
    st.pairing = null;
    const token = randomBytes(32).toString("base64url");
    const device: PhoneDevice = {
        id: `dev-${randomBytes(4).toString("hex")}`, name: deviceName.trim().slice(0, 60) || "Android phone",
        tokenHash: sha(token), pairedAt: new Date().toISOString(), lastSyncAt: null,
        lastCallAt: new Date(now).toISOString(), // only calls made after connecting are sent
    };
    // Keep the newest few phones; pairing again on the same phone replaces its old entry
    st.devices = [device, ...st.devices.filter((d) => d.name !== device.name)].slice(0, MAX_DEVICES);
    addAudit({ orgId: u.orgId, actorUserId: u.id, actorRole: u.role, action: "PHONE_PAIRED", entity: "User", entityId: u.id, detail: `Connected the phone "${device.name}" for call-log sync` });
    return { user: u, device, token };
}

/** The user and device a phone's bearer token belongs to. */
export function deviceFromRequest(request: Request) {
    const m = /^Bearer\s+(\S{20,200})$/i.exec(request.headers.get("authorization") ?? "");
    if (!m) return null;
    const h = sha(m[1]);
    for (const u of users) {
        const d = u.phoneSync?.devices?.find((x) => x.tokenHash === h);
        if (d) return u.status === "ACTIVE" && PHONE_ROLES.includes(u.role) ? { user: u, device: d } : null;
    }
    return null;
}

/** What the CRM did with one call from the phone. */
export type PhoneCallResult = "CANDIDATE" | "OUTSIDE" | "TO_UPDATE" | "SAVED_CONTACT" | "COLLEAGUE" | "BEFORE_CONNECT" | "ALREADY";

export interface PhoneCallIn { number: string; name: string | null; type: number; date: number; durationSecs: number; geo: CallGeo | null }

/** The phone's location for a call, if it sent a sane one. */
export function parseGeo(v: unknown): CallGeo | null {
    const o = (v ?? null) as Record<string, unknown> | null;
    if (!o || typeof o !== "object") return null;
    const lat = Number(o.lat), lng = Number(o.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    const acc = Number(o.accuracy ?? o.accuracyM);
    const place = typeof o.place === "string" ? o.place.trim().slice(0, 120) || null : null;
    return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, accuracyM: Number.isFinite(acc) && acc > 0 ? Math.round(acc) : null, place };
}

/** Parses the app's call list (Android CallLog types: 1 in, 2 out, 3 missed, 5 rejected; others ignored). */
export function parsePhoneCalls(v: unknown): PhoneCallIn[] {
    if (!Array.isArray(v)) return [];
    const now = Date.now();
    return v.slice(0, 1000).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const number = String(o.number ?? "").replace(/[^\d+]/g, "").slice(0, 20);
        const type = Number(o.type);
        const date = Number(o.date);
        const durationSecs = Math.max(0, Math.min(36000, Math.round(Number(o.duration) || 0)));
        if (lastTen(number).length < 10 || ![1, 2, 3, 5].includes(type) || !Number.isFinite(date) || date > now + 600_000 || date < now - 60 * 86400000) return [];
        const name = o.name ? String(o.name).trim().slice(0, 80) || null : null;
        return [{ number, name, type, date, durationSecs, geo: parseGeo(o.location) }];
    });
}

const directionOf = (t: number): PhoneInboxItem["direction"] => (t === 1 ? "INCOMING" : t === 2 ? "OUTGOING" : t === 3 ? "MISSED" : "REJECTED");
const statusOf = (c: PhoneCallIn): CallStatus => (c.durationSecs > 0 ? "CONNECTED" : "NOT_ANSWERED");
const minsOf = (secs: number) => (secs > 0 ? Math.max(1, Math.round(secs / 60)) : null);
const remarkOf = (c: PhoneCallIn) => {
    const d = directionOf(c.type);
    if (c.durationSecs > 0) return `${d === "INCOMING" ? "Incoming" : "Outgoing"} call, ${Math.floor(c.durationSecs / 60)}m ${c.durationSecs % 60}s (from phone). Feedback not added yet.`;
    return d === "OUTGOING" ? "No answer (from phone)" : d === "MISSED" ? "Missed call from them (from phone)" : "Call declined (from phone)";
};

/** A call the phone logged by itself that nobody has filled in yet (its note is still the automatic one). */
export const isPhoneStub = (c: { fromPhone?: boolean; feedbackPending?: boolean; remarks: string }) =>
    !!c.fromPhone && (!!c.feedbackPending || / \(from phone\)(\. Feedback not added yet\.)?$/.test(c.remarks));

const MERGE_MS = 60 * 60_000; // a call logged by hand within an hour of the phone's record is the same call

/** My unfilled phone record for the same person close to `atMs`, so logging the call fills it instead of adding a second one. */
export function phoneStubFor<T extends { recruiterId: string; calledAt: string; fromPhone?: boolean; feedbackPending?: boolean; remarks: string }>(
    list: T[], userId: string, samePerson: (c: T) => boolean, atMs: number,
): T | undefined {
    return list.filter((c) => c.recruiterId === userId && samePerson(c) && isPhoneStub(c) && Math.abs(Date.parse(c.calledAt) - atMs) <= MERGE_MS)
        .sort((a, b) => b.calledAt.localeCompare(a.calledAt))[0];
}

/** A call I logged by hand (no phone record yet) close to the phone's call: the phone call is that one. */
function handLogged<T extends { recruiterId: string; calledAt: string; phoneCallKey?: string | null }>(list: T[], userId: string, samePerson: (c: T) => boolean, atMs: number) {
    return list.filter((c) => c.recruiterId === userId && !c.phoneCallKey && samePerson(c) && Math.abs(Date.parse(c.calledAt) - atMs) <= 20 * 60_000)
        .sort((a, b) => Math.abs(Date.parse(a.calledAt) - atMs) - Math.abs(Date.parse(b.calledAt) - atMs))[0];
}

/** Numbers the org's colleagues use: calls to them are not work with candidates. */
const colleagueNumbers = (orgId: string) => new Set(users.filter((u) => u.orgId === orgId && u.phone).map((u) => lastTen(u.phone)));

/** Saves the phone's calls. Returns counts for the app to show. */
export function ingestPhoneCalls(u: User, device: PhoneDevice, calls: PhoneCallIn[]) {
    const st = phoneState(u);
    const nowIso = new Date().toISOString();
    const since = device.lastCallAt ? Date.parse(device.lastCallAt) : 0;
    const colleagues = colleagueNumbers(u.orgId);
    const seen = new Set([
        ...callActivities.filter((c) => c.recruiterId === u.id && c.phoneCallKey).map((c) => c.phoneCallKey!),
        ...externalCalls.filter((c) => c.recruiterId === u.id && c.phoneCallKey).map((c) => c.phoneCallKey!),
        ...st.inbox.map((i) => i.key),
    ]);
    const out = { received: calls.length, candidates: 0, outside: 0, review: 0, skipped: 0, callBacks: 0 };
    // What happened to each call, for the app to show under it
    const results: { date: number; number: string; result: PhoneCallResult }[] = [];
    const mark = (c: PhoneCallIn, result: PhoneCallResult) => results.push({ date: c.date, number: c.number, result });
    let newest = since;

    for (const c of [...calls].sort((a, b) => a.date - b.date)) {
        const p10 = lastTen(c.number);
        const key = `${p10}:${Math.floor(c.date / 1000)}`;
        if (c.date <= since || seen.has(key)) { out.skipped++; mark(c, seen.has(key) ? "ALREADY" : "BEFORE_CONNECT"); continue; }
        if (colleagues.has(p10)) { out.skipped++; mark(c, "COLLEAGUE"); continue; }
        seen.add(key);
        newest = Math.max(newest, c.date);
        const calledAt = new Date(c.date).toISOString();
        const callType = c.type === 2 ? "OUTGOING" : "INCOMING";

        // 1. A candidate in the database
        const cand = candidates.find((x) => x.orgId === u.orgId && !x.archived && lastTen(x.phone) === p10);
        if (cand) {
            // Already logged by hand from the CRM: link the phone's details to it instead of a second entry
            const manual = handLogged(callActivities, u.id, (x) => x.candidateId === cand.id, c.date);
            if (manual) {
                manual.fromPhone = true; manual.phoneCallKey = key; manual.phoneLocation ??= c.geo;
                if (manual.callStatus === "CONNECTED" && !manual.durationMins) manual.durationMins = minsOf(c.durationSecs);
                out.skipped++; mark(c, "CANDIDATE"); continue;
            }
            // The job: their open application I work on, else their only open one
            const open = applications.filter((a) => a.candidateId === cand.id && !CLOSED.includes(a.stage))
                .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
            const app = open.find((a) => a.recruiterId === u.id) ?? (open.length === 1 ? open[0] : undefined);
            const call: CallActivity = {
                id: nextIds.call(), orgId: u.orgId, candidateId: cand.id, applicationId: app?.id ?? null, jobId: app?.jobId ?? null,
                recruiterId: u.id, calledAt, durationMins: minsOf(c.durationSecs), callType, callStatus: statusOf(c),
                purpose: cand.status === "NEW" || app?.stage === "SOURCED" ? "INITIAL_SCREENING" : "FOLLOW_UP",
                remarks: remarkOf(c), fromPhone: true, phoneCallKey: key, feedbackPending: c.durationSecs > 0, phoneLocation: c.geo,
                followUpTaskId: null, createdAt: nowIso,
            };
            // They called and nobody picked up: a call-back reminder, unless one is already open
            if (c.type === 3 || c.type === 5) {
                const open = tasks.some((t) => t.orgId === u.orgId && !t.completed && t.type === "FOLLOW_UP" && t.relatedType === "CANDIDATE" && t.relatedId === cand.id && t.assignedToId === u.id);
                if (!open) {
                    call.followUpTaskId = nextIds.task();
                    call.nextAction = "CALL_BACK";
                    call.followUpDate = istDay(nowIso);
                    tasks.push({
                        id: call.followUpTaskId, orgId: u.orgId, key: nextTaskKey(tasks, u.orgId), type: "FOLLOW_UP", status: "TODO",
                        labels: ["candidate", "call", "missed call"], watcherIds: [], relatedType: "CANDIDATE", relatedId: cand.id,
                        assignedToId: u.id, createdById: u.id, title: `Call back ${cand.name} (missed call)`,
                        description: `${cand.name} called at ${new Date(c.date).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })} and the call was not picked up.`,
                        dueDate: istDay(nowIso), priority: "HIGH", linkedApplicationId: app?.id ?? null, completed: false, completedAt: null, createdAt: nowIso,
                    });
                    out.callBacks++;
                }
            }
            if (callType === "OUTGOING" && cand.status === "NEW") cand.status = "CONTACTED";
            callActivities.push(call);
            out.candidates++; mark(c, "CANDIDATE");
            continue;
        }

        // 2. Someone already called from outside data (a portal, a sheet): log again on the same person
        const prev = externalCalls.filter((x) => x.orgId === u.orgId && lastTen(x.phone) === p10 && !x.convertedCandidateId)
            .sort((a, b) => +new Date(b.calledAt) - +new Date(a.calledAt))[0];
        const manualX = handLogged(externalCalls, u.id, (x) => lastTen(x.phone) === p10, c.date);
        if (manualX) {
            manualX.fromPhone = true; manualX.phoneCallKey = key; manualX.phoneLocation ??= c.geo;
            if (manualX.callStatus === "CONNECTED" && !manualX.durationMins) manualX.durationMins = minsOf(c.durationSecs);
            out.skipped++; mark(c, "OUTSIDE"); continue;
        }
        if (prev) {
            const x: ExternalCallLog = {
                id: nextIds.externalCall(), orgId: u.orgId, recruiterId: u.id,
                personName: prev.personName, phone: prev.phone, email: prev.email ?? null, source: prev.source, sourceDetail: prev.sourceDetail ?? null,
                currentCompany: prev.currentCompany ?? null, currentDesignation: prev.currentDesignation ?? null,
                totalExperienceYears: prev.totalExperienceYears ?? null, skills: prev.skills ?? [], jobId: prev.jobId ?? null,
                calledAt, durationMins: minsOf(c.durationSecs), callType, callStatus: statusOf(c), purpose: "FOLLOW_UP",
                remarks: remarkOf(c), fromPhone: true, phoneCallKey: key, feedbackPending: c.durationSecs > 0, phoneLocation: c.geo, followUpTaskId: null, createdAt: nowIso,
            };
            externalCalls.push(x);
            out.outside++; mark(c, "OUTSIDE");
            continue;
        }

        // 3. A client contact or an unknown number: the recruiter decides.
        //    A number saved in the phone's contacts that the CRM doesn't know is personal: not kept.
        const client = clients.find((x) => x.orgId === u.orgId && lastTen(x.contactPhone) === p10);
        if (!client && c.name && st.skipSavedContacts !== false) { out.skipped++; mark(c, "SAVED_CONTACT"); continue; }
        st.inbox.unshift({
            id: `pin-${randomBytes(4).toString("hex")}`, key, phone: c.number, contactName: c.name, calledAt, durationSecs: c.durationSecs,
            direction: directionOf(c.type), phoneLocation: c.geo, match: client ? { kind: "CLIENT", id: client.id, label: `${client.contactPerson} (${client.companyName})` } : null,
        });
        out.review++; mark(c, "TO_UPDATE");
    }

    // Old and extra entries go; the list stays small
    const cutoff = Date.now() - INBOX_DAYS * 86400000;
    st.inbox = st.inbox.filter((i) => Date.parse(i.calledAt) >= cutoff).sort((a, b) => b.calledAt.localeCompare(a.calledAt)).slice(0, INBOX_MAX);
    device.lastSyncAt = nowIso;
    if (newest > since) device.lastCallAt = new Date(newest).toISOString();
    if (out.candidates || out.outside) {
        addAudit({ orgId: u.orgId, actorUserId: u.id, actorRole: u.role, action: "PHONE_CALLS_SYNCED", entity: "User", entityId: u.id,
            detail: `Phone "${device.name}": ${out.candidates} candidate call${out.candidates === 1 ? "" : "s"} and ${out.outside} outside call${out.outside === 1 ? "" : "s"} logged by themselves` });
    }
    return { ...out, results };
}

/** The user's review list, without numbers that have since been logged or added to the database. */
export function phoneInbox(u: User) {
    const st = phoneState(u);
    const known = (p10: string) => candidates.some((x) => x.orgId === u.orgId && !x.archived && lastTen(x.phone) === p10)
        || externalCalls.some((x) => x.orgId === u.orgId && x.recruiterId === u.id && lastTen(x.phone) === p10 && Date.parse(x.createdAt) >= Date.now() - INBOX_DAYS * 86400000);
    st.inbox = st.inbox.filter((i) => !known(lastTen(i.phone)));
    return st.inbox;
}

/** Written by the phone sync itself (not yet touched by the recruiter). */
const isAutoRemark = (r: string | null | undefined) => !!r && r.includes("(from phone)");

/**
 * Deletes everything the user's phone sent that they haven't worked on: the review list, calls logged by
 * themselves without feedback, and missed-call reminders not yet done. Phones stay connected but only
 * send calls made from now on.
 */
export function wipePhoneData(u: User) {
    const st = phoneState(u);
    const nowIso = new Date().toISOString();
    const out = { review: st.inbox.length, calls: 0, reminders: 0 };
    st.inbox = [];
    const autoCalls = callActivities.filter((c) => c.recruiterId === u.id && c.fromPhone && isAutoRemark(c.remarks));
    const taskIds = new Set(autoCalls.map((c) => c.followUpTaskId).filter(Boolean) as string[]);
    for (const c of autoCalls) callActivities.splice(callActivities.indexOf(c), 1);
    const autoOutside = externalCalls.filter((c) => c.recruiterId === u.id && c.fromPhone && isAutoRemark(c.remarks));
    for (const c of autoOutside) externalCalls.splice(externalCalls.indexOf(c), 1);
    out.calls = autoCalls.length + autoOutside.length;
    for (const t of tasks.filter((t) => taskIds.has(t.id) && !t.completed)) { tasks.splice(tasks.indexOf(t), 1); out.reminders++; }
    for (const d of st.devices) d.lastCallAt = nowIso;
    addAudit({ orgId: u.orgId, actorUserId: u.id, actorRole: u.role, action: "PHONE_DATA_DELETED", entity: "User", entityId: u.id,
        detail: `Deleted calls sent by their phone: ${out.calls} logged calls, ${out.review} numbers to check, ${out.reminders} reminders` });
    return out;
}

/** The calls from the phone that still need a word from the recruiter, newest first. */
export function phoneQueue(u: User) {
    const job = (id: string | null | undefined) => (id ? jobs.find((j) => j.id === id)?.title ?? null : null);
    const known = [
        ...callActivities.filter((c) => c.recruiterId === u.id && c.fromPhone && c.feedbackPending).map((c) => {
            const cand = candidates.find((x) => x.id === c.candidateId);
            return { kind: "candidate" as const, id: c.id, personId: c.candidateId, name: cand?.name ?? "Candidate", phone: cand?.phone ?? "", job: job(c.jobId), calledAt: c.calledAt, durationMins: c.durationMins ?? null, callType: c.callType };
        }),
        ...externalCalls.filter((c) => c.recruiterId === u.id && c.fromPhone && c.feedbackPending).map((c) => ({
            kind: "outside" as const, id: c.id, personId: null, name: c.personName, phone: c.phone, job: job(c.jobId), calledAt: c.calledAt, durationMins: c.durationMins ?? null, callType: c.callType,
        })),
    ];
    return known.sort((a, b) => b.calledAt.localeCompare(a.calledAt));
}

export const QUICK_OUTCOMES = {
    INTERESTED: { interest: "INTERESTED", note: "Interested (quick update after the phone call).", next: "FOLLOW_UP", days: 1 },
    MAYBE: { interest: "MAYBE", note: "Not sure yet (quick update after the phone call).", next: "CALL_BACK", days: 2 },
    NOT_INTERESTED: { interest: "NOT_INTERESTED", note: "Not interested (quick update after the phone call).", next: "NO_ACTION", days: null },
    CALL_BACK: { interest: "NOT_DISCUSSED", note: "Asked to call back later (quick update after the phone call).", next: "CALL_BACK", days: 1 },
} as const;
export type QuickOutcome = keyof typeof QUICK_OUTCOMES;

/** One tap on a call the phone logged by itself: interest, a short note and a reminder, without the full form. */
export function quickPhoneOutcome(u: User, id: string, outcome: QuickOutcome, note?: string | null) {
    const o = QUICK_OUTCOMES[outcome];
    const call = callActivities.find((c) => c.id === id && c.recruiterId === u.id && c.fromPhone && c.feedbackPending)
        ?? externalCalls.find((c) => c.id === id && c.recruiterId === u.id && c.fromPhone && c.feedbackPending);
    if (!call) return null;
    const nowIso = new Date().toISOString();
    const isCand = "candidateId" in call;
    const name = isCand ? candidates.find((c) => c.id === call.candidateId)?.name ?? "candidate" : call.personName;
    call.callStatus = "CONNECTED";
    call.candidateInterest = o.interest;
    call.remarks = note?.trim() ? `${note.trim().slice(0, 1000)}` : o.note;
    call.nextAction = o.next;
    call.feedbackPending = false;
    call.followUpDate = o.days == null ? null : istDay(new Date(Date.now() + o.days * 86400000).toISOString());
    if (call.followUpDate && !call.followUpTaskId) {
        call.followUpTaskId = nextIds.task();
        const app = isCand && call.applicationId ? applications.find((a) => a.id === call.applicationId) : undefined;
        tasks.push({
            id: call.followUpTaskId, orgId: u.orgId, key: nextTaskKey(tasks, u.orgId), type: "FOLLOW_UP", status: "TODO",
            labels: isCand ? ["candidate", "call"] : ["external-call", "call"], watcherIds: [],
            relatedType: isCand ? "CANDIDATE" : null, relatedId: isCand ? call.candidateId : call.id,
            assignedToId: u.id, createdById: u.id, title: `${outcome === "INTERESTED" ? "Follow up with" : "Call back"} ${name}`,
            description: call.remarks.slice(0, 500), dueDate: call.followUpDate, priority: outcome === "CALL_BACK" ? "HIGH" : "MEDIUM",
            linkedApplicationId: app?.id ?? null, completed: false, completedAt: null, createdAt: nowIso,
        });
    }
    return call;
}
