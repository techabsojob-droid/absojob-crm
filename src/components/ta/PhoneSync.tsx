"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, PhoneIncoming, PhoneMissed, PhoneOutgoing, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import { ModalShell, SectionCard } from "@/components/shared/ui";
import { api } from "@/lib/api";
import type { CallPrefill } from "@/components/ta/CallLog";

interface InboxItem {
    id: string; phone: string; contactName: string | null; calledAt: string; durationSecs: number;
    direction: "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED"; match: { kind: "CLIENT"; id: string; label: string } | null;
}
interface PhoneData {
    devices: { id: string; name: string; pairedAt: string; lastSyncAt: string | null }[];
    pairing: { expiresAt: string } | null;
    inbox: InboxItem[];
    feedbackPending: number;
    apkUrl: string | null;
    serverUrl: string | null;
}
export interface PhoneLogRequest { phone: string; personName?: string; callPrefill: CallPrefill; extraBody: Record<string, unknown> }

const ago = (iso: string | null) => {
    if (!iso) return "not yet";
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const secs = (s: number) => (s ? `${Math.floor(s / 60)}m ${s % 60}s` : "");
const DIR = {
    INCOMING: { icon: PhoneIncoming, label: "Incoming", cls: "text-emerald-600" },
    OUTGOING: { icon: PhoneOutgoing, label: "Outgoing", cls: "text-navy" },
    MISSED: { icon: PhoneMissed, label: "Missed", cls: "text-red-600" },
    REJECTED: { icon: PhoneMissed, label: "Declined", cls: "text-neutral-500" },
} as const;

/** A phone call as the log form's fields. */
const prefillOf = (i: InboxItem): CallPrefill => {
    const d = new Date(i.calledAt);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return {
        calledAt: d.toISOString().slice(0, 16), durationMins: i.durationSecs ? String(Math.max(1, Math.round(i.durationSecs / 60))) : "",
        callType: i.direction === "OUTGOING" ? "OUTGOING" : "INCOMING", callStatus: i.durationSecs > 0 ? "CONNECTED" : "NOT_ANSWERED",
    };
};

/**
 * Calls page: the recruiter's Android phone sends its call log here. Calls with candidates and earlier
 * outside contacts are logged by themselves; new numbers wait in this list to be logged or ignored.
 */
export default function PhoneSync({ onLogOutside }: { onLogOutside: (r: PhoneLogRequest) => void }) {
    const qc = useQueryClient();
    const { data } = useQuery<PhoneData>({ queryKey: ["ta-phone"], queryFn: () => api("/api/ta/phone"), refetchInterval: 60_000 });
    const [connect, setConnect] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const refresh = () => qc.invalidateQueries({ queryKey: ["ta-phone"] });
    const ignore = useMutation({
        mutationFn: (v: { id?: string; phone?: string }) => api<{ removed: number }>("/api/ta/phone", "POST", { action: "ignore", ...v }),
        onSuccess: () => refresh(),
        onError: (e: Error) => toast.error(e.message),
    });
    const remove = useMutation({
        mutationFn: (id: string) => api(`/api/ta/phone?deviceId=${encodeURIComponent(id)}`, "DELETE"),
        onSuccess: () => { refresh(); toast.success("Phone disconnected. It can no longer send calls."); },
        onError: (e: Error) => toast.error(e.message),
    });
    if (!data) return null;

    const items = showAll ? data.inbox : data.inbox.slice(0, 6);
    return (
        <>
            {data.devices.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-dashed border-navy/30 bg-navy/[0.03]">
                    <div className="flex items-start gap-3">
                        <Smartphone size={20} className="text-navy mt-0.5 shrink-0" />
                        <div>
                            <p className="text-sm font-semibold text-neutral-900">Log calls from your Android phone by themselves</p>
                            <p className="text-xs text-neutral-600">Connect your phone once. Calls with candidates already in the CRM get logged on their own; new numbers come here for you to log.</p>
                        </div>
                    </div>
                    <button type="button" onClick={() => setConnect(true)} className="px-3 py-2 rounded-md bg-primary text-white text-xs font-medium flex items-center gap-1.5"><Smartphone size={13} /> Connect phone</button>
                </div>
            ) : (
                <SectionCard
                    title={data.inbox.length ? `From your phone · ${data.inbox.length} to check` : "From your phone"}
                    subtitle={data.inbox.length ? "These numbers are not in the CRM. Log the work calls; ignore the personal ones (they are deleted after 14 days)." : "All caught up. Calls with candidates are being logged by themselves."}
                    action={
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            {data.devices.map((d) => (
                                <span key={d.id} className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    <Smartphone size={12} /> {d.name} · synced {ago(d.lastSyncAt)}
                                    <button type="button" aria-label={`Disconnect ${d.name}`} className="text-emerald-700 hover:text-red-700" onClick={() => { if (window.confirm(`Disconnect "${d.name}"? It will stop sending calls.`)) remove.mutate(d.id); }}><X size={12} /></button>
                                </span>
                            ))}
                            <button type="button" onClick={() => setConnect(true)} className="text-navy hover:underline">+ Connect another</button>
                        </div>
                    }
                >
                    {data.feedbackPending > 0 && (
                        <p className="mb-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                            {data.feedbackPending} connected call{data.feedbackPending > 1 ? "s were" : " was"} logged from your phone without feedback. Open the call below (marked “From phone · add feedback”) and press <b>Add feedback</b>.
                        </p>
                    )}
                    {data.inbox.length > 0 && (
                        <ul className="divide-y divide-neutral-100 text-xs">
                            {items.map((i) => {
                                const d = DIR[i.direction];
                                return (
                                    <li key={i.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <d.icon size={14} className={`${d.cls} shrink-0`} aria-label={d.label} />
                                            <div className="min-w-0">
                                                <p className="font-semibold text-neutral-900 truncate">{i.contactName || i.phone}{i.contactName && <span className="font-normal text-neutral-500"> · {i.phone}</span>}</p>
                                                <p className="text-neutral-500">{d.label} · {when(i.calledAt)}{i.durationSecs ? ` · ${secs(i.durationSecs)}` : ""}{i.match ? <> · <span className="text-navy font-medium">Client: {i.match.label}</span></> : ""}</p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <a href={`tel:${i.phone}`} className="h-7 px-2 rounded-md border border-neutral-200 flex items-center text-neutral-600 hover:text-navy">Call</a>
                                            <button type="button" className="h-7 px-2.5 rounded-md bg-primary text-white font-medium" onClick={() => onLogOutside({ phone: i.phone, personName: i.match ? undefined : i.contactName ?? undefined, callPrefill: prefillOf(i), extraBody: { phoneInboxId: i.id } })}>Log call</button>
                                            <button type="button" className="h-7 px-2 rounded-md border border-neutral-200 text-neutral-600 hover:bg-neutral-50" onClick={() => ignore.mutate({ id: i.id })}>Ignore</button>
                                            <button type="button" title="Hide every call with this number" className="h-7 px-2 rounded-md text-neutral-400 hover:text-neutral-700" onClick={() => ignore.mutate({ phone: i.phone })}>Personal</button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {data.inbox.length > 6 && <button type="button" onClick={() => setShowAll(!showAll)} className="mt-2 text-xs font-medium text-navy">{showAll ? "Show fewer" : `Show all ${data.inbox.length}`}</button>}
                </SectionCard>
            )}
            {connect && <ConnectPhone apkUrl={data.apkUrl} serverUrl={data.serverUrl} devices={data.devices.length} onClose={() => { setConnect(false); refresh(); }} />}
        </>
    );
}

function ConnectPhone({ apkUrl, serverUrl, devices, onClose }: { apkUrl: string | null; serverUrl: string | null; devices: number; onClose: () => void }) {
    const qc = useQueryClient();
    const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
    const get = useMutation({
        mutationFn: () => api<{ code: string; expiresAt: string }>("/api/ta/phone", "POST", { action: "code" }),
        onSuccess: (r) => setCode(r),
        onError: (e: Error) => toast.error(e.message),
    });
    // Watch for the phone to connect while the code is on screen
    useQuery<PhoneData>({ queryKey: ["ta-phone"], queryFn: () => api("/api/ta/phone"), refetchInterval: code ? 4000 : false, enabled: !!code });
    const startDevices = useRef(devices);
    useEffect(() => {
        if (devices > startDevices.current) { toast.success("Phone connected. Your calls will now come into the CRM."); onClose(); }
    }, [devices, onClose]);
    const server = serverUrl || (typeof window !== "undefined" ? window.location.origin : "");
    const step = "flex gap-3"; const n = "w-6 h-6 rounded-full bg-navy text-white text-xs font-bold flex items-center justify-center shrink-0";

    return (
        <ModalShell title="Connect your Android phone" onClose={() => { void qc.invalidateQueries({ queryKey: ["ta-phone"] }); onClose(); }}>
            <ol className="space-y-4 text-[13px] text-neutral-700">
                <li className={step}><span className={n}>1</span><div className="space-y-1.5">
                    <p>On your Android phone, install the <b>AbsoJob Calls</b> app.</p>
                    {apkUrl ? (<>
                        <a href={apkUrl} download className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-neutral-300 text-xs font-medium hover:bg-neutral-50"><Download size={13} /> Download the app (APK)</a>
                        <p className="text-[11px] text-neutral-500">Open this page on the phone, or send yourself the link. Android asks to allow “Install unknown apps” once.</p>
                    </>) : (
                        <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">The app isn&apos;t uploaded to the CRM yet. Ask your admin for the AbsoJob Calls APK.</p>
                    )}
                </div></li>
                <li className={step}><span className={n}>2</span><div>
                    <p>Open the app and allow <b>Call logs</b> and <b>Contacts</b> when it asks.</p>
                </div></li>
                <li className={step}><span className={n}>3</span><div className="space-y-2 w-full">
                    <p>In the app, type the CRM address and this code:</p>
                    <p className="text-xs text-neutral-500">CRM address: <b className="text-neutral-800 select-all">{server}</b></p>
                    {code ? (
                        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-center">
                            <p className="text-3xl font-bold tracking-[0.35em] text-neutral-900 select-all" aria-label="Pairing code">{code.code}</p>
                            <p className="text-[11px] text-neutral-500 mt-1">Works once, until {new Date(code.expiresAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. This window updates when the phone connects.</p>
                        </div>
                    ) : (
                        <button type="button" disabled={get.isPending} onClick={() => get.mutate()} className="h-9 px-4 rounded-md bg-primary text-white text-xs font-medium">{get.isPending ? "Getting code…" : "Show my code"}</button>
                    )}
                </div></li>
            </ol>
            <p className="mt-4 text-[11px] text-neutral-500 border-t border-neutral-100 pt-3">
                The app sends only call details (number, time, length, direction), never recordings or messages. Calls to colleagues are skipped, and numbers you don&apos;t log are deleted after 14 days.
            </p>
        </ModalShell>
    );
}
