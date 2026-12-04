// In-memory limit per IP for public (signed-out) endpoints. Per server instance, so it slows abuse down rather than stopping it outright.
// Keep limits generous: Indian mobile networks put many people behind one IP.
const hits = new Map<string, number[]>();

export function tooMany(request: Request, bucket: string, max: number, windowMs = 10 * 60_000): boolean {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > windowMs) hits.delete(k);
    const key = `${bucket}:${ip}`;
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return true;
    hits.set(key, [...recent, now]);
    return false;
}
