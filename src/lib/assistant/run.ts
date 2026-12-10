import { assistantMayCall, assistantMayOpen, catalogFor } from "./scope";
import OpenAI from "openai";
import type {
    ChatCompletion,
    ChatCompletionFunctionTool,
    ChatCompletionMessageFunctionToolCall,
    ChatCompletionMessageParam,
    ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";
import type { User } from "@/lib/types";
import { SYSTEM_PROMPT, apiPathOf, pagePathOf } from "./catalog";
import { cacheClearUser, cacheGet, cacheSet, questionKey } from "./cache";
import { AI_MODEL as MODEL, openai as ai, openaiKey as apiKey, reasoningParams } from "@/lib/ai/openai";

export type Msg = ChatCompletionMessageParam;
type ToolCall = ChatCompletionMessageFunctionToolCall;

const MAX_STEPS = 8;
/** What one CRM lookup may add to the conversation, after trimming. */
const RESULT_CHARS = 6_000;
/** How long the same question from the same person is answered from the cache. */
const ANSWER_TTL_S = Number(process.env.ASSISTANT_CACHE_SECONDS) || 600;
/** How long a CRM lookup is reused inside a chat. */
const READ_TTL_MS = 60_000;
/** Older messages beyond this are dropped from what is sent to the AI. */
const KEEP_MESSAGES = 30;

const fn = (name: string, description: string, properties: Record<string, unknown>): ChatCompletionFunctionTool => ({
    type: "function",
    function: { name, description, strict: true, parameters: { type: "object", additionalProperties: false, required: Object.keys(properties), properties } },
});

// Kept in a fixed order and wording: with the system prompt they form the prefix OpenAI caches
const TOOLS: ChatCompletionFunctionTool[] = [
    fn("crm_read", "Read data from the CRM: a GET on one CRM API path, as the signed-in person. Runs at once, changes nothing.", {
        path: { type: "string", description: "API path from the catalogue, e.g. admin/jobs or admin/candidates/cand-12" },
        query: { type: "string", description: "URL query string without '?', e.g. q=java&status=SOURCING; empty string for none. Prefer filters over reading everything." },
    }),
    fn("crm_action", "Create, change or delete something in the CRM (POST/PATCH/PUT/DELETE on a CRM API path). The person sees the summary and must confirm before it runs.", {
        method: { type: "string", enum: ["POST", "PATCH", "PUT", "DELETE"] },
        path: { type: "string", description: "API path, e.g. tasks or tasks/tsk-1a2b3c4d" },
        body_json: { type: "string", description: "Request body as a JSON object string; \"{}\" for none" },
        summary: { type: "string", description: "One line saying exactly what will happen, shown on the Confirm button" },
    }),
    fn("open_page", "Take the person to a page of the CRM app (e.g. /ta/requisitions/new).", {
        path: { type: "string", description: "App page path starting with /ta, /hr, /admin, /finance or /portal" },
    }),
];

export interface PendingAction { id: string; method: string; path: string; summary: string; body: unknown }

export interface TurnResult {
    messages: Msg[];
    pending: PendingAction[];
    navigate: string | null;
    /** Something the CRM changed this turn (the page should refetch). */
    changed: boolean;
    /** A message from the app itself (not the AI), shown after the reply. */
    notice: string | null;
    /** The AI call failed after this turn's steps were saved (actions that ran stay recorded). */
    error: string | null;
    /** Answered from the cache, no AI call. */
    cached: boolean;
}

export interface Ctx {
    me: User;
    /** Origin the CRM API is reached at from the server, e.g. http://localhost:3000 */
    origin: string;
    cookie: string;
    page: string;
}

export class AssistantError extends Error {
    constructor(message: string, public status = 500) { super(message); }
}

// ─── Trimming what goes to the AI ──
const DROP_KEYS = new Set(["orgId", "avatar", "passwordHash", "mailPassEnc", "mfaSecret", "descriptionHtml", "responsibilitiesHtml", "_position"]);

/** Drops empty and noisy fields, shortens long text and long lists: the same facts in far fewer tokens. */
function slim(v: unknown, depth = 0): unknown {
    if (typeof v === "string") return v.length > 300 ? `${v.slice(0, 300)}…` : v;
    if (Array.isArray(v)) {
        const max = depth === 0 ? 40 : 10;
        const items = v.slice(0, max).map((x) => slim(x, depth + 1));
        return v.length > max ? [...items, `…${v.length - max} more (use filters or q= to narrow)`] : items;
    }
    if (v && typeof v === "object") {
        if (depth > 4) return "{…}";
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
            if (DROP_KEYS.has(k) || x === null || x === undefined || x === "" || (Array.isArray(x) && !x.length)) continue;
            if (typeof x === "object" && !Array.isArray(x) && !Object.keys(x as object).length) continue;
            out[k] = slim(x, depth + 1);
        }
        return out;
    }
    return v;
}

function compact(text: string): string {
    let out = text;
    try { out = JSON.stringify(slim(JSON.parse(text))); } catch { /* not JSON: keep as is */ }
    return out.length > RESULT_CHARS ? `${out.slice(0, RESULT_CHARS)}…(cut; ask with filters to narrow)` : out;
}

/**
 * Results of lookups from earlier questions are replaced by a stub (the answer that used them
 * is still there), and very old messages are dropped: each new question then resends only a
 * little history instead of every list read so far.
 */
function pruneHistory(messages: Msg[]): Msg[] {
    let lastUser = -1;
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") { lastUser = i; break; }
    let out = messages.map((m, i) =>
        i < lastUser && m.role === "tool" && typeof m.content === "string" && m.content.length > 200
            ? { ...m, content: "(older lookup result removed to save space; read again if needed)" }
            : m,
    );
    if (out.length > KEEP_MESSAGES) {
        // Start at a user message so no tool reply is left without its call
        let start = out.length - KEEP_MESSAGES;
        while (start < out.length && out[start].role !== "user") start++;
        out = out.slice(start);
    }
    return out;
}

// ─── Calling the CRM as the person ──
const reads = new Map<string, { at: number; ok: boolean; text: string }>();

async function callApi(ctx: Ctx, method: string, path: string, query: string, body?: unknown): Promise<{ ok: boolean; text: string }> {
    const api = apiPathOf(path);
    // Only the work of the person's role: anything else is refused before it reaches the CRM
    if (!api || !assistantMayCall(ctx.me, method, api)) return { ok: false, text: `HTTP 403 ${BLOCKED_MARK} not part of this person's role.${guidance(403, ctx.me.role)}` };
    const qs = query.replace(/^\?/, "").trim();
    const url = `${ctx.origin}${api}${qs ? `?${qs}` : ""}`;

    const readKey = method === "GET" ? `${ctx.me.id} ${api}?${qs}` : "";
    const hit = readKey ? reads.get(readKey) : undefined;
    if (hit && Date.now() - hit.at < READ_TTL_MS) return hit;

    let res: Response;
    try {
        res = await fetch(url, {
            method,
            headers: { cookie: ctx.cookie, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
            body: body !== undefined ? JSON.stringify(body) : undefined,
            cache: "no-store",
            redirect: "manual",
        });
    } catch {
        return { ok: false, text: "Could not reach the CRM API." };
    }
    const type = res.headers.get("content-type") ?? "";
    const raw = type.includes("json") || type.startsWith("text/plain") ? await res.text() : `(${type || "file"} download, not readable here: tell the person to open it in the app)`;
    const result = { ok: res.ok, text: `HTTP ${res.status} ${compact(raw)}${res.ok ? "" : guidance(res.status, ctx.me.role)}` };

    if (readKey && res.ok) {
        if (reads.size > 1000) for (const [k, v] of reads) if (Date.now() - v.at > READ_TTL_MS) reads.delete(k);
        reads.set(readKey, { at: Date.now(), ...result });
    }
    if (method !== "GET" && res.ok) {
        // The data changed: forget this person's cached lookups and answers
        for (const k of reads.keys()) if (k.startsWith(`${ctx.me.id} `)) reads.delete(k);
        await cacheClearUser(ctx.me.id);
    }
    return result;
}

/** What the AI must do after a failed call, so it doesn't keep trying (and spending tokens). */
function guidance(status: number, role: string): string {
    if (status === 401 || status === 403 || status === 423) {
        return `\n${BLOCKED_MARK} The signed-in person (role ${role}) can't do this. Do NOT retry it or try another path or body for the same thing. Reply only "That isn't something I can help with in your role." and stop.`;
    }
    if (status === 404) return "\nNOT FOUND: check the id or path once with a lookup; if it is still not found, tell the person instead of guessing again.";
    if (status === 400 || status === 409 || status === 422) return "\nREJECTED: read the error above. Fix the input only if the fix is clear; otherwise ask the person for what is missing. Never send the same request again unchanged.";
    if (status === 429) return "\nRATE LIMITED: stop and tell the person to wait a few minutes.";
    return "\nFAILED: tell the person what went wrong; don't retry more than once.";
}
const BLOCKED_MARK = "NOT ALLOWED:";

function parseBody(json: string): { ok: true; body: unknown } | { ok: false } {
    try {
        const v = JSON.parse(json || "{}");
        return v && typeof v === "object" ? { ok: true, body: v } : { ok: false };
    } catch {
        return { ok: false };
    }
}

function args(t: ToolCall): Record<string, string> {
    try { return JSON.parse(t.function.arguments || "{}"); } catch { return {}; }
}

const reply = (id: string, content: string): ChatCompletionToolMessageParam => ({ role: "tool", tool_call_id: id, content });

/** Runs one tool call (actions only when `approved` says so). */
async function runTool(ctx: Ctx, t: ToolCall, approved: boolean | null, out: TurnResult): Promise<ChatCompletionToolMessageParam> {
    const i = args(t);
    if (t.function.name === "crm_read") {
        return reply(t.id, (await callApi(ctx, "GET", i.path, i.query ?? "")).text);
    }
    if (t.function.name === "open_page") {
        const p = pagePathOf(i.path);
        if (!p || !assistantMayOpen(ctx.me, p)) return reply(t.id, `${BLOCKED_MARK} "${i.path}" isn't a page you can open for this person. Don't try another.`);
        out.navigate = p;
        return reply(t.id, `Opening ${p} for the person.`);
    }
    if (t.function.name === "crm_action") {
        if (!approved) return reply(t.id, "The person cancelled this action. Nothing was changed. Ask briefly what they want instead.");
        const b = parseBody(i.body_json);
        if (!b.ok) return reply(t.id, "Error: body_json is not a JSON object.");
        const method = ["POST", "PATCH", "PUT", "DELETE"].includes(i.method) ? i.method : "POST";
        const r = await callApi(ctx, method, i.path, "", method === "DELETE" && Object.keys(b.body as object).length === 0 ? undefined : b.body);
        if (r.ok) out.changed = true;
        return reply(t.id, r.text);
    }
    return reply(t.id, `Error: unknown tool ${t.function.name}.`);
}

function pendingOf(calls: ToolCall[]): PendingAction[] {
    return calls.filter((t) => t.function.name === "crm_action").map((t) => {
        const i = args(t);
        const b = parseBody(i.body_json);
        return { id: t.id, method: i.method, path: apiPathOf(i.path) ?? i.path, summary: i.summary || `${i.method} ${i.path}`, body: b.ok ? b.body : i.body_json };
    });
}

/** Calls in this chat that were refused for permission, as "METHOD api/path" (ids kept). */
function refusedBefore(messages: Msg[]): Map<string, string> {
    const byId = new Map<string, ToolCall>();
    for (const m of messages) for (const t of callsOf(m)) byId.set(t.id, t);
    const out = new Map<string, string>();
    for (const m of messages) {
        if (m.role !== "tool" || typeof m.content !== "string" || !m.content.includes(BLOCKED_MARK)) continue;
        const t = byId.get(m.tool_call_id);
        if (t) out.set(actionKey(t), m.content.split("\n")[0].slice(0, 300));
    }
    return out;
}
/** Actions in this chat that already failed with exactly the same input, with their error. */
function failedBefore(messages: Msg[]): Map<string, string> {
    const byId = new Map<string, ToolCall>();
    for (const m of messages) for (const t of callsOf(m)) byId.set(t.id, t);
    const out = new Map<string, string>();
    for (const m of messages) {
        if (m.role !== "tool" || typeof m.content !== "string" || !/^HTTP [45]\d\d/.test(m.content)) continue;
        const t = byId.get(m.tool_call_id);
        if (t?.function.name === "crm_action") out.set(exactKey(t), m.content.split("\n")[0].slice(0, 400));
    }
    return out;
}
const actionKey = (t: ToolCall) => {
    const i = args(t);
    return `${t.function.name === "crm_read" ? "GET" : String(i.method ?? "POST").toUpperCase()} ${apiPathOf(i.path ?? "") ?? i.path}`;
};
const exactKey = (t: ToolCall) => `${t.function.name} ${t.function.arguments}`;

function callsOf(m: Msg | undefined): ToolCall[] {
    if (!m || m.role !== "assistant" || !m.tool_calls) return [];
    return m.tool_calls.filter((t): t is ToolCall => t.type === "function");
}

const OUT_OF_ROLE = "That isn't something I can help with in your role.";
/** Whether a proposed action is part of the person's role. */
function actionAllowed(ctx: Ctx, t: ToolCall): boolean {
    const i = args(t);
    const api = apiPathOf(i.path ?? "");
    const method = ["POST", "PATCH", "PUT", "DELETE"].includes(i.method) ? i.method : "POST";
    return !!api && assistantMayCall(ctx.me, method, api);
}

/** Who is asking. Stable for the whole chat, so it stays inside the cached prefix. */
function personNote(me: User): string {
    return `Signed-in person: ${me.name}, role ${me.role}, user id ${me.id}.\n\n${catalogFor(me)}`;
}

/** Time and page go with each question (not in the system prompt), so the cached prefix doesn't change every minute. */
export const CONTEXT_PREFIX = "(context:";
function momentNote(ctx: Ctx): string {
    const now = new Date();
    const ist = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" }).format(now);
    const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
    return `${CONTEXT_PREFIX} now ${ist} IST, ${isoDay}; on page ${ctx.page || "/"})`;
}

async function ask(ctx: Ctx, messages: Msg[]): Promise<ChatCompletion> {
    if (!apiKey()) throw new AssistantError("The AI key is not set up. Ask the Super Admin to set OPENAI_API_KEY on the server.", 503);
    return ai().chat.completions.create({
        model: MODEL,
        messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "system", content: personNote(ctx.me) },
            ...messages,
        ],
        tools: TOOLS,
        tool_choice: "auto",
        parallel_tool_calls: true,
        // OpenAI caches a repeated prompt start automatically; this key keeps one person's chats on the same cache
        prompt_cache_key: `absojob-assistant-${ctx.me.id}`,
        max_completion_tokens: 4000,
        ...reasoningParams(),
        user: ctx.me.id,
    });
}

/**
 * One turn: either a new message from the person, or their Confirm/Cancel on the
 * actions the assistant proposed. Loops through lookups until the assistant answers
 * or proposes actions (which wait for the person).
 */
export async function runTurn(ctx: Ctx, history: Msg[], step: { text: string } | { approve: boolean }): Promise<TurnResult> {
    const messages = pruneHistory([...history]);
    const out: TurnResult = { messages, pending: [], navigate: null, changed: false, notice: null, error: null, cached: false };

    // A new chat's first question, asked again within a few minutes, is answered from the cache
    const fresh = "text" in step && messages.length === 0;
    const cacheKey = fresh ? questionKey(ctx.me.id, step.text) : null;
    if (cacheKey) {
        const hit = await cacheGet<Msg[]>(cacheKey);
        if (hit?.length) return { ...out, messages: hit, cached: true };
    }

    const waiting = callsOf(messages[messages.length - 1]);
    if ("approve" in step) {
        if (!waiting.length) throw new AssistantError("Nothing is waiting for confirmation.", 400);
        for (const t of waiting) messages.push(await runTool(ctx, t, step.approve, out));
    } else {
        // A new message while actions were waiting cancels them
        for (const t of waiting) messages.push(await runTool(ctx, t, false, out));
        messages.push({ role: "user", content: `${momentNote(ctx)}\n${step.text}` });
    }

    // Loop guards: the same call twice in a turn isn't run again, a few failures end the turn,
    // and an action already refused for permission is never offered again
    const ranThisTurn = new Map<string, string>();
    let failures = 0;
    for (let i = 0; i < MAX_STEPS; i++) {
        let res: ChatCompletion;
        try {
            res = await ask(ctx, messages);
        } catch (e) {
            // Keep what already happened (e.g. a confirmed action that ran) so it is never run twice
            out.error = friendlyAiError(e).message;
            return out;
        }
        const choice = res.choices[0];
        const msg = choice?.message;
        if (!msg) { out.error = "The AI sent no answer. Try again."; return out; }
        const calls = (msg.tool_calls ?? []).filter((t): t is ToolCall => t.type === "function");
        messages.push({ role: "assistant", content: msg.content ?? "", ...(calls.length ? { tool_calls: calls } : {}) });

        if (msg.refusal || choice.finish_reason === "content_filter") { out.notice = "The assistant can't help with that request."; return out; }
        if (!calls.length) {
            if (choice.finish_reason === "length") out.notice = "The reply was too long and got cut off. Ask for less at once.";
            // Only plain lookups are cached: nothing changed, nothing waiting, no page opened
            else if (cacheKey && !out.changed && !out.navigate) await cacheSet(cacheKey, ctx.me.id, messages, ANSWER_TTL_S);
            return out;
        }

        const refused = refusedBefore(messages);
        const again = calls.filter((t) => t.function.name === "crm_action" && refused.has(actionKey(t)));
        if (again.length) {
            // Answer without another AI call: the action can't succeed for this person
            for (const t of calls) messages.push(reply(t.id, "Not run: this was already refused for the person's role."));
            messages.push({ role: "assistant", content: OUT_OF_ROLE });
            return out;
        }
        // An action outside the person's role is never offered for confirmation
        const outside = calls.filter((t) => t.function.name === "crm_action" && !actionAllowed(ctx, t));
        if (outside.length) {
            for (const t of calls) messages.push(reply(t.id, outside.includes(t) ? `${BLOCKED_MARK} not part of this person's role. Not run.` : "Not run."));
            messages.push({ role: "assistant", content: OUT_OF_ROLE });
            return out;
        }
        // The very same action that already failed is not offered for confirmation again
        const failed = failedBefore(messages);
        const repeat = calls.find((t) => t.function.name === "crm_action" && failed.has(exactKey(t)));
        if (repeat) {
            for (const t of calls) {
                messages.push(reply(t.id, t === repeat
                    ? `Not run: exactly this request already failed in this chat (${failed.get(exactKey(t))}). Change what caused the error, or ask the person for the missing information.`
                    : "Not run: another call in this step repeated a failed request."));
            }
            if (++failures >= 3) { out.notice = "The assistant stopped after several failed tries so it doesn't waste tokens. Try asking in a different way."; return out; }
            continue;
        }
        const pending = pendingOf(calls);
        if (pending.length) {
            out.pending = pending;
            return out;
        }
        for (const t of calls) {
            const key = exactKey(t);
            const seen = ranThisTurn.get(key);
            if (seen !== undefined) {
                messages.push(reply(t.id, `Already done in this turn with the same input; the result was:\n${seen.slice(0, 1500)}\nDon't repeat it: use that result or answer the person.`));
                continue;
            }
            const r = await runTool(ctx, t, null, out);
            const text = typeof r.content === "string" ? r.content : "";
            ranThisTurn.set(key, text);
            if (/^HTTP [45]\d\d|^Error|not available/.test(text)) failures++;
            messages.push(r);
        }
        if (failures >= 3) {
            out.notice = "The assistant stopped after several failed lookups so it doesn't waste tokens. Try asking in a different way, or open the page yourself.";
            return out;
        }
    }
    out.notice = "This needed more steps than the assistant takes at once. Say \"continue\" or ask in smaller parts.";
    return out;
}

export function friendlyAiError(e: unknown): AssistantError {
    if (e instanceof AssistantError) return e;
    if (e instanceof OpenAI.AuthenticationError || e instanceof OpenAI.PermissionDeniedError) {
        return new AssistantError("The OpenAI key is invalid or has no access to this model. Check OPENAI_API_KEY (and OPENAI_MODEL) on the server.", 503);
    }
    if (e instanceof OpenAI.RateLimitError) return new AssistantError("The assistant is busy or the OpenAI credit has run out. Try again in a minute, or check billing on platform.openai.com.", 429);
    if (e instanceof OpenAI.NotFoundError) return new AssistantError(`The AI model "${MODEL}" was not found. Set OPENAI_MODEL to a model your OpenAI account has.`, 503);
    if (e instanceof OpenAI.BadRequestError) return new AssistantError(`The AI could not continue this chat (${e.message.slice(0, 160)}). Start a new chat.`, 400);
    if (e instanceof OpenAI.APIError) return new AssistantError(`The AI service had a problem (${e.status ?? "network"}). Try again.`, 502);
    console.error("assistant", e);
    return new AssistantError("Something went wrong in the assistant.", 500);
}
