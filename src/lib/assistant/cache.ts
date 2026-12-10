// ─── Assistant cache (server only) ──
// Saves AI tokens: a question the same person asked a few minutes ago is answered
// from here instead of calling the AI again.
//  • Supabase: table crm.assistant_cache (created on first use), shared by every server instance.
//  • CRM_DATA_SOURCE=mock or no database: an in-memory map in this server process.
// Answers are per person (they depend on what that person may see) and expire quickly,
// and any change the person makes through the assistant clears their cached answers.

import { createHash } from "node:crypto";
import { dbEnabled } from "@/lib/db/sync";
import { pool } from "@/lib/db/pool";

const memory = new Map<string, { value: unknown; expires: number; userId: string }>();
let tableReady: Promise<boolean> | null = null;

function ensureTable(): Promise<boolean> {
    tableReady ??= pool()
        .query(`create table if not exists crm.assistant_cache (
            key text primary key,
            user_id text not null,
            value jsonb not null,
            expires_at timestamptz not null,
            created_at timestamptz not null default now()
        );
        create index if not exists assistant_cache_user_idx on crm.assistant_cache (user_id);
        create index if not exists assistant_cache_expiry_idx on crm.assistant_cache (expires_at);`)
        .then(() => true)
        .catch((e) => {
            console.error("[assistant-cache] table setup failed, using memory:", e.message);
            tableReady = null;
            return false;
        });
    return tableReady;
}

const dbCache = () => dbEnabled() && !!process.env.DATABASE_URL;

/** Same question, ignoring case, spacing and trailing punctuation. */
export function questionKey(userId: string, question: string): string {
    const norm = question.toLowerCase().replace(/\s+/g, " ").replace(/[?.!\s]+$/, "").trim();
    return createHash("sha256").update(`${userId}\n${norm}`).digest("hex");
}

export async function cacheGet<T>(key: string): Promise<T | null> {
    if (dbCache() && (await ensureTable())) {
        try {
            const r = await pool().query("select value from crm.assistant_cache where key = $1 and expires_at > now()", [key]);
            return (r.rows[0]?.value as T) ?? null;
        } catch { /* fall through to memory */ }
    }
    const hit = memory.get(key);
    if (!hit) return null;
    if (hit.expires < Date.now()) { memory.delete(key); return null; }
    return hit.value as T;
}

export async function cacheSet(key: string, userId: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (dbCache() && (await ensureTable())) {
        try {
            await pool().query(
                `insert into crm.assistant_cache (key, user_id, value, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))
                 on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at, created_at = now()`,
                [key, userId, JSON.stringify(value), ttlSeconds],
            );
            // Light housekeeping: now and then drop expired rows
            if (Math.random() < 0.05) pool().query("delete from crm.assistant_cache where expires_at < now()").catch(() => {});
            return;
        } catch { /* fall through to memory */ }
    }
    if (memory.size > 2000) for (const [k, v] of memory) if (v.expires < Date.now()) memory.delete(k);
    memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000, userId });
}

/** Forget everything cached for one person (after they changed something). */
export async function cacheClearUser(userId: string): Promise<void> {
    for (const [k, v] of memory) if (v.userId === userId) memory.delete(k);
    if (dbCache() && (await ensureTable())) {
        await pool().query("delete from crm.assistant_cache where user_id = $1", [userId]).catch(() => {});
    }
}
