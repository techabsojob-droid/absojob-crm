import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { assistantAllowed } from "@/lib/access";
import { bad } from "@/lib/mock/fin/http";
import { tooMany } from "@/lib/throttle";
import { friendlyAiError, runTurn, type Msg } from "@/lib/assistant/run";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_HISTORY_BYTES = 600_000;

// POST { messages, text } — a new message to the assistant
// POST { messages, approve: true|false } — Confirm / Cancel the actions it proposed
// The chat lives in the browser; it is sent back each turn. Every CRM call the
// assistant makes runs with this person's own session and permissions.
export async function POST(request: Request) {
    const auth = await requireRole();
    if ("error" in auth) return auth.error;
    const me = auth.user;
    if (!assistantAllowed(me)) return bad("The assistant is turned off for your account. Ask the Super Admin if you need it.", 403);

    const raw = await request.text();
    if (raw.length > MAX_HISTORY_BYTES) return bad("This chat has become too long. Start a new chat.", 413);
    let b: { messages?: unknown; text?: unknown; approve?: unknown; page?: unknown };
    try { b = JSON.parse(raw); } catch { return bad("Invalid JSON body"); }

    const history = Array.isArray(b.messages) ? (b.messages as Msg[]) : [];
    // The system prompt is added on the server; a browser can't send its own
    if (history.some((m) => !m || !["user", "assistant", "tool"].includes(m.role))) return bad("Invalid chat history");
    const text = typeof b.text === "string" ? b.text.trim().slice(0, 4000) : "";
    const approve = typeof b.approve === "boolean" ? b.approve : null;
    if (!text && approve === null) return bad("Type a message");

    if (tooMany(request, `assistant:${me.id}`, 80)) return bad("Too many messages to the assistant. Wait a few minutes.", 429);

    const origin = process.env.ASSISTANT_INTERNAL_URL?.replace(/\/$/, "") || new URL(request.url).origin;
    try {
        const r = await runTurn(
            { me, origin, cookie: request.headers.get("cookie") ?? "", page: typeof b.page === "string" ? b.page.slice(0, 200) : "" },
            history,
            approve === null ? { text } : { approve },
        );
        return NextResponse.json(r);
    } catch (e) {
        const err = friendlyAiError(e);
        return NextResponse.json({ error: err.message }, { status: err.status });
    }
}
