// ─── Call notes → call form (server only) ──
// The recruiter types or speaks what happened on a call, in any mix of Hindi and English
// ("bola 30 din notice, 12 pe hai 16 chahiye, kal 6 baje call karna"). One small AI call turns it
// into the call form's fields. Runs only when the recruiter presses "Fill with AI"; same notes are cached.

import { createHash } from "crypto";
import { AI_MODEL, openai, reasoningParams } from "@/lib/ai/openai";
import { cacheGet, cacheSet } from "@/lib/assistant/cache";
import { ACTIONS, CALL_INTERESTS, CALL_STATUSES, YNM, istDay, pick } from "@/lib/calls";

export const NOTES_MAX = 3000;

/** Form fields the AI found. Anything not said is left out. */
export interface CallNotesFill {
    callStatus?: string; candidateInterest?: string; remarks?: string; callOutcome?: string;
    currentCtcLpa?: number; expectedCtcLpa?: number; noticePeriodDays?: number; durationMins?: number;
    nextAction?: string; followUpDate?: string;
    currentLocation?: string; reasonForJobChange?: string; interviewAvailability?: string;
    offerInHand?: boolean; offerInHandCtcLpa?: number; willingToRelocate?: string;
    skillsAssessed?: string[]; strengths?: string; concerns?: string; screeningFeedback?: string;
}

const n = (t: string, description?: string) => ({ type: [t, "null"], ...(description ? { description } : {}) });
const e = (values: readonly string[], description?: string) => ({ type: ["string", "null"], enum: [...values, null], ...(description ? { description } : {}) });
const props = {
    callStatus: e(CALL_STATUSES, "What happened. CONNECTED if they talked"),
    candidateInterest: e(CALL_INTERESTS, "Only for a connected call"),
    remarks: { type: "string", description: "Clean English note of what was discussed, 1-3 short sentences, facts only" },
    callOutcome: n("string", "One-line result, max 12 words, e.g. 'Interested, share profile with client'"),
    currentCtcLpa: n("number", "Lakhs per annum. '12' or '12 lakh' = 12; '80k per month' = 9.6"),
    expectedCtcLpa: n("number", "Lakhs per annum"),
    noticePeriodDays: n("integer", "Days; immediate joiner = 0; '1 month' = 30"),
    durationMins: n("integer", "Only if the talk length is said"),
    nextAction: e(ACTIONS),
    followUpInDays: n("integer", "When to follow up / call back, days from today (0 = later today, 1 = tomorrow). Only if said or clearly needed"),
    currentLocation: n("string", "City they live/work in now"),
    reasonForJobChange: n("string"),
    interviewAvailability: n("string", "Only when they said when they are free for INTERVIEWS, e.g. 'Weekdays after 6 PM'. Not the call-back time"),
    offerInHand: n("boolean"),
    offerInHandCtcLpa: n("number"),
    willingToRelocate: e(YNM),
    skillsAssessed: { type: "array", items: { type: "string" }, description: "Skills discussed, short names" },
    strengths: n("string"), concerns: n("string"),
    screeningFeedback: n("string", "2-3 line summary for the client / team lead, only for a real screening conversation"),
};
const SCHEMA = { type: "object", additionalProperties: false, required: Object.keys(props), properties: props };

const INSTRUCTIONS = `You fill a recruiter's call log from their rough notes (English, Hindi or Hinglish, maybe voice-typed with mistakes).
Rules:
- Use only what the notes say. Unknown → null (or [] for skills). Never guess numbers.
- Write remarks, outcome and summaries in clear, short English.
- "Not picking / no answer" = NOT_ANSWERED; "busy" = BUSY; "switched off / not reachable" = SWITCHED_OFF; "call later / will call back" without a real talk = CALL_BACK; wrong person = WRONG_NUMBER.
- If they asked to be called again (e.g. "kal call karna", "after 6") set nextAction CALL_BACK and followUpInDays.
- Interested and fit → usually SHARE_WITH_CLIENT unless the notes say otherwise. Not interested → NO_ACTION unless said.`;

const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : undefined);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** Reads the notes. `context` is a short line about the call (candidate, job) to help the AI. */
export async function fillFromNotes(notes: string, context: string): Promise<{ fill: CallNotesFill; cached: boolean }> {
    const clean = notes.trim().slice(0, NOTES_MAX);
    const today = istDay(new Date().toISOString());
    const key = `call-notes-v1:${createHash("sha256").update(`${today}|${context}|${clean}`).digest("hex")}`;
    const hit = await cacheGet<CallNotesFill>(key);
    if (hit) return { fill: hit, cached: true };

    const res = await openai().chat.completions.create({
        model: AI_MODEL,
        messages: [
            { role: "system", content: INSTRUCTIONS },
            { role: "user", content: `${context ? `Call: ${context}\n` : ""}Notes:\n${clean}` },
        ],
        response_format: { type: "json_schema", json_schema: { name: "call_log", strict: true, schema: SCHEMA } },
        prompt_cache_key: "absojob-call-notes",
        max_completion_tokens: 1200,
        ...reasoningParams(),
    });
    const content = res.choices[0]?.message?.content;
    if (!content) throw new Error("The AI returned nothing");
    const a = JSON.parse(content) as Record<string, unknown>;

    const fill: CallNotesFill = {};
    const status = pick(CALL_STATUSES, a.callStatus);
    if (status) fill.callStatus = status;
    const connected = status === "CONNECTED";
    if (connected) {
        const interest = pick(CALL_INTERESTS, a.candidateInterest);
        if (interest) fill.candidateInterest = interest;
    }
    fill.remarks = str(a.remarks, 2000);
    fill.callOutcome = str(a.callOutcome, 300);
    fill.currentCtcLpa = num(a.currentCtcLpa, 500);
    fill.expectedCtcLpa = num(a.expectedCtcLpa, 500);
    const notice = num(a.noticePeriodDays, 365);
    fill.noticePeriodDays = notice == null ? undefined : Math.round(notice);
    const mins = num(a.durationMins, 600);
    fill.durationMins = connected && mins ? Math.max(1, Math.round(mins)) : undefined;
    const action = pick(ACTIONS, a.nextAction);
    if (action) fill.nextAction = action;
    const days = num(a.followUpInDays, 90);
    if (days != null) fill.followUpDate = istDay(new Date(Date.now() + Math.round(days) * 86400000).toISOString());
    else if (action === "CALL_BACK" || action === "FOLLOW_UP") fill.followUpDate = istDay(new Date(Date.now() + 86400000).toISOString());
    fill.currentLocation = str(a.currentLocation, 120);
    fill.reasonForJobChange = str(a.reasonForJobChange, 500);
    fill.interviewAvailability = str(a.interviewAvailability, 200);
    if (typeof a.offerInHand === "boolean") fill.offerInHand = a.offerInHand;
    fill.offerInHandCtcLpa = fill.offerInHand ? num(a.offerInHandCtcLpa, 500) : undefined;
    const ynm = pick(YNM, a.willingToRelocate);
    if (ynm) fill.willingToRelocate = ynm;
    const skills = Array.isArray(a.skillsAssessed) ? a.skillsAssessed.map((s) => str(s, 40)).filter((s): s is string => !!s).slice(0, 15) : [];
    if (skills.length) fill.skillsAssessed = skills;
    fill.strengths = str(a.strengths, 1000);
    fill.concerns = str(a.concerns, 1000);
    fill.screeningFeedback = str(a.screeningFeedback, 2000);
    for (const k of Object.keys(fill) as (keyof CallNotesFill)[]) if (fill[k] === undefined) delete fill[k];

    await cacheSet(key, "call-notes", fill, 7 * 86400);
    return { fill, cached: false };
}
