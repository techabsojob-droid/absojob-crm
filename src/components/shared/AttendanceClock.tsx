"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Home, LogIn, LogOut, Pause, Play, Utensils } from "lucide-react";
import { ModalShell } from "@/components/shared/ui";
import { requestLockDetection, useAwayTracker } from "@/components/shared/useAwayTracker";
import { useAct } from "@/components/finance/kit";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LUNCH_LIMIT_MINUTES, fmtDuration, lunchEndsAt, lunchLeftMs, openBreak, pausedMs, workedMs } from "@/lib/attendance-time";
import type { AttendanceRecord } from "@/lib/types";

interface Today {
    today: {
        holiday: string | null; weekOff: boolean; wfhAllowed: boolean;
        onLeave: { type: string; halfDay: string | null } | null;
        record: AttendanceRecord | null;
    };
}

const btn = "h-8 px-2.5 rounded-md text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50";

/** Check-out ends the day for good, so it is always confirmed. */
export function CheckOutDialog({ record, pending, onClose, onConfirm }: { record: Pick<AttendanceRecord, "checkIn" | "checkOut" | "breaks">; pending: boolean; onClose: () => void; onConfirm: () => void }) {
    const [at] = useState(() => Date.now());
    return (
        <ModalShell title="Check out for today?" onClose={onClose}>
            <p className="text-sm text-neutral-600">You have worked <b className="text-neutral-900">{fmtDuration(workedMs(record, at))}</b>, with {fmtDuration(pausedMs(record, at))} paused.</p>
            <p className="text-sm text-neutral-600 mt-2">You can check in and out only once a day. Just stepping away? Use <b className="text-neutral-900">Pause</b> instead.</p>
            <div className="flex justify-end gap-2 mt-5">
                <button type="button" onClick={onClose} className={`${btn} border border-neutral-200 text-neutral-700 hover:bg-neutral-50`}>Keep working</button>
                <button type="button" disabled={pending} onClick={onConfirm} className={`${btn} bg-primary text-white hover:bg-primary-dark`}><LogOut size={14} /> Check out</button>
            </div>
        </ModalShell>
    );
}

/** Check in, lunch, pause and check out with a running timer: part of the top bar on every page. */
export default function AttendanceClock() {
    const { user } = useAuth();
    const enabled = !!user && user.role !== "AGENT"; // partners have no attendance
    // Same query as the attendance page's current month, so both always agree
    const { data } = useQuery<Today>({ queryKey: ["my-attendance", null], queryFn: () => api("/api/portal/attendance"), refetchInterval: 60_000, enabled });
    const act = useAct("/api/portal/attendance", "POST", ["my-attendance", "portal-dashboard"]);
    const [confirming, setConfirming] = useState(false);
    const [now, setNow] = useState(() => Date.now());

    const today = data?.today;
    const rec = today?.record;
    const working = !!rec?.checkIn && !rec.checkOut;
    useAwayTracker(enabled ? user.id : undefined, working);
    useEffect(() => {
        if (!working) return;
        const t = setInterval(() => setNow(Date.now()), 10_000);
        return () => clearInterval(t);
    }, [working]);

    const at = Math.max(now, rec?.checkIn ? Date.parse(rec.checkIn) : 0);
    const running = openBreak(rec, at);
    const lunchEnd = rec && running?.type === "LUNCH" ? lunchEndsAt(rec, running) : null;

    // The clock runs again by itself when the lunch limit is reached
    const qc = useQueryClient();
    useEffect(() => {
        if (lunchEnd === null) return;
        const t = setTimeout(() => {
            setNow(Date.now());
            toast.info(`${LUNCH_LIMIT_MINUTES} minutes of lunch are over. Your clock is running again.`, { id: "lunch-over" });
            qc.invalidateQueries({ queryKey: ["my-attendance"] });
        }, Math.max(0, lunchEnd - Date.now()) + 500);
        return () => clearTimeout(t);
    }, [lunchEnd, qc]);

    if (!enabled || !today) return null;

    const lunchUsed = lunchLeftMs(rec) < 60_000;
    const punch = (action: string, mode?: "OFFICE" | "WFH") => act.mutate({ action, mode }, { onSuccess: () => { setNow(Date.now()); setConfirming(false); } });
    const checkIn = (mode: "OFFICE" | "WFH") => { requestLockDetection(); punch("check_in", mode); };

    let content: React.ReactNode;
    if (!rec?.checkIn) {
        content = today.onLeave && !today.onLeave.halfDay
            ? <span className="text-[13px] text-neutral-500">On leave today</span>
            : (
                <>
                    {(today.holiday || today.weekOff) && <span className="text-xs text-neutral-500">{today.holiday ?? "Week off"}</span>}
                    <button type="button" disabled={act.isPending} onClick={() => checkIn("OFFICE")} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}><LogIn size={14} /> Check in</button>
                    {today.wfhAllowed && <button type="button" disabled={act.isPending} onClick={() => checkIn("WFH")} className={`${btn} border border-neutral-200 text-neutral-700 hover:bg-neutral-50`}><Home size={14} /> WFH</button>}
                </>
            );
    } else if (rec.checkOut) {
        content = <span title="You can check in and out only once a day" className="text-[13px] text-neutral-600 whitespace-nowrap">Checked out · <b className="font-semibold text-neutral-800">{fmtDuration(workedMs(rec))}</b> worked</span>;
    } else {
        content = (
            <>
                <span title={`Paused so far: ${fmtDuration(pausedMs(rec, at))}`} className={`inline-flex items-center gap-1.5 text-[13px] font-semibold tabular-nums whitespace-nowrap ${running ? "text-amber-700" : "text-neutral-800"}`}>
                    <span className={`w-2 h-2 rounded-full ${running ? "bg-amber-500" : "bg-emerald-500"}`} />
                    {!running ? fmtDuration(workedMs(rec, at))
                        : lunchEnd !== null ? `Lunch · ${Math.ceil((lunchEnd - at) / 60_000)}m left`
                        : `Paused ${fmtDuration(Math.max(0, at - Date.parse(running.start)))}`}
                </span>
                {running
                    ? <button type="button" disabled={act.isPending} onClick={() => punch("resume")} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}><Play size={14} /> Resume</button>
                    : (
                        <>
                            <button type="button" disabled={act.isPending || lunchUsed} title={lunchUsed ? `Today's ${LUNCH_LIMIT_MINUTES} minutes of lunch are used up` : `${Math.floor(lunchLeftMs(rec) / 60_000)} min of lunch left today`} onClick={() => punch("lunch_start")} className={`${btn} border border-neutral-200 text-neutral-700 hover:bg-neutral-50`}><Utensils size={14} className="max-sm:hidden" /> Lunch</button>
                            <button type="button" disabled={act.isPending} title="Stop the clock while you step away" onClick={() => punch("pause_start")} className={`${btn} border border-neutral-200 text-neutral-700 hover:bg-neutral-50`}><Pause size={14} className="max-sm:hidden" /> Pause</button>
                        </>
                    )}
                <button type="button" disabled={act.isPending} onClick={() => setConfirming(true)} className={`${btn} border border-neutral-200 text-neutral-700 hover:bg-neutral-50`}><LogOut size={14} className="max-sm:hidden" /> Check out</button>
            </>
        );
    }

    return (
        <>
            {/* Inside the top bar when there is room, otherwise a strip right below it */}
            <div role="group" aria-label="Attendance"
                className="flex items-center gap-2 shrink-0 max-xl:absolute max-xl:inset-x-0 max-xl:top-full max-xl:h-[var(--clock-strip)] max-xl:px-4 max-xl:md:px-6 max-xl:bg-white max-xl:border-b max-xl:border-neutral-200">
                {content}
            </div>
            {confirming && rec && <CheckOutDialog record={rec} pending={act.isPending} onClose={() => setConfirming(false)} onConfirm={() => punch("check_out")} />}
        </>
    );
}
