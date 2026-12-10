// ─── New job emails, shared across the page (browser only) ──
// GmailJobWatcher fills this from /api/ta/gmail-jobs/watch (no AI involved); the sidebar's
// "Create Job" counter, the Create Job page and the Gmail dialog read it.

import { useSyncExternalStore } from "react";

export interface PendingJobEmail { uid: number; messageId: string; subject: string; fromName: string; fromAddress: string; date: string | null }
export interface JobEmailWatch { connected: boolean; count: number; pending: PendingJobEmail[]; checkedAt?: string }

let state: JobEmailWatch = { connected: false, count: 0, pending: [] };
const listeners = new Set<() => void>();
let refresher: ((force?: boolean) => Promise<void>) | null = null;

export function setJobEmailWatch(next: JobEmailWatch) {
    state = next;
    listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const SERVER: JobEmailWatch = { connected: false, count: 0, pending: [] };

/** The latest count and list of job emails waiting to become jobs. */
export const useJobEmailWatch = () => useSyncExternalStore(subscribe, () => state, () => SERVER);

/** Asks the watcher to check again now (after a job is created from an email, or one is dismissed). */
export const refreshJobEmails = (force = true) => refresher?.(force) ?? Promise.resolve();
export const registerJobEmailRefresher = (fn: ((force?: boolean) => Promise<void>) | null) => { refresher = fn; };

/** Marks an email as "not a job" (or every email so far, with "all"), so it stops being counted. */
export async function dismissJobEmail(messageId: string | "all") {
    await fetch("/api/ta/gmail-jobs/watch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(messageId === "all" ? { dismissAll: true } : { dismiss: messageId }),
    });
    setJobEmailWatch(messageId === "all"
        ? { ...state, count: 0, pending: [] }
        : { ...state, count: Math.max(0, state.count - 1), pending: state.pending.filter((p) => p.messageId !== messageId) });
}
