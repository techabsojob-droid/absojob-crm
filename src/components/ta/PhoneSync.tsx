"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, PhoneIncoming, PhoneMissed, PhoneOutgoing, Settings2, Smartphone, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ModalShell, SectionCard } from "@/components/shared/ui";
import { api } from "@/lib/api";

export interface QueueItem { kind: "candidate" | "outside"; id: string; personId: string | null; name: string; phone: string; job: string | null; calledAt: string; durationMins: number | null; callType: string }
export interface InboxItem {
    id: string; phone: string; contactName: string | null; calledAt: string; durationSecs: number;
    direction: "INCOMING" | "OUTGOING" | "MISSED" | "REJECTED"; match: { kind: "CLIENT"; id: string; label: string } | null;
}
interface PhoneData {
    devices: { id: string; name: string; pairedAt: string; lastSyncAt: string | null }[];
    skipSavedContacts: boolean;
    queue: QueueItem[];
    inbox: InboxItem[];
    apkUrl: string | null;
    serverUrl: string | null;
}

const ago = (iso: string | null) => {
    if (!iso) return "not yet";
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const DIR = {
    INCOMING: { icon: PhoneIncoming, label: "Incoming", cls: "text-emerald-600" },
    OUTGOING: { icon: PhoneOutgoing, label: "Outgoing", cls: "text-navy" },
    MISSED: { icon: PhoneMissed, label: "Missed", cls: "text-red-600" },
    REJECTED: { icon: PhoneMissed, label: "Declined", cls: "text-neutral-500" },
} as const;

/**
 * Calls page, top: calls from the recruiter's Android phone that need a word. People the CRM knows were
 * logged by themselves and need one tap for the result; new numbers need a name, where the number came
 * from and the result. The full call form stays available ("More").
 */
export default function PhoneSync({ onFillKnown, onFillNew }: { onFillKnown: (q: QueueItem) => void; onFillNew: (i: InboxItem) => void }) {
    const qc = useQueryClient();
    const { data } = useQuery<PhoneData>({ queryKey: ["ta-phone"], queryFn: () => api("/api/ta/phone"), refetchInterval: 30_000 });
    const [connect, setConnect] = useState(false);
    const [settings, setSettings] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const refresh = () => {
        void qc.invalidateQueries({ queryKey: ["ta-phone"] });
        for (const k of ["ta-calls-log", "ta-external-calls", "ta-follow-ups", "cand-calls"]) void qc.invalidateQueries({ queryKey: [k] });
    };
    const post = useMutation({
        mutationFn: (v: Record<string, unknown>) => api<{ ok: boolean; calls?: number; review?: number; reminders?: number }>("/api/ta/phone", "POST", v),
        onSuccess: (r, v) => {
            refresh();
            if (v.action === "wipe") toast.success(`Deleted: ${r.calls ?? 0} calls and ${r.review ?? 0} numbers from your phone. Only new calls will come from now on.`, { duration: 8000 });
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const remove = useMutation({
        mutationFn: (id: string) => api(`/api/ta/phone?deviceId=${encodeURIComponent(id)}`, "DELETE"),
        onSuccess: () => { refresh(); toast.success("Phone disconnected. It can no longer send calls."); },
        onError: (e: Error) => toast.error(e.message),
    });
    if (!data) return null;

    if (data.devices.length === 0) {
        return (
            <>
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-dashed border-navy/30 bg-navy/[0.03]">
                    <div className="flex items-start gap-3">
                        <Smartphone size={20} className="text-navy mt-0.5 shrink-0" />
                        <div>
                            <p className="text-sm font-semibold text-neutral-900">Log calls from your Android phone by themselves</p>
                            <p className="text-xs text-neutral-600">Connect your phone once. Calls with candidates get logged on their own; you only tap the result.</p>
                        </div>
                    </div>
                    <button type="button" onClick={() => setConnect(true)} className="px-3 py-2 rounded-md bg-primary text-white text-xs font-medium flex items-center gap-1.5"><Smartphone size={13} /> Connect phone</button>
                </div>
                {connect && <ConnectPhone apkUrl={data.apkUrl} serverUrl={data.serverUrl} devices={0} onClose={() => { setConnect(false); refresh(); }} />}
            </>
        );
    }

    const total = data.queue.length + data.inbox.length;
    const rows: ({ t: "known"; q: QueueItem; at: string } | { t: "new"; i: InboxItem; at: string })[] = [
        ...data.queue.map((q) => ({ t: "known" as const, q, at: q.calledAt })),
        ...data.inbox.map((i) => ({ t: "new" as const, i, at: i.calledAt })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const shown = showAll ? rows : rows.slice(0, 8);
    const busy = post.isPending;

    return (
        <SectionCard
            title={total ? `Calls to update · ${total}` : "Calls from your phone"}
            subtitle={total ? "Calls made from your phone. Tap the result in one go, or open Full details (you can also just speak what happened)." : "All done. New calls appear here by themselves after each call."}
            action={
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    {data.devices.map((d) => (
                        <span key={d.id} className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <Smartphone size={12} /> {d.name} · synced {ago(d.lastSyncAt)}
                        </span>
                    ))}
                    <button type="button" aria-label="Phone settings" onClick={() => setSettings(true)} className="h-7 w-7 rounded-md border border-neutral-200 flex items-center justify-center text-neutral-500 hover:text-navy"><Settings2 size={14} /></button>
                </div>
            }
        >
            {rows.length > 0 && (
                <ul className="divide-y divide-neutral-100">
                    {shown.map((r) => r.t === "known"
                        ? <KnownRow key={r.q.id} q={r.q} busy={busy} onFill={() => onFillKnown(r.q)} onQuick={(outcome) => post.mutate({ action: "quick", id: r.q.id, outcome }, { onSuccess: (x) => toast.success(`Saved for ${r.q.name}${(x as { followUpDate?: string }).followUpDate ? " · reminder set" : ""}`) })} />
                        : <NewRow key={r.i.id} i={r.i} busy={busy} onFill={() => onFillNew(r.i)} onIgnore={(personal) => post.mutate({ action: "ignore", ...(personal ? { phone: r.i.phone } : { id: r.i.id }) })} />)}
                </ul>
            )}
            {rows.length > 8 && <button type="button" onClick={() => setShowAll(!showAll)} className="mt-2 text-xs font-medium text-navy">{showAll ? "Show fewer" : `Show all ${rows.length}`}</button>}

            {settings && (
                <ModalShell title="Phone settings" onClose={() => setSettings(false)}>
                    <div className="space-y-4 text-[13px]">
                        <ul className="space-y-2">
                            {data.devices.map((d) => (
                                <li key={d.id} className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 px-3 py-2">
                                    <span><b>{d.name}</b><span className="block text-xs text-neutral-500">Connected {when(d.pairedAt)} · synced {ago(d.lastSyncAt)}</span></span>
                                    <button type="button" className="text-xs text-red-700 hover:underline flex items-center gap-1" onClick={() => { if (window.confirm(`Disconnect "${d.name}"? It will stop sending calls.`)) remove.mutate(d.id); }}><X size={12} /> Disconnect</button>
                                </li>
                            ))}
                        </ul>
                        <button type="button" onClick={() => { setSettings(false); setConnect(true); }} className="text-xs text-navy hover:underline">+ Connect another phone</button>
                        <label className="flex items-start gap-2">
                            <input type="checkbox" className="mt-0.5" checked={data.skipSavedContacts} onChange={(e) => post.mutate({ action: "settings", skipSavedContacts: e.target.checked })} />
                            <span>Skip numbers saved in my phone&apos;s contacts<span className="block text-xs text-neutral-500">Family and friends are usually saved. Numbers the CRM knows (candidates, clients) still come in.</span></span>
                        </label>
                        <div className="rounded-md border border-red-200 bg-red-50/50 px-3 py-2.5 space-y-2">
                            <p className="text-xs text-red-900">Personal calls came in? Delete everything your phone sent that you haven&apos;t worked on: numbers to check, calls logged by themselves without a result, and missed-call reminders. Your phone then sends only new calls.</p>
                            <button type="button" disabled={busy} className="h-8 px-3 rounded-md bg-red-600 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                                onClick={() => { if (window.confirm("Delete the calls your phone sent? Calls you already filled in are kept.")) { post.mutate({ action: "wipe" }); setSettings(false); } }}>
                                <Trash2 size={13} /> Delete phone data
                            </button>
                        </div>
                    </div>
                </ModalShell>
            )}
            {connect && <ConnectPhone apkUrl={data.apkUrl} serverUrl={data.serverUrl} devices={data.devices.length} onClose={() => { setConnect(false); refresh(); }} />}
        </SectionCard>
    );
}

/** A call with someone the CRM knows (logged by itself): open the log form to fill it in. */
const QUICK = [
    { id: "INTERESTED", label: "Interested", cls: "text-emerald-700 border-emerald-200 hover:bg-emerald-50" },
    { id: "MAYBE", label: "Maybe", cls: "text-neutral-700 border-neutral-200 hover:bg-neutral-50" },
    { id: "NOT_INTERESTED", label: "Not interested", cls: "text-red-700 border-red-200 hover:bg-red-50" },
    { id: "CALL_BACK", label: "Call back", cls: "text-navy border-navy/20 hover:bg-navy/5" },
] as const;

function KnownRow({ q, busy, onFill, onQuick }: { q: QueueItem; busy: boolean; onFill: () => void; onQuick: (outcome: string) => void }) {
    const d = q.callType === "INCOMING" ? DIR.INCOMING : DIR.OUTGOING;
    return (
        <li className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
                <d.icon size={14} className={`${d.cls} shrink-0`} aria-label={d.label} />
                <p className="min-w-0"><span className="font-semibold text-neutral-900">{q.name}</span>
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">{q.kind === "candidate" ? "In database" : "Called before"}</span>
                    <span className="block text-neutral-500">{q.phone} · {d.label} · {when(q.calledAt)}{q.durationMins ? ` · ${q.durationMins} min` : ""}{q.job ? ` · ${q.job}` : ""}</span></p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                {QUICK.map((o) => (
                    <button key={o.id} type="button" disabled={busy} onClick={() => onQuick(o.id)} title="Save in one tap (sets a reminder where it makes sense)"
                        className={`h-8 px-2.5 rounded-md border bg-white font-medium disabled:opacity-50 ${o.cls}`}>{o.label}</button>
                ))}
                <button type="button" onClick={onFill} className="h-8 px-3 rounded-md bg-primary text-white font-medium">Full details</button>
            </div>
        </li>
    );
}

/** A new number: open the log form with the number (and the name saved on the phone) filled in. */
function NewRow({ i, busy, onFill, onIgnore }: { i: InboxItem; busy: boolean; onFill: () => void; onIgnore: (personal: boolean) => void }) {
    const d = DIR[i.direction];
    return (
        <li className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
                <d.icon size={14} className={`${d.cls} shrink-0`} aria-label={d.label} />
                <p className="min-w-0"><span className="font-semibold text-neutral-900">{i.contactName && !i.match ? i.contactName : i.phone}</span>
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-semibold">{i.match ? `Client: ${i.match.label}` : "New number"}</span>
                    <span className="block text-neutral-500">{i.contactName && !i.match ? `${i.phone} · ` : ""}{d.label} · {when(i.calledAt)}{i.durationSecs ? ` · ${Math.floor(i.durationSecs / 60)}m ${i.durationSecs % 60}s` : ""}</span></p>
            </div>
            <div className="flex items-center gap-2">
                <button type="button" disabled={busy} onClick={() => onIgnore(true)} title="Not a work call: hide every call with this number" className="h-8 px-2.5 rounded-md border border-neutral-200 text-neutral-600 hover:bg-neutral-50">Personal</button>
                <button type="button" onClick={onFill} className="h-8 px-3 rounded-md bg-primary text-white font-medium">Fill details</button>
            </div>
        </li>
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
                    <p>Open the app, allow <b>Call logs</b>, and allow it to run in the background when it asks. After that it sends calls by itself, you never need to open it.</p>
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
                Only calls made after you connect are sent. The app sends call details (number, time, length, direction) and, if you allow it, where the phone was when the call ended. Never recordings or messages. Numbers saved in your phone&apos;s contacts (family, friends) and colleagues are skipped unless the CRM knows them. New numbers you don&apos;t log are deleted after 14 days.
            </p>
        </ModalShell>
    );
}
