"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Download, FileSpreadsheet, FileText, Mail, Search } from "lucide-react";
import { toast } from "sonner";
import { ModalShell } from "@/components/shared/ui";
import { SkeletonPulse } from "@/components/shared/UIStates";
import WhatsAppIcon from "@/components/shared/WhatsAppIcon";
import MyEmailAccount from "@/components/shared/MyEmailAccount";
import { btn, inputCls } from "@/components/finance/kit";
import { api } from "@/lib/api";
import { TRACKER_CLOSED_STAGES, TRACKER_DEFAULT_FIELDS, TRACKER_EARLY_STAGES, TRACKER_FIELDS, TRACKER_FIELD_KEYS, TRACKER_PLACEHOLDERS, TRACKER_TEMPLATES, fillTrackerTemplate, type TrackerTemplate } from "@/lib/tracker-fields";

interface TrackerCandidate { id: string; name: string; stage: string; stageLabel: string; company: string; exp: number | null; mine: boolean; hasCv: boolean }
interface TrackerData {
    job: { id: string; title: string; clientName: string | null };
    candidates: TrackerCandidate[];
    recipients: { label: string; email: string | null; phone: string | null }[];
    emailReady: boolean;
    vars: { jobTitle: string; clientName: string | null; contactPerson: string | null; recruiterName: string; companyName: string };
    templates: TrackerTemplate[];
    history: { id: string; day: string; byName: string; channel: "EMAIL" | "WHATSAPP" | "DOWNLOAD"; to: string | null; format: string; count: number }[];
}
type Channel = "EMAIL" | "WHATSAPP" | "DOWNLOAD";

const FIELDS_KEY = "absojob-tracker-fields";
const GROUPS = [...new Set(TRACKER_FIELDS.map((f) => f.group))];
const waButton = "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-[#128C4A] text-white text-sm font-semibold hover:bg-[#0E7A40] disabled:opacity-50 disabled:pointer-events-none";
const chip = (on: boolean) => `h-7 px-2.5 rounded-md text-xs font-medium ${on ? "bg-navy text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`;
const CHANNEL_TEXT = { EMAIL: "Emailed", WHATSAPP: "WhatsApp", DOWNLOAD: "Downloaded" };

async function saveFile(res: Response): Promise<{ cvCount: number; cvMissing: string }> {
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "Could not make the file");
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "tracker.xlsx";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { cvCount: Number(res.headers.get("X-Cv-Count") ?? 0), cvMissing: decodeURIComponent(res.headers.get("X-Cv-Missing") ?? "") };
}
/** Plain-text copy of the email (for apps that don't take formatted text): table cells split by " | ". */
function htmlToText(html: string) {
    const t = html.replace(/<\/(th|td)>/gi, " | ").replace(/<\/tr>|<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "");
    const el = document.createElement("textarea");
    el.innerHTML = t;
    return el.value.replace(/ \| \n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const missingText = (names: string) => (names ? ` No CV in the CRM for: ${names}.` : "");

/**
 * Send a candidate tracker for one job opening: tick the candidates and the columns,
 * then email it (Excel / PDF attached), share it on WhatsApp as text, or download it.
 */
export default function TrackerDialog({ jobId, onClose }: { jobId: string; onClose: () => void }) {
    const qc = useQueryClient();
    const { data, error } = useQuery<TrackerData>({ queryKey: ["tracker", jobId], queryFn: () => api(`/api/ta/tracker?jobId=${encodeURIComponent(jobId)}`), refetchOnWindowFocus: false, staleTime: 0 });

    const [picked, setPicked] = useState<Set<string> | null>(null);
    const [search, setSearch] = useState("");
    // The columns ticked last time are remembered on this computer
    const [fields, setFields] = useState<Set<string>>(() => {
        try {
            const saved = typeof window === "undefined" ? null : JSON.parse(localStorage.getItem(FIELDS_KEY) ?? "null");
            if (Array.isArray(saved) && saved.length) return new Set(["name", ...saved.filter((k: string) => TRACKER_FIELD_KEYS.has(k))]);
        } catch { /* ignore */ }
        return new Set(TRACKER_DEFAULT_FIELDS);
    });
    const [withCvs, setWithCvs] = useState(true);
    const [channel, setChannel] = useState<Channel>("EMAIL");
    const [format, setFormat] = useState<"xlsx" | "pdf">("xlsx");
    const [form, setForm] = useState({ to: "", cc: "", phone: "" });
    // Message per channel, starting from a ready-made template. Placeholders stay in the text and are filled when sending.
    const startWith = (id: string) => { const t = TRACKER_TEMPLATES.find((x) => x.id === id)!; return { tpl: t.id, subject: t.subject ?? "", body: t.body }; };
    const [msgs, setMsgs] = useState({ EMAIL: startWith("bt-cv"), WHATSAPP: startWith("bt-wa-tracker") });
    const [preview, setPreview] = useState(false);

    // Until someone changes the ticks: everyone still in the running
    const fallback = useMemo(() => new Set((data?.candidates ?? []).filter((c) => !TRACKER_CLOSED_STAGES.includes(c.stage)).map((c) => c.id)), [data]);
    const chosen = picked ?? fallback;
    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (data?.candidates ?? []).filter((c) => !q || `${c.name} ${c.company} ${c.stageLabel}`.toLowerCase().includes(q));
    }, [data, search]);

    const toggleField = (k: string) => {
        if (k === "name") return;
        const next = new Set(fields);
        if (next.has(k)) next.delete(k); else next.add(k);
        setFields(next);
        try { localStorage.setItem(FIELDS_KEY, JSON.stringify([...next])); } catch { /* ignore */ }
    };
    const toggleCand = (id: string) => {
        const next = new Set(chosen);
        if (next.has(id)) next.delete(id); else next.add(id);
        setPicked(next);
    };
    const pickWhere = (fn: (c: TrackerCandidate) => boolean) => setPicked(new Set((data?.candidates ?? []).filter(fn).map((c) => c.id)));

    const ticked = (data?.candidates ?? []).filter((c) => chosen.has(c.id));
    const cvCount = withCvs ? ticked.filter((c) => c.hasCv).length : 0;
    const fill = (text: string) => fillTrackerTemplate(text, {
        ...data?.vars, contactPerson: data?.vars.contactPerson || "Sir/Ma'am",
        candidateCount: ticked.length, cvCount, date: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
    });
    const msgChannel: "EMAIL" | "WHATSAPP" = channel === "WHATSAPP" ? "WHATSAPP" : "EMAIL";
    const msg = msgs[msgChannel];
    const setMsg = (v: Partial<typeof msg>) => setMsgs((m) => ({ ...m, [msgChannel]: { ...m[msgChannel], ...v } }));
    const templates = [...TRACKER_TEMPLATES, ...(data?.templates ?? [])].filter((t) => t.channel === msgChannel);
    const pickTemplate = (id: string) => {
        const t = templates.find((x) => x.id === id);
        setMsg(t ? { tpl: t.id, subject: t.subject ?? msg.subject, body: t.body } : { tpl: "", subject: "", body: "" });
    };
    const payload = (action: string, extra: Record<string, unknown> = {}) => ({
        jobId, action, format, note: fill(msgs[action === "whatsapp" ? "WHATSAPP" : "EMAIL"].body), fields: [...fields], withCvs,
        // Same order as the list on screen
        applicationIds: (data?.candidates ?? []).filter((c) => chosen.has(c.id)).map((c) => c.id),
        ...extra,
    });
    const download = () => fetch("/api/ta/tracker", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload("download")) }).then(saveFile);

    /**
     * Puts the whole email (message + candidate table) on the clipboard, ready to paste into
     * Mail, Outlook or Gmail. Started straight from the click, as browsers require.
     */
    const copyMail = () => {
        try {
            const html = api<{ html: string }>("/api/ta/tracker", "POST", payload("preview")).then((r) => r.html);
            const item = new ClipboardItem({
                "text/html": html.then((h) => new Blob([h], { type: "text/html" })),
                "text/plain": html.then((h) => new Blob([htmlToText(h)], { type: "text/plain" })),
            });
            return navigator.clipboard.write([item]).then(() => true, () => false);
        } catch {
            return Promise.resolve(false);
        }
    };
    const copy = useMutation({
        mutationFn: async () => {
            if (!chosen.size) throw new Error("Tick at least one candidate");
            if (!(await copyMail())) throw new Error("Could not copy. Use Preview and copy the table from there.");
        },
        onSuccess: () => toast.success("Email with the table copied. Click in your email and press ⌘V (Ctrl+V on Windows)."),
        onError: (e: Error) => toast.error(e.message),
    });

    const send = useMutation({
        mutationFn: async (how: Channel): Promise<string | void> => {
            if (!chosen.size) throw new Error("Tick at least one candidate");
            if (how === "DOWNLOAD") {
                const r = await download();
                return withCvs ? `Tracker and ${r.cvCount} CV${r.cvCount === 1 ? "" : "s"} downloaded in one ZIP file.${missingText(r.cvMissing)}` : "Tracker downloaded";
            }
            if (how === "WHATSAPP") {
                // Opened before the request, otherwise the browser blocks it as a pop-up
                const tab = window.open("about:blank", "_blank");
                try {
                    const r = await api<{ link: string }>("/api/ta/tracker", "POST", payload("whatsapp", { to: form.phone }));
                    if (tab) { tab.opener = null; tab.location.href = r.link; } else window.location.assign(r.link);
                } catch (e) { tab?.close(); throw e; }
                return;
            }
            if (!data!.emailReady) {
                // No mail service set up yet: copy the email with its table, give them the files, open their mail app.
                // A mail-app link can only carry plain text, so the formatted table goes through the clipboard.
                const copied = copyMail();
                const r = await download();
                const pasted = await copied;
                const plain = fill(msgs.EMAIL.body).split("{{tracker}}").join(withCvs ? "[Tracker and CVs attached]" : "[Tracker attached]").trim() || `Please find the candidate tracker for ${data!.job.title} attached.`;
                window.location.assign(`mailto:${encodeURIComponent(form.to.trim())}?${new URLSearchParams({ ...(form.cc.trim() ? { cc: form.cc.trim() } : {}), subject: fill(msgs.EMAIL.subject).trim() || `Candidate tracker: ${data!.job.title}`, ...(pasted ? {} : { body: plain }) }).toString().replace(/\+/g, "%20")}`);
                const files = withCvs ? `Attach the ZIP with the tracker and ${r.cvCount} CV${r.cvCount === 1 ? "" : "s"}` : "Attach the downloaded tracker";
                return `${pasted ? "Mail app opened. Click in the message and press ⌘V to paste the email with the table. " : "Mail app opened. "}${files}, then press send.${missingText(r.cvMissing)}`;
            }
            const r = await api<{ cvCount: number; cvMissing: string[] }>("/api/ta/tracker", "POST", payload("email", { to: form.to, cc: form.cc, subject: fill(msgs.EMAIL.subject) }));
            return `Tracker emailed${r.cvCount ? ` with ${r.cvCount} CV${r.cvCount === 1 ? "" : "s"}` : ""}.${missingText(r.cvMissing.join(", "))}`;
        },
        onSuccess: (msg, how) => {
            toast.success(how === "WHATSAPP" ? "WhatsApp opened with the tracker. Press send there." : msg || "Done", { duration: 8000 });
            qc.invalidateQueries({ queryKey: ["tracker", jobId] });
        },
        onError: (e: Error) => toast.error(e.message),
    });

    const saveTemplate = useMutation({
        mutationFn: async () => {
            const name = window.prompt("Name for this template", "")?.trim();
            if (!name) return null;
            return api<{ id: string }>("/api/ta/templates", "POST", { name, channel: msgChannel, audience: "CLIENT", subject: msgChannel === "EMAIL" ? msg.subject.trim() || "Candidate tracker: {{jobTitle}}" : undefined, body: msg.body });
        },
        onSuccess: async (t) => {
            if (!t) return;
            await qc.invalidateQueries({ queryKey: ["tracker", jobId] });
            setMsg({ tpl: t.id });
            toast.success("Template saved. Your team can use it too, and it is on the Templates page.");
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const previewKey = JSON.stringify([fill(msgs.EMAIL.body), [...fields].sort(), [...chosen].sort(), withCvs]);
    const mailPreview = useQuery<{ html: string }>({
        queryKey: ["tracker-preview", jobId, previewKey],
        queryFn: () => api("/api/ta/tracker", "POST", payload("preview")),
        enabled: preview && channel === "EMAIL" && chosen.size > 0,
        staleTime: 30_000,
    });
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
    const emails = data?.recipients.filter((r) => r.email) ?? [];
    const phones = data?.recipients.filter((r) => r.phone) ?? [];
    const addEmail = (e: string) => setForm((f) => ({ ...f, to: f.to.split(/[,;\s]+/).filter(Boolean).includes(e) ? f.to : [f.to.trim(), e].filter(Boolean).join(", ") }));

    return (
        <ModalShell wide title="Send candidate tracker" onClose={onClose}>
            {error ? <p className="text-sm text-red-700">{(error as Error).message}</p> : !data ? <SkeletonPulse className="h-96 w-full" /> : (
                <div className="space-y-5">
                    <p className="text-sm font-semibold text-neutral-900">{data.job.title}{data.job.clientName && <span className="font-normal text-neutral-500"> · {data.job.clientName}</span>}</p>

                    {/* 1. Candidates */}
                    <section className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-xs font-semibold text-neutral-700">1. Candidates <span className="font-normal text-neutral-500">({chosen.size} of {data.candidates.length} ticked)</span></h4>
                            <div className="flex flex-wrap gap-1.5">
                                <button type="button" className={chip(false)} onClick={() => pickWhere(() => true)}>All</button>
                                <button type="button" className={chip(false)} onClick={() => pickWhere((c) => !TRACKER_CLOSED_STAGES.includes(c.stage))}>Active</button>
                                <button type="button" className={chip(false)} onClick={() => pickWhere((c) => !TRACKER_CLOSED_STAGES.includes(c.stage) && !TRACKER_EARLY_STAGES.includes(c.stage))}>Shortlisted onwards</button>
                                <button type="button" className={chip(false)} onClick={() => pickWhere((c) => c.mine)}>Mine</button>
                                <button type="button" className={chip(false)} onClick={() => setPicked(new Set())}>None</button>
                            </div>
                        </div>
                        {data.candidates.length === 0 ? (
                            <p className="text-sm text-neutral-500 bg-neutral-50 rounded-md px-3 py-3">No candidates in this job opening yet.</p>
                        ) : (
                            <>
                                {data.candidates.length > 8 && (
                                    <div className="relative">
                                        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                                        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, company or status" aria-label="Search candidates" className={`${inputCls} pl-8`} />
                                    </div>
                                )}
                                <ul className="max-h-56 overflow-y-auto rounded-md border border-neutral-200 divide-y divide-neutral-100">
                                    {shown.map((c) => (
                                        <li key={c.id}>
                                            <label className="flex items-center gap-3 px-3 py-2 text-[13px] cursor-pointer hover:bg-neutral-50">
                                                <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggleCand(c.id)} />
                                                <span className="min-w-0 flex-1">
                                                    <span className="font-medium text-neutral-900">{c.name}</span>
                                                    <span className="text-neutral-500">{[c.company, c.exp != null ? `${c.exp} yrs` : ""].filter(Boolean).map((t) => ` · ${t}`).join("")}</span>
                                                </span>
                                                <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded ${TRACKER_CLOSED_STAGES.includes(c.stage) ? "bg-red-50 text-red-700" : "bg-neutral-100 text-neutral-700"}`}>{c.stageLabel}</span>
                                            </label>
                                        </li>
                                    ))}
                                    {shown.length === 0 && <li className="px-3 py-3 text-[13px] text-neutral-500">No candidate matches “{search}”.</li>}
                                </ul>
                            </>
                        )}
                    </section>

                    {/* 2. Columns */}
                    <section className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-semibold text-neutral-700">2. What to include <span className="font-normal text-neutral-500">({fields.size} columns)</span></h4>
                            <button type="button" className="text-xs text-navy hover:underline" onClick={() => { setFields(new Set(TRACKER_DEFAULT_FIELDS)); try { localStorage.removeItem(FIELDS_KEY); } catch { /* ignore */ } }}>Reset</button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                            {GROUPS.map((g) => (
                                <fieldset key={g} className="space-y-1">
                                    <legend className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-1">{g}</legend>
                                    {TRACKER_FIELDS.filter((f) => f.group === g).map((f) => (
                                        <label key={f.key} className="flex items-center gap-2 text-[13px] text-neutral-800">
                                            <input type="checkbox" checked={fields.has(f.key)} disabled={f.key === "name"} onChange={() => toggleField(f.key)} /> {f.label}
                                        </label>
                                    ))}
                                </fieldset>
                            ))}
                        </div>
                        {(fields.has("phone") || fields.has("email")) && channel !== "DOWNLOAD" && (
                            <p className="text-xs text-amber-800 bg-amber-50 rounded-md px-3 py-2 flex gap-2"><AlertTriangle size={14} className="shrink-0 mt-px" /> Candidate phone or email is ticked. If this goes to a client, they can contact the candidate directly.</p>
                        )}
                    </section>

                    {(() => {
                        const ticked = data.candidates.filter((c) => chosen.has(c.id));
                        const have = ticked.filter((c) => c.hasCv).length;
                        return (
                            <label className="flex items-start gap-2 text-[13px] text-neutral-800 bg-neutral-50 rounded-md px-3 py-2.5">
                                <input type="checkbox" className="mt-0.5" checked={withCvs} onChange={(e) => setWithCvs(e.target.checked)} />
                                <span><span className="font-semibold">Attach CVs</span> <span className="text-neutral-500">({have} of {ticked.length} ticked candidates have a CV in the CRM{channel === "WHATSAPP" ? ". Comes with “Download Excel” as a ZIP" : channel === "DOWNLOAD" || !data.emailReady ? ". Downloads as one ZIP with the tracker" : ""})</span></span>
                            </label>
                        );
                    })()}

                    {/* 3. Send */}
                    <section className="space-y-3">
                        <h4 className="text-xs font-semibold text-neutral-700">3. Send</h4>
                        <div className="flex gap-1.5" role="tablist">
                            {([["EMAIL", "Email"], ["WHATSAPP", "WhatsApp"], ["DOWNLOAD", "Download"]] as const).map(([k, l]) => (
                                <button key={k} type="button" role="tab" aria-selected={channel === k} onClick={() => setChannel(k)} className={`${chip(channel === k)} !h-8 !px-3 text-[13px]`}>{l}</button>
                            ))}
                        </div>

                        {channel !== "WHATSAPP" && (
                            <div className="flex gap-1.5 items-center text-[13px] text-neutral-700">
                                <span className="text-xs font-semibold mr-1">File:</span>
                                <button type="button" aria-pressed={format === "xlsx"} onClick={() => setFormat("xlsx")} className={chip(format === "xlsx")}><FileSpreadsheet size={13} className="inline -mt-0.5 mr-1" />Excel</button>
                                <button type="button" aria-pressed={format === "pdf"} onClick={() => setFormat("pdf")} className={chip(format === "pdf")}><FileText size={13} className="inline -mt-0.5 mr-1" />PDF</button>
                            </div>
                        )}

                        {channel === "EMAIL" && (
                            <div className="space-y-3">
                                <MyEmailAccount onChange={() => qc.invalidateQueries({ queryKey: ["tracker", jobId] })} />
                                <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>To</span>
                                    <input type="text" inputMode="email" value={form.to} onChange={set("to")} placeholder="client@company.com (comma for more)" className={inputCls} /></label>
                                {emails.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 -mt-1.5">
                                        {emails.map((r) => <button key={r.label} type="button" onClick={() => addEmail(r.email!)} className={chip(false)}>+ {r.label}</button>)}
                                    </div>
                                )}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>CC (optional)</span>
                                        <input type="text" inputMode="email" value={form.cc} onChange={set("cc")} className={inputCls} /></label>
                                    <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>Subject</span>
                                        <input type="text" value={msg.subject} onChange={(e) => setMsg({ subject: e.target.value })} placeholder={`Candidate tracker: ${data.job.title}`} maxLength={200} className={inputCls} /></label>
                                </div>
                            </div>
                        )}
                        {channel === "WHATSAPP" && (
                            <div className="space-y-2">
                                <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>WhatsApp number (optional)</span>
                                    <input type="tel" value={form.phone} onChange={set("phone")} placeholder="Empty = choose a contact or group in WhatsApp" className={inputCls} /></label>
                                {phones.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {phones.map((r) => <button key={r.label} type="button" onClick={() => setForm({ ...form, phone: r.phone! })} className={chip(form.phone === r.phone)}>{r.label}</button>)}
                                    </div>
                                )}
                                <p className="text-xs text-neutral-500">The tracker goes as a message, one block per candidate. WhatsApp links can&apos;t carry a file. To send the Excel too, download it and attach it in WhatsApp.</p>
                            </div>
                        )}
                        {channel !== "DOWNLOAD" && (
                            <div className="space-y-1.5">
                                <div className="flex flex-wrap items-end justify-between gap-2">
                                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-neutral-700"><span>Template</span>
                                        <select value={msg.tpl} onChange={(e) => pickTemplate(e.target.value)} className={`${inputCls} !w-64`}>
                                            <optgroup label="Ready-made">
                                                {templates.filter((t) => t.builtIn).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                                            </optgroup>
                                            {templates.some((t) => !t.builtIn) && (
                                                <optgroup label="Saved by your team">
                                                    {templates.filter((t) => !t.builtIn).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                                                </optgroup>
                                            )}
                                            <option value="">Blank (write your own)</option>
                                        </select></label>
                                    <div className="flex gap-3 text-xs">
                                        <button type="button" className="text-navy hover:underline" onClick={() => setPreview(!preview)}>{preview ? "Edit message" : "Preview"}</button>
                                        <button type="button" className="text-navy hover:underline disabled:opacity-50" disabled={!msg.body.trim() || saveTemplate.isPending} onClick={() => saveTemplate.mutate()}>Save as template</button>
                                    </div>
                                </div>
                                {preview ? (
                                    <div className={`rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[13px] text-neutral-800 whitespace-pre-wrap ${channel === "EMAIL" ? "" : "max-h-72 overflow-y-auto"}`}>
                                        {channel === "EMAIL" && <p className="font-semibold mb-2">{fill(msg.subject) || `Candidate tracker: ${data.job.title}`}</p>}
                                        {channel === "EMAIL" && (
                                            !chosen.size ? <p className="text-neutral-500">Tick at least one candidate to see the email.</p>
                                                : mailPreview.data ? <iframe title="Email preview" sandbox="" srcDoc={mailPreview.data.html} className="w-full h-96 rounded bg-white border border-neutral-200" />
                                                    : mailPreview.error ? <p className="text-red-700">{(mailPreview.error as Error).message}</p>
                                                        : <SkeletonPulse className="h-40 w-full" />
                                        )}
                                        {channel === "WHATSAPP" && <>
                                        {(fill(msg.body).trim() || "(no message)").split("{{tracker}}").map((part, i) => (
                                            <span key={i}>{i > 0 && <span className="block my-1 rounded bg-white border border-dashed border-neutral-300 px-2 py-1.5 text-xs text-neutral-500">{`List of ${ticked.length} candidates`}</span>}{part}</span>
                                        ))}
                                        {!msg.body.includes("{{tracker}}") && msg.body.trim() && <span className="block mt-1 rounded bg-white border border-dashed border-neutral-300 px-2 py-1.5 text-xs text-neutral-500">Candidate list comes here</span>}
                                        </>}
                                    </div>
                                ) : (
                                    <>
                                        <textarea aria-label="Message" rows={channel === "EMAIL" ? 9 : 6} maxLength={4000} value={msg.body} onChange={(e) => setMsg({ body: e.target.value })} placeholder="Write your message. Put {{tracker}} where the candidate list should go." className={inputCls} />
                                        <div className="flex flex-wrap gap-1">
                                            {TRACKER_PLACEHOLDERS.map((p) => (
                                                <button type="button" key={p} onClick={() => setMsg({ body: `${msg.body}{{${p}}}` })} className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 hover:bg-neutral-200 font-mono text-neutral-700">{`{{${p}}}`}</button>
                                            ))}
                                        </div>
                                        <p className="text-[11px] text-neutral-500">{"{{tracker}}"} is where the candidate {channel === "EMAIL" ? "table" : "list"} goes. The other {"{{…}}"} words fill in by themselves when you send.{!data.vars.contactPerson && " {{contactPerson}} becomes “Sir/Ma'am”."}</p>
                                    </>
                                )}
                            </div>
                        )}
                        {channel === "EMAIL" && !data.emailReady && (
                            <p className="text-xs text-amber-800 bg-amber-50 rounded-md px-3 py-2">The CRM can&apos;t send email by itself yet, and a browser can&apos;t put files into your mail app. The button copies the email with the candidate table, downloads {withCvs ? "one ZIP with the tracker and the CVs" : "the tracker"} and opens your mail app: press ⌘V in the message to paste it, drag in {withCvs ? "the ZIP (or the files inside it)" : "the file"} and press send. To have the CRM send it with everything attached, connect your Gmail above.</p>
                        )}

                        <div className="flex flex-wrap gap-2">
                            {channel === "EMAIL" && (
                                <button type="button" disabled={send.isPending || !chosen.size || (data.emailReady && !form.to.trim())} onClick={() => send.mutate("EMAIL")} className={`${btn.primary} !h-10 !px-4 !text-sm`}>
                                    <Mail size={15} /> {send.isPending ? "Sending…" : data.emailReady ? `Email tracker${withCvs ? " + CVs" : ""} (${chosen.size})` : `Download${withCvs ? " tracker + CVs" : ""} & open mail app (${chosen.size})`}
                                </button>
                            )}
                            {channel === "EMAIL" && (
                                <button type="button" disabled={copy.isPending || !chosen.size} onClick={() => copy.mutate()} className={`${btn.ghost} !h-10 !px-4`}><Copy size={15} /> Copy email with table</button>
                            )}
                            {channel === "WHATSAPP" && (
                                <>
                                    <button type="button" disabled={send.isPending || !chosen.size} onClick={() => send.mutate("WHATSAPP")} className={waButton}><WhatsAppIcon size={17} /> Send on WhatsApp ({chosen.size})</button>
                                    <button type="button" disabled={send.isPending || !chosen.size} onClick={() => send.mutate("DOWNLOAD")} className={`${btn.ghost} !h-10 !px-4`}><Download size={15} /> Download Excel{withCvs ? " + CVs" : ""}</button>
                                </>
                            )}
                            {channel === "DOWNLOAD" && (
                                <button type="button" disabled={send.isPending || !chosen.size} onClick={() => send.mutate("DOWNLOAD")} className={`${btn.primary} !h-10 !px-4 !text-sm`}><Download size={15} /> Download {format === "pdf" ? "PDF" : "Excel"}{withCvs ? " + CVs" : ""} ({chosen.size})</button>
                            )}
                        </div>
                    </section>

                    {data.history.length > 0 && (
                        <section className="pt-3 border-t border-neutral-100 space-y-1.5">
                            <h4 className="text-xs font-semibold text-neutral-700">Sent before</h4>
                            <ul className="text-xs text-neutral-600 space-y-1">
                                {data.history.map((h) => (
                                    <li key={h.id}>{h.day} · {h.byName} · {CHANNEL_TEXT[h.channel]}{h.to ? ` to ${h.to}` : ""} · {h.count} candidate{h.count === 1 ? "" : "s"}{h.format !== "text" ? ` · ${h.format === "pdf" ? "PDF" : "Excel"}` : ""}</li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            )}
        </ModalShell>
    );
}
