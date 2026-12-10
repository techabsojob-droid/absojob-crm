"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { registerJobEmailRefresher, setJobEmailWatch, type JobEmailWatch, type PendingJobEmail } from "@/components/shared/job-email-store";

const EVERY_MS = 2 * 60_000;

/**
 * Checks the manager's Gmail for new job emails every 2 minutes while the tab is open
 * (only the list of emails: no email is opened and no AI tokens are used). A new one shows
 * a toast, and the count appears on "Create Job" in the sidebar.
 */
export default function GmailJobWatcher() {
    const router = useRouter();
    useEffect(() => {
        let alive = true;
        let busy = false;
        const check = async (force = false) => {
            if (busy || document.visibilityState !== "visible") return;
            busy = true;
            try {
                const res = await fetch(`/api/ta/gmail-jobs/watch${force ? "?force=1" : ""}`);
                if (!res.ok || !alive) return;
                const d = (await res.json()) as JobEmailWatch & { fresh: PendingJobEmail[] };
                setJobEmailWatch({ connected: d.connected, count: d.count, pending: d.pending, checkedAt: d.checkedAt });
                const fresh = d.fresh ?? [];
                if (fresh.length) {
                    const open = () => router.push(`/ta/requisitions/new?gmail=${Date.now()}`);
                    toast(fresh.length === 1 ? "New job email" : `${fresh.length} new job emails`, {
                        description: fresh.length === 1 ? `${fresh[0].subject} · ${fresh[0].fromName || fresh[0].fromAddress}` : fresh.slice(0, 3).map((m) => m.subject).join(" · "),
                        action: { label: "Create job", onClick: open },
                        duration: 12_000,
                    });
                }
            } catch { /* the counter is optional */ } finally {
                busy = false;
            }
        };
        registerJobEmailRefresher(check);
        check();
        const t = setInterval(() => check(), EVERY_MS);
        const onVisible = () => { if (document.visibilityState === "visible") check(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", onVisible); registerJobEmailRefresher(null); };
    }, [router]);
    return null;
}
