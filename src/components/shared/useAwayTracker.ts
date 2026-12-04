"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

const TICK_MS = 15_000;
// Browsers slow timers in background tabs to about one a minute, so only a longer silence means sleep
const SLEEP_GAP_MS = 150_000;
const MIN_LOCK_MS = 60_000;
const ALIVE_KEY = "absojob-clock-alive";

interface Gap { from: number; to: number }

// Idle Detection API (Chrome and Edge): tells us when the screen is locked
interface IdleDetectorLike extends EventTarget { screenState: "locked" | "unlocked" | null; start(o: { threshold: number; signal: AbortSignal }): Promise<void> }
type IdleDetectorCtor = { new(): IdleDetectorLike; requestPermission(): Promise<"granted" | "denied"> };
const idleDetector = () => (window as unknown as { IdleDetector?: IdleDetectorCtor }).IdleDetector;

/** Ask to be told about screen lock. Must be called from a click; browsers without support ignore it. */
export function requestLockDetection() {
    idleDetector()?.requestPermission().catch(() => {});
}

/**
 * While `active`, notices when this computer was asleep or its screen locked and takes that
 * time off the attendance clock. A sleeping computer can't send anything, so the gap is
 * reported on return, and kept in localStorage until the server has it.
 */
export function useAwayTracker(userId: string | undefined, active: boolean) {
    const qc = useQueryClient();
    useEffect(() => {
        // Phones lock all the time while people work on something else: computers only
        if (!userId || !window.matchMedia("(any-pointer: fine)").matches) return;
        const pendingKey = `absojob-clock-away:${userId}`;
        const read = (): Gap[] => { try { return JSON.parse(localStorage.getItem(pendingKey) ?? "[]"); } catch { return []; } };
        const write = (list: Gap[]) => { try { if (list.length) localStorage.setItem(pendingKey, JSON.stringify(list)); else localStorage.removeItem(pendingKey); } catch { /* storage blocked */ } };

        let sending = false;
        const send = async () => {
            if (sending) return;
            sending = true;
            try {
                for (const gap of read()) {
                    const res = await fetch("/api/portal/attendance", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "away", from: new Date(gap.from).toISOString(), to: new Date(gap.to).toISOString() }),
                    });
                    // Signed out or server trouble: keep it and try again later
                    if (res.status === 401 || res.status >= 500) return;
                    write(read().filter((g) => g.from !== gap.from || g.to !== gap.to));
                    const minutes = res.ok ? (await res.json()).minutes : 0;
                    if (minutes > 0) {
                        toast.info(`Clock paused for ${minutes} min while your computer was asleep or locked`);
                        qc.invalidateQueries({ queryKey: ["my-attendance"] });
                        qc.invalidateQueries({ queryKey: ["portal-dashboard"] });
                    }
                }
            } catch { /* offline right after waking: the next tick retries */ } finally { sending = false; }
        };
        void send();
        if (!active) return;

        const report = (from: number, to: number) => { write([...read(), { from, to }]); void send(); };

        // Sleep: no tab of ours has run for a while
        const safari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
        let last = Date.now();
        let lastRun = performance.now();
        let frozen = false;
        let lockedAt: number | null = null;
        const tick = () => {
            const now = Date.now(), run = performance.now();
            let alive = last;
            try { alive = Math.max(last, Number(localStorage.getItem(ALIVE_KEY)) || 0); localStorage.setItem(ALIVE_KEY, String(now)); } catch { /* storage blocked */ }
            const gap = now - alive;
            // On some systems the page's own clock stops during sleep, which proves it. Otherwise rely on
            // the silence, unless the browser merely suspended this background tab.
            const clockStopped = now - last - (run - lastRun) > SLEEP_GAP_MS;
            if (gap > SLEEP_GAP_MS && lockedAt === null && (clockStopped || (!frozen && !safari))) report(alive, now);
            else if (read().length) void send();
            last = now;
            lastRun = run;
            frozen = false;
        };
        const onFreeze = () => { frozen = true; };
        const timer = setInterval(tick, TICK_MS);
        document.addEventListener("freeze", onFreeze);
        document.addEventListener("visibilitychange", tick);

        // Screen lock, once allowed
        const stop = new AbortController();
        let watching = false;
        const watchLock = async () => {
            const Detector = idleDetector();
            if (!Detector || watching || stop.signal.aborted) return;
            watching = true;
            try {
                const d = new Detector();
                d.addEventListener("change", () => {
                    if (d.screenState === "locked") lockedAt ??= Date.now();
                    else if (lockedAt !== null) {
                        const from = lockedAt, now = Date.now();
                        lockedAt = null;
                        last = now;
                        lastRun = performance.now();
                        if (now - from >= MIN_LOCK_MS) report(from, now);
                    }
                });
                await d.start({ threshold: 60_000, signal: stop.signal });
            } catch { watching = false; }
        };
        let permission: PermissionStatus | null = null;
        const onPermission = () => { if (permission?.state === "granted") void watchLock(); };
        if (idleDetector()) {
            navigator.permissions.query({ name: "idle-detection" as PermissionName }).then((p) => {
                if (stop.signal.aborted) return;
                permission = p;
                p.addEventListener("change", onPermission);
                onPermission();
            }).catch(() => {});
        }

        return () => {
            clearInterval(timer);
            document.removeEventListener("freeze", onFreeze);
            document.removeEventListener("visibilitychange", tick);
            permission?.removeEventListener("change", onPermission);
            stop.abort();
        };
    }, [userId, active, qc]);
}
