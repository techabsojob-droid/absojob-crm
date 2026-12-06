"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, Clock, Copy, Minus, Plus, RotateCcw, Send } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, ModalShell } from "@/components/shared/ui";
import { SkeletonPulse } from "@/components/shared/UIStates";
import WhatsAppIcon from "@/components/shared/WhatsAppIcon";
import MyEmailAccount from "@/components/shared/MyEmailAccount";
import { btn, inputCls } from "@/components/finance/kit";
import { api } from "@/lib/api";
import {
    AUTO_LISTS, STAT_TILES, emptyManual, reportText, showsRecruitment, PROFILES,
    type AutoListKey, type DailyAuto, type DailyManual, type DailyReportData, type ReportItem, type ReportProfile,
} from "@/lib/daily-report";

interface ReportResponse {
    day: string; dayLabel: string; today: string;
    user: { id: string; name: string; role: string }; own: boolean; profile: ReportProfile;
    auto: DailyAuto;
    jobs: { id: string; title: string; touched: boolean }[];
    saved: { at: string; report: DailyReportData } | null;
    previous: { day: string; manual: DailyManual } | null;
    recipients: { label: string; email: string; phone: string | null }[];
    emailReady: boolean; canManage: boolean;
}
interface TeamResponse {
    day: string; dayLabel: string; sent: number;
    people: { id: string; name: string; role: string; sentAt: string | null; checkIn: string | null; checkOut: string | null; workedMins: number; highlights: string }[];
}

const TO_KEY = "absojob-daily-report-to";
const chip = (on: boolean) => `h-8 px-3 rounded-full text-[13px] border transition-colors ${on ? "bg-navy text-white border-navy" : "bg-white text-neutral-700 border-neutral-300 hover:border-neutral-400"}`;
const hm = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "—");
const dur = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The Daily Report page, the same in every portal; `base` is that portal's path to it. */
export default function DailyReportPage({ base }: { base: string }) {
    return <Suspense fallback={<SkeletonPulse className="h-96 w-full" />}><DailyReport base={base} /></Suspense>;
}

function DailyReport({ base }: { base: string }) {
    const sp = useSearchParams();
    const router = useRouter();
    const tab = sp.get("tab") === "team" ? "team" : "mine";
    const [day, setDay] = useState<string | null>(sp.get("day"));
    const go = (t: "mine" | "team") => router.replace(`${base}${t === "team" ? "?tab=team" : ""}`);

    const { data } = useQuery<ReportResponse>({ queryKey: ["daily-report", day ?? "today"], queryFn: () => api(`/api/daily-report${day ? `?day=${day}` : ""}`), refetchOnWindowFocus: false });
    const current = day ?? data?.today ?? null;

    return (
        <div className="space-y-5 max-w-5xl">
            <PageHeader title="Daily Report" subtitle="Your day's work is filled in from the CRM. Add the rest with a few clicks and send it to your manager." />
            <div className="flex flex-wrap items-center justify-between gap-3">
                {data?.canManage ? (
                    <div className="flex gap-1.5" role="tablist">
                        <button type="button" role="tab" aria-selected={tab === "mine"} onClick={() => go("mine")} className={chip(tab === "mine")}>My report</button>
                        <button type="button" role="tab" aria-selected={tab === "team"} onClick={() => go("team")} className={chip(tab === "team")}>Team reports</button>
                    </div>
                ) : <span />}
                {data && current && <DayPicker day={current} today={data.today} onChange={setDay} />}
            </div>
            {tab === "team" && data?.canManage ? <TeamReports day={current} initialUser={sp.get("userId")} /> : <MyReport day={day} />}
        </div>
    );
}

function DayPicker({ day, today, onChange }: { day: string; today: string; onChange: (d: string) => void }) {
    const yesterday = shiftDay(today, -1);
    return (
        <div className="flex items-center gap-1.5">
            <button type="button" className={chip(day === today)} onClick={() => onChange(today)}>Today</button>
            <button type="button" className={chip(day === yesterday)} onClick={() => onChange(yesterday)}>Yesterday</button>
            <input type="date" aria-label="Pick a day" value={day} min={shiftDay(today, -31)} max={today} onChange={(e) => e.target.value && onChange(e.target.value)} className={`${inputCls} !w-40`} />
        </div>
    );
}

// ─── My report ──────────────────────────────────────────────

function MyReport({ day }: { day: string | null }) {
    const qc = useQueryClient();
    const { data, error } = useQuery<ReportResponse>({ queryKey: ["daily-report", day ?? "today"], queryFn: () => api(`/api/daily-report${day ? `?day=${day}` : ""}`), refetchOnWindowFocus: false });
    if (error) return <p className="text-sm text-red-700">{(error as Error).message}</p>;
    if (!data) return <SkeletonPulse className="h-96 w-full" />;
    // Remount per day so the form starts from that day's saved report or draft
    return <ReportForm key={data.day} data={data} onSaved={() => qc.invalidateQueries({ queryKey: ["daily-report"] })} />;
}

function ReportForm({ data, onSaved }: { data: ReportResponse; onSaved: () => void }) {
    const draftKey = `absojob-daily-report:${data.user.id}:${data.day}`;
    const [manual, setManual] = useState<DailyManual>(() => {
        try {
            const draft = JSON.parse(localStorage.getItem(draftKey) ?? "null");
            if (draft?.manual) return { ...emptyManual(), ...draft.manual };
        } catch { /* ignore */ }
        if (data.saved) return { ...emptyManual(), ...data.saved.report.manual };
        // Openings touched that day start ticked
        return { ...emptyManual(), jobs: data.jobs.filter((j) => j.touched).map((j) => ({ id: j.id, title: j.title })) };
    });
    const [hidden, setHidden] = useState<AutoListKey[]>(() => data.saved?.report.hidden ?? []);
    const [emailChoice, setSendEmail] = useState<boolean | null>(null);
    // Email is on by default. With the person's Gmail connected the CRM sends it; otherwise their mail app opens with the report.
    const sendEmail = emailChoice ?? true;
    const viaMailApp = sendEmail && !data.emailReady;
    // Who it went to last time is remembered on this computer, so it is filled in every day
    const [to, setToState] = useState(() => {
        let last = "";
        try { last = localStorage.getItem(TO_KEY) ?? ""; } catch { /* ignore */ }
        return data.saved?.report.sentTo.join(", ") || last || data.recipients.find((r) => !r.label.includes("(me"))?.email || "";
    });
    const setTo = (v: string | ((t: string) => string)) => setToState((t) => {
        const next = typeof v === "function" ? v(t) : v;
        try { localStorage.setItem(TO_KEY, next); } catch { /* ignore */ }
        return next;
    });
    const [done, setDone] = useState<{ text: string; at: string } | null>(null);

    useEffect(() => {
        try { localStorage.setItem(draftKey, JSON.stringify({ manual })); } catch { /* ignore */ }
    }, [draftKey, manual]);

    const set = (v: Partial<DailyManual>) => setManual((m) => ({ ...m, ...v }));
    const profile = data.profile;
    const bump = (k: string, n: number) => setManual((m) => ({ ...m, numbers: { ...m.numbers, [k]: Math.max(0, Math.min(9999, (m.numbers[k] || 0) + n)) } }));
    const report: DailyReportData = { day: data.day, profile: profile.id, auto: data.auto, manual, hidden, sentTo: [] };

    const submit = useMutation({
        mutationFn: () => {
            if (sendEmail && !to.trim()) throw new Error("Enter the email address to send the report to, or untick “Also email the report”.");
            return api<{ text: string; emailed: boolean; at: string }>("/api/daily-report", "POST", { day: data.day, manual, hidden, email: sendEmail && data.emailReady ? { to } : undefined });
        },
        onSuccess: (r) => {
            try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
            setDone({ text: r.text, at: r.at });
            if (viaMailApp) {
                // A mail-app link carries plain text only; WhatsApp-style *bold* marks are dropped
                const subject = `Daily report: ${data.user.name} | ${data.dayLabel}`;
                const bodyText = r.text.replace(/\*([^*\n]+)\*/g, "$1");
                window.location.assign(`mailto:${encodeURIComponent(to.trim())}?${new URLSearchParams({ subject, body: bodyText }).toString().replace(/\+/g, "%20")}`);
                toast.success("Report saved in the CRM and your mail app opened with it. Press send there.", { duration: 8000 });
            } else {
                toast.success(r.emailed ? `Report submitted and emailed to ${to}` : "Report submitted in the CRM (not emailed).", { duration: 7000 });
            }
            onSaved();
        },
        onError: (e: Error) => toast.error(e.message, { duration: 8000 }),
    });
    const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); toast.success("Report copied"); } catch { toast.error("Could not copy"); } };
    const whatsapp = (t: string) => {
        const phone = (data.recipients.find((r) => r.phone)?.phone ?? "").replace(/\D/g, "");
        window.open(`https://wa.me/${phone ? (phone.length === 10 ? `91${phone}` : phone) : ""}?text=${encodeURIComponent(t)}`, "_blank", "noopener");
    };

    const sentAt = done?.at ?? data.saved?.at ?? null;
    const jobChips = data.jobs;
    const planJobs = data.jobs.length ? manual.jobs.map((j) => `Source for ${j.title}`) : [];

    return (
        <div className="space-y-5">
            {sentAt && (
                <p className="text-[13px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2 flex items-center gap-2">
                    <CheckCircle2 size={15} /> Submitted at {hm(sentAt)}. You can change it and submit again.
                </p>
            )}

            <AutoSection auto={data.auto} profile={profile} hidden={hidden} onToggle={(k) => setHidden(toggle(hidden, k))} />

            {(profile.recruitment || jobChips.length > 0) && (
                <SectionCard title="Openings worked on" subtitle="Ticked ones had activity today. Click to add or remove.">
                    {jobChips.length === 0 ? <p className="text-[13px] text-neutral-500">No live openings assigned to you.</p> : (
                        <div className="flex flex-wrap gap-2">
                            {jobChips.map((j) => {
                                const on = manual.jobs.some((x) => x.id === j.id);
                                return <button key={j.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => set({ jobs: on ? manual.jobs.filter((x) => x.id !== j.id) : [...manual.jobs, { id: j.id, title: j.title }] })}>{on ? "✓ " : ""}{j.title}</button>;
                            })}
                        </div>
                    )}
                </SectionCard>
            )}

            <SectionCard title={profile.areasTitle} subtitle={profile.areasHint}>
                <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                        {profile.areas.map((p) => <button key={p} type="button" aria-pressed={manual.areas.includes(p)} className={chip(manual.areas.includes(p))} onClick={() => set({ areas: toggle(manual.areas, p) })}>{p}</button>)}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {profile.numbers.map((f) => (
                            <div key={f.key} className="rounded-md border border-neutral-200 px-3 py-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div><p className="text-[13px] font-medium text-neutral-800">{f.label}</p><p className="text-[11px] text-neutral-500">{f.hint}</p></div>
                                    <div className="flex items-center gap-1">
                                        <button type="button" aria-label={`${f.label} minus one`} onClick={() => bump(f.key, -1)} className="w-8 h-8 rounded-md border border-neutral-300 flex items-center justify-center hover:bg-neutral-50"><Minus size={14} /></button>
                                        <input aria-label={f.label} inputMode="numeric" value={manual.numbers[f.key] || ""} placeholder="0" onChange={(e) => set({ numbers: { ...manual.numbers, [f.key]: Math.min(9999, Number(e.target.value.replace(/\D/g, "")) || 0) } })} className="w-14 h-8 text-center rounded-md border border-neutral-300 text-[14px] font-semibold" />
                                        <button type="button" aria-label={`${f.label} plus one`} onClick={() => bump(f.key, 1)} className="w-8 h-8 rounded-md border border-neutral-300 flex items-center justify-center hover:bg-neutral-50"><Plus size={14} /></button>
                                    </div>
                                </div>
                                <div className="flex gap-1.5 mt-2">
                                    {[5, 10, 20, 50].map((n) => <button key={n} type="button" onClick={() => bump(f.key, n)} className="h-6 px-2 rounded text-[11px] bg-neutral-100 hover:bg-neutral-200 text-neutral-700">+{n}</button>)}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </SectionCard>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <SectionCard title="Challenges" subtitle="Click whatever slowed you down">
                    <div className="space-y-3">
                        <div className="flex flex-wrap gap-2">
                            {profile.blockers.map((b) => <button key={b} type="button" aria-pressed={manual.blockers.includes(b)} className={chip(manual.blockers.includes(b))} onClick={() => set({ blockers: toggle(manual.blockers, b) })}>{b}</button>)}
                        </div>
                        <input value={manual.blockerNote} onChange={(e) => set({ blockerNote: e.target.value })} maxLength={1000} placeholder="Anything else? (optional)" className={inputCls} />
                    </div>
                </SectionCard>
                <SectionCard title="Plan for tomorrow" subtitle="Click to add">
                    <div className="space-y-3">
                        <div className="flex flex-wrap gap-2">
                            {[...profile.plans, ...planJobs].map((p) => <button key={p} type="button" aria-pressed={manual.plan.includes(p)} className={chip(manual.plan.includes(p))} onClick={() => set({ plan: toggle(manual.plan, p) })}>{p}</button>)}
                        </div>
                        <input value={manual.planNote} onChange={(e) => set({ planNote: e.target.value })} maxLength={1000} placeholder="Anything else? (optional)" className={inputCls} />
                    </div>
                </SectionCard>
            </div>

            <SectionCard title="Remarks (optional)">
                <textarea rows={2} value={manual.remarks} onChange={(e) => set({ remarks: e.target.value })} maxLength={2000} placeholder="Anything your manager should know" className={inputCls} />
            </SectionCard>

            <SectionCard title="Send">
                <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                        {data.previous && (
                            <button type="button" className={btn.ghost} onClick={() => { setManual({ ...emptyManual(), ...data.previous!.manual, numbers: {}, remarks: "", blockerNote: "", planNote: "", jobs: data.previous!.manual.jobs.filter((j) => data.jobs.some((x) => x.id === j.id)) }); toast.success("Filled from your last report. Change what's different today."); }}>
                                <RotateCcw size={14} /> Same as last report
                            </button>
                        )}
                        <button type="button" className={btn.ghost} onClick={() => { setManual({ ...emptyManual(), jobs: data.jobs.filter((j) => j.touched).map((j) => ({ id: j.id, title: j.title })) }); setHidden([]); }}>Clear</button>
                    </div>
                    {!data.emailReady && (
                        <p className="text-[13px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">Your Gmail is not connected, so Submit saves the report and opens your mail app with it ready: just press send there. To have the CRM send it by itself, connect your Gmail below once.</p>
                    )}
                    <MyEmailAccount onChange={onSaved} />
                    <label className="flex items-center gap-2 text-[13px] text-neutral-800">
                        <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Also email the report{!data.emailReady && " (through your mail app)"}
                    </label>
                    {sendEmail && (
                        <div className="space-y-1.5">
                            <label className="block text-xs font-semibold text-neutral-700 space-y-1"><span>Send to</span>
                                <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="manager@company.com (comma for more)" aria-label="Email to" className={`${inputCls} ${to.trim() ? "" : "!border-amber-400"}`} /></label>
                            {!to.trim() && <p className="text-xs text-amber-800">Add who gets the report: click a name below or type an email.</p>}
                            <div className="flex flex-wrap gap-1.5">
                                {data.recipients.map((r) => <button key={r.email} type="button" className="h-7 px-2.5 rounded-md text-xs bg-neutral-100 hover:bg-neutral-200 text-neutral-700" onClick={() => setTo((t) => (t.split(/[,;\s]+/).includes(r.email) ? t : [t.trim(), r.email].filter(Boolean).join(", ")))}>+ {r.label}</button>)}
                            </div>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                        <button type="button" disabled={submit.isPending} onClick={() => submit.mutate()} className={`${btn.primary} !h-10 !px-5 !text-sm`}>
                            <Send size={15} /> {submit.isPending ? "Submitting…" : `${sentAt ? "Submit again" : "Submit report"}${sendEmail && to.trim() ? (viaMailApp ? " & open mail app" : " & email") : ""}`}
                        </button>
                        <button type="button" onClick={() => whatsapp(done?.text ?? reportText(data.user.name, report))} className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-[#128C4A] text-white text-sm font-semibold hover:bg-[#0E7A40]"><WhatsAppIcon size={17} /> WhatsApp</button>
                        <button type="button" onClick={() => copy(done?.text ?? reportText(data.user.name, report))} className={`${btn.ghost} !h-10 !px-4`}><Copy size={15} /> Copy</button>
                    </div>
                    <p className="text-[11px] text-neutral-500">Submitting saves the report in the CRM, where your manager sees it under Team reports. Your draft is kept on this computer until you submit.</p>
                </div>
            </SectionCard>
        </div>
    );
}

// ─── What the CRM filled in ─────────────────────────────────

function AutoSection({ auto, profile, hidden, onToggle }: { auto: DailyAuto; profile: ReportProfile; hidden?: AutoListKey[]; onToggle?: (k: AutoListKey) => void }) {
    // Calls open by default: who was called and what came of it
    const [open, setOpen] = useState<AutoListKey | null>(() => (auto.lists.calls?.length ? "calls" : null));
    const a = auto.attendance;
    const rec = showsRecruitment(profile, auto);
    const tiles = STAT_TILES.filter((t) => rec || !t.recruitment);
    const lists = AUTO_LISTS.filter((l) => rec || !l.recruitment);
    return (
        <SectionCard title="Filled in by the CRM" subtitle={rec ? "From attendance, calls, pipeline, interviews, tasks, trackers and your CRM activity" : "From attendance, tasks and what you did in the CRM"}>
            <div className="space-y-4">
                <p className="text-[13px] text-neutral-700 flex items-center gap-2">
                    <Clock size={14} className="text-neutral-400" />
                    {a ? <>Checked in <b>{hm(a.checkIn)}</b> · {a.checkOut ? <>checked out <b>{hm(a.checkOut)}</b></> : "still working"} · worked <b>{dur(a.workedMins)}</b>{a.breakMins ? ` · breaks ${dur(a.breakMins)}` : ""}</> : "No check-in recorded for this day"}
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                    {tiles.map((t) => (
                        <div key={t.key} className={`rounded-md border px-3 py-2 ${auto.counts[t.key] ? "border-neutral-200 bg-white" : "border-neutral-100 bg-neutral-50"}`}>
                            <p className={`text-lg font-semibold ${auto.counts[t.key] ? "text-neutral-900" : "text-neutral-300"}`}>{auto.counts[t.key]}</p>
                            <p className="text-[11px] text-neutral-500">{t.label}</p>
                        </div>
                    ))}
                </div>
                <ul className="divide-y divide-neutral-100 border border-neutral-200 rounded-md">
                    {lists.map((l) => {
                        const items = auto.lists[l.key];
                        const isHidden = hidden?.includes(l.key);
                        return (
                            <li key={l.key}>
                                <div className="flex items-center gap-3 px-3 py-2">
                                    {onToggle && <input type="checkbox" aria-label={`Include ${l.label}`} checked={!isHidden} disabled={!items.length} onChange={() => onToggle(l.key)} />}
                                    <button type="button" disabled={!items.length} onClick={() => setOpen(open === l.key ? null : l.key)} className="flex-1 flex items-center justify-between text-left text-[13px] disabled:cursor-default">
                                        <span className={items.length ? (isHidden ? "text-neutral-400 line-through" : "text-neutral-800 font-medium") : "text-neutral-400"}>{l.label} <span className="font-normal text-neutral-500">({items.length})</span></span>
                                        {items.length > 0 && <ChevronDown size={15} className={`text-neutral-400 transition-transform ${open === l.key ? "rotate-180" : ""}`} />}
                                    </button>
                                </div>
                                {open === l.key && (items.some((i) => i.call) ? <CallsTable items={items} /> : (
                                    <ul className="px-10 pb-2.5 space-y-1 text-[13px] text-neutral-700">
                                        {items.map((i, n) => <li key={n}>{i.text}{i.sub && <span className="text-neutral-500"> – {i.sub}</span>}</li>)}
                                    </ul>
                                ))}
                            </li>
                        );
                    })}
                </ul>
            </div>
        </SectionCard>
    );
}

/** The day's calls: who, when, how long, and what came of it. */
function CallsTable({ items }: { items: ReportItem[] }) {
    return (
        <div className="px-3 pb-3 overflow-x-auto">
            <table className="w-full text-[12px]">
                <thead><tr className="text-left text-[10px] uppercase tracking-wide text-neutral-500 border-b border-neutral-200">
                    <th className="py-1.5 pr-3">Time</th><th className="py-1.5 pr-3">Called</th><th className="py-1.5 pr-3">Call</th><th className="py-1.5 pr-3">Result</th><th className="py-1.5 pr-3">Job</th><th className="py-1.5">Notes / next step</th>
                </tr></thead>
                <tbody>
                    {items.map((i, n) => {
                        const c = i.call;
                        if (!c) return <tr key={n}><td colSpan={6} className="py-1.5">{i.text}{i.sub ? ` – ${i.sub}` : ""}</td></tr>;
                        const name = i.text.replace(/ \(.*$/, "");
                        return (
                            <tr key={n} className="border-b border-neutral-100 last:border-0 align-top">
                                <td className="py-1.5 pr-3 whitespace-nowrap text-neutral-600">{c.time}</td>
                                <td className="py-1.5 pr-3"><span className="font-medium text-neutral-900">{name}</span>
                                    <span className="block text-neutral-500">{c.phone}{c.kind === "New number" && <span className="ml-1 text-amber-700">· new number</span>}</span></td>
                                <td className="py-1.5 pr-3 whitespace-nowrap text-neutral-600">{c.direction}{c.mins ? ` · ${c.mins} min` : ""}{c.fromPhone && <span className="block text-[10px] text-neutral-400">from phone</span>}</td>
                                <td className="py-1.5 pr-3 whitespace-nowrap"><span className={c.status === "Connected" ? "text-emerald-700" : "text-neutral-600"}>{c.status}</span>{c.interest && <span className="block text-neutral-600">{c.interest}</span>}</td>
                                <td className="py-1.5 pr-3 text-neutral-600 max-w-[180px]">{c.job ?? "—"}</td>
                                <td className="py-1.5 text-neutral-700 max-w-[260px]">{c.notes ?? "—"}{c.next && <span className="block text-navy font-medium">Next: {c.next}</span>}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

// ─── Team reports (leads) ───────────────────────────────────

function TeamReports({ day, initialUser }: { day: string | null; initialUser: string | null }) {
    const { data, error } = useQuery<TeamResponse>({ queryKey: ["daily-report-team", day ?? "today"], queryFn: () => api(`/api/daily-report/team${day ? `?day=${day}` : ""}`), refetchInterval: 60_000 });
    const [viewing, setViewing] = useState<string | null>(initialUser);
    if (error) return <p className="text-sm text-red-700">{(error as Error).message}</p>;
    if (!data) return <SkeletonPulse className="h-64 w-full" />;
    return (
        <SectionCard title={`Team reports · ${data.dayLabel}`} subtitle={`${data.sent} of ${data.people.length} submitted`}>
            {data.people.length === 0 ? <p className="text-[13px] text-neutral-500">No one reports to you yet.</p> : (
                <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-neutral-500 border-b border-neutral-200">
                            <th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Role</th><th className="py-2 pr-3">Report</th><th className="py-2 pr-3">In / out</th><th className="py-2 pr-3">Highlights</th><th className="py-2" />
                        </tr></thead>
                        <tbody>
                            {data.people.map((p) => (
                                <tr key={p.id} className="border-b border-neutral-100 last:border-0">
                                    <td className="py-2.5 pr-3 font-medium text-neutral-900">{p.name}</td>
                                    <td className="py-2.5 pr-3 text-neutral-600">{p.role}</td>
                                    <td className="py-2.5 pr-3">{p.sentAt ? <span className="text-emerald-700">✓ {hm(p.sentAt)}</span> : <span className="text-amber-700">Not sent</span>}</td>
                                    <td className="py-2.5 pr-3 text-neutral-600">{p.checkIn ? `${hm(p.checkIn)} – ${p.checkOut ? hm(p.checkOut) : "…"}` : "—"}</td>
                                    <td className="py-2.5 pr-3 text-neutral-600">{p.highlights}</td>
                                    <td className="py-2.5 text-right"><button type="button" className="text-navy hover:underline" onClick={() => setViewing(p.id)}>Open</button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {viewing && <PersonReport userId={viewing} day={data.day} onClose={() => setViewing(null)} />}
        </SectionCard>
    );
}

function PersonReport({ userId, day, onClose }: { userId: string; day: string; onClose: () => void }) {
    const { data, error } = useQuery<ReportResponse>({ queryKey: ["daily-report", day, userId], queryFn: () => api(`/api/daily-report?day=${day}&userId=${encodeURIComponent(userId)}`) });
    const r = data?.saved?.report;
    const text = useMemo(() => (data && r ? reportText(data.user.name, r) : ""), [data, r]);
    return (
        <ModalShell wide title={data ? `${data.user.name} · ${data.dayLabel}` : "Daily report"} onClose={onClose}>
            {error ? <p className="text-sm text-red-700">{(error as Error).message}</p> : !data ? <SkeletonPulse className="h-72 w-full" /> : (
                <div className="space-y-4">
                    {r ? <p className="text-[13px] text-emerald-800">Submitted at {hm(data.saved!.at)}</p> : <p className="text-[13px] text-amber-800 bg-amber-50 rounded-md px-3 py-2">Not submitted yet. Below is what the CRM recorded for the day.</p>}
                    <AutoSection auto={r?.auto ?? data.auto} profile={r ? PROFILES[r.profile] ?? data.profile : data.profile} hidden={r?.hidden} />
                    {r && <ManualView m={r.manual} profile={PROFILES[r.profile] ?? data.profile} />}
                    {r && <button type="button" className={btn.ghost} onClick={async () => { try { await navigator.clipboard.writeText(text); toast.success("Report copied"); } catch { toast.error("Could not copy"); } }}><Copy size={14} /> Copy report</button>}
                </div>
            )}
        </ModalShell>
    );
}

function ManualView({ m, profile }: { m: DailyManual; profile: ReportProfile }) {
    const row = (label: string, v: React.ReactNode) => <div className="grid grid-cols-[150px_1fr] gap-3 text-[13px] py-1.5 border-b border-neutral-100 last:border-0"><span className="text-neutral-500">{label}</span><span className="text-neutral-800">{v}</span></div>;
    const nums = profile.numbers.filter((f) => m.numbers[f.key]).map((f) => `${f.label}: ${m.numbers[f.key]}`);
    return (
        <div className="rounded-md border border-neutral-200 px-3 py-1">
            {(profile.recruitment || m.jobs.length > 0) && row("Openings", m.jobs.map((j) => j.title).join(", ") || "—")}
            {row(profile.recruitment ? "Sourced from" : "Worked on", (m.areas ?? []).join(", ") || "—")}
            {row("Other work", nums.join(" · ") || "—")}
            {row("Challenges", [...m.blockers, m.blockerNote].filter(Boolean).join(" · ") || "—")}
            {row("Plan for tomorrow", [...m.plan, m.planNote].filter(Boolean).join(" · ") || "—")}
            {m.remarks && row("Remarks", m.remarks)}
        </div>
    );
}
