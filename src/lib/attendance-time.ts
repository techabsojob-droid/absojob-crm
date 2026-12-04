// ─── Worked time (shared by the server and the attendance clock) ─
// Worked time = check-in → check-out, minus lunch, pauses and time the computer was asleep or locked.

import type { AttendanceBreak, AttendanceRecord } from "@/lib/types";

type Punches = Pick<AttendanceRecord, "checkIn" | "checkOut" | "breaks">;

/** Lunch allowed per day, in one go or split. After this the clock runs again by itself. */
export const LUNCH_LIMIT_MINUTES = 30;

/** Lunch time still available today, not counting a lunch that is running now. */
export function lunchLeftMs(rec: Punches | null | undefined): number {
    const used = (rec?.breaks ?? []).reduce((ms, b) => (b.type === "LUNCH" && b.end ? ms + Date.parse(b.end) - Date.parse(b.start) : ms), 0);
    return Math.max(0, LUNCH_LIMIT_MINUTES * 60_000 - used);
}

/** When a lunch without an end stops counting: the moment the daily limit is used up. */
export function lunchEndsAt(rec: Punches, lunch: AttendanceBreak): number {
    return Date.parse(lunch.start) + lunchLeftMs(rec);
}

/** Paused time between check-in and check-out (or `now`). Overlapping pauses count once. */
export function pausedMs(rec: Punches, now = Date.now()): number {
    if (!rec.checkIn) return 0;
    const from = Date.parse(rec.checkIn);
    const to = rec.checkOut ? Date.parse(rec.checkOut) : now;
    const spans = (rec.breaks ?? [])
        .map((b) => [Math.max(from, Date.parse(b.start)), Math.min(to, b.end ? Date.parse(b.end) : b.type === "LUNCH" ? lunchEndsAt(rec, b) : to)])
        .filter(([s, e]) => e > s)
        .sort((a, b) => a[0] - b[0]);
    let total = 0;
    let reached = from;
    for (const [s, e] of spans) {
        total += Math.max(0, e - Math.max(s, reached));
        reached = Math.max(reached, e);
    }
    return total;
}

export function workedMs(rec: Punches, now = Date.now()): number {
    if (!rec.checkIn) return 0;
    const to = rec.checkOut ? Date.parse(rec.checkOut) : now;
    return Math.max(0, to - Date.parse(rec.checkIn) - pausedMs(rec, now));
}

/** The lunch or pause running right now, if any (not a lunch that has reached the limit). */
export function openBreak(rec: Punches | null | undefined, now = Date.now()): AttendanceBreak | undefined {
    return !rec || rec.checkOut ? undefined : rec.breaks?.find((b) => !b.end && (b.type !== "LUNCH" || now < lunchEndsAt(rec, b)));
}

/** "3h 05m" / "12m" */
export function fmtDuration(ms: number): string {
    const m = Math.floor(ms / 60_000);
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
