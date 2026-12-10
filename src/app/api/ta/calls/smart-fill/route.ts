import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { aiConfigured } from "@/lib/ai/openai";
import { NOTES_MAX, fillFromNotes } from "@/lib/ai/call-notes";

export const maxDuration = 60;

// A few fills a minute per person is plenty; stops a stuck button from burning tokens
const recent = new Map<string, number[]>();
const LIMIT = 20, WINDOW = 10 * 60_000;

// POST { notes, context? } → { fill, cached }: the call form's fields read from the recruiter's notes
export async function POST(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER");
    if ("error" in auth) return auth.error;
    const me = auth.user;
    if (!aiConfigured()) return NextResponse.json({ error: "AI is not set up on this server" }, { status: 503 });
    const b = (await request.json().catch(() => ({}))) as { notes?: unknown; context?: unknown };
    const notes = typeof b.notes === "string" ? b.notes.trim() : "";
    if (notes.length < 8) return NextResponse.json({ error: "Write or say a little more about the call" }, { status: 400 });
    if (notes.length > NOTES_MAX) return NextResponse.json({ error: `Keep the notes under ${NOTES_MAX} characters` }, { status: 400 });
    const context = typeof b.context === "string" ? b.context.slice(0, 200) : "";

    const now = Date.now();
    const mine = (recent.get(me.id) ?? []).filter((t) => now - t < WINDOW);
    if (mine.length >= LIMIT) return NextResponse.json({ error: "Too many AI fills just now. Try again in a few minutes." }, { status: 429 });
    recent.set(me.id, [...mine, now]);

    try {
        return NextResponse.json(await fillFromNotes(notes, context));
    } catch (e) {
        console.error("[call smart-fill]", e);
        return NextResponse.json({ error: "Could not read the notes right now. Fill the form by hand." }, { status: 502 });
    }
}
