"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Smartphone, UserPlus } from "lucide-react";
import { ModalShell } from "@/components/shared/ui";
import { inputCls } from "@/components/finance/kit";
import {
    CallForm, CallHistory, type Call, type CallPrefill,
} from "@/components/ta/CallLog";
import { api } from "@/lib/api";

export const LEAD_SOURCES = [
    ["NAUKRI", "Naukri"], ["LINKEDIN", "LinkedIn"], ["INDEED", "Indeed"], ["MONSTER", "Monster / Foundit"], ["SHINE", "Shine"], ["APNA", "Apna"],
    ["EXCEL_SHEET", "Excel / data sheet"], ["REFERENCE", "Reference"], ["WALK_IN", "Walk-in"], ["SOCIAL_MEDIA", "Social media"],
    ["OTHER_PORTAL", "Other job portal"], ["OTHER", "Other"],
] as const;

export interface OutsideCall extends Omit<Call, "candidateId" | "candidateName" | "candidatePhone"> {
    personName: string; phone: string; email: string | null; source: string; sourceDetail: string | null;
    currentCompany: string | null; currentDesignation: string | null; totalExperienceYears: number | null; skills: string[];
    jobId: string | null; convertedCandidateId: string | null; convertedCandidateName: string | null;
}
interface Lookup { inDatabase: { id: string; name: string; candidateCode: string; phone: string; email: string } | null; previous: OutsideCall[] }

const lbl = "block text-[11px] font-bold text-neutral-600 space-y-1";

/** Outside call → the shape the shared call history / detail components render. */
export const asCall = (c: OutsideCall): Call => ({ ...c, candidateId: c.convertedCandidateId ?? "", candidateName: c.personName, candidatePhone: c.phone, applicationId: null });

const EMPTY_PERSON = { personName: "", phone: "", email: "", source: "", sourceDetail: "", currentCompany: "", currentDesignation: "", totalExperienceYears: "", skills: "", jobId: "" };

/** Log a call to someone who is not in the candidate database (numbers from portals, sheets, references). */
export function OutsideCallDialog({ onClose, onUseDatabase, prefill, callPrefill, extraBody, banner }: {
    onClose: () => void; onUseDatabase: (candidateId: string) => void; prefill?: Partial<typeof EMPTY_PERSON>;
    /** From the phone: the call's time and length, and what links it back (phoneInboxId / replacesCallId) */
    callPrefill?: CallPrefill; extraBody?: Record<string, unknown>;
    /** A line shown above the form, e.g. that this call came from the phone */
    banner?: string;
}) {
    const [p, setP] = useState({ ...EMPTY_PERSON, ...prefill });
    const [about, setAbout] = useState(false);
    const set = (k: keyof typeof EMPTY_PERSON) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setP({ ...p, [k]: e.target.value });
    const phone10 = useDeferredValue(p.phone.replace(/\D/g, "").slice(-10));
    const email = useDeferredValue(p.email.trim());
    const lookupKey = phone10.length === 10 ? `phone=${phone10}` : /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email) ? `email=${encodeURIComponent(email)}` : null;
    const lookup = useQuery<Lookup>({ queryKey: ["xcall-lookup", lookupKey], queryFn: () => api(`/api/ta/external-calls?${lookupKey}`), enabled: !!lookupKey });
    const { data: jobsData } = useQuery<{ id: string; title: string; requisitionCode?: string; status: string; clientName?: string }[]>({ queryKey: ["ta-jobs-lite"], queryFn: () => api("/api/admin/jobs") });
    const openJobs = (Array.isArray(jobsData) ? jobsData : []).filter((j) => !["CLOSED", "CANCELLED", "FULFILLED"].includes(j.status));
    const last = lookup.data?.previous?.[0];
    const inDb = lookup.data?.inDatabase;

    const useLast = () => last && (setAbout(true), setP({
        ...p, personName: p.personName || last.personName, email: p.email || last.email || "", source: p.source || last.source, sourceDetail: p.sourceDetail || last.sourceDetail || "",
        currentCompany: p.currentCompany || last.currentCompany || "", currentDesignation: p.currentDesignation || last.currentDesignation || "",
        totalExperienceYears: p.totalExperienceYears || (last.totalExperienceYears != null ? String(last.totalExperienceYears) : ""),
        skills: p.skills || (last.skills ?? []).join(", "), jobId: p.jobId || last.jobId || "",
    }));
    const extra = useMemo(() => ({
        ...p, skills: p.skills.split(",").map((x) => x.trim()).filter(Boolean), jobId: p.jobId || undefined, ...extraBody,
    }), [p, extraBody]);

    return (
        <ModalShell title="Log a call · outside contact" onClose={onClose} wide>
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
                <div className="lg:col-span-3">
                    {banner && <p className="mb-3 flex items-start gap-2 text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2"><Smartphone size={14} className="shrink-0 mt-0.5" /> {banner}</p>}
                    <CallForm endpoint="/api/ta/external-calls" extra={extra} hideJob onDone={onClose} callPrefill={callPrefill}>
                        <div className="space-y-2">
                            <p className="text-[13px] font-semibold text-neutral-800">Who did you call? <span className="font-normal text-neutral-500 text-[12px]">· not in the candidate database</span></p>
                            <div className="grid grid-cols-2 gap-2">
                                <label className={lbl}>Phone *<input required autoFocus type="tel" inputMode="tel" maxLength={20} value={p.phone} onChange={set("phone")} className={inputCls} placeholder="98765 43210" /></label>
                                <label className={lbl}>Name *<input required maxLength={120} value={p.personName} onChange={set("personName")} className={inputCls} placeholder="Full name" /></label>
                                <label className={lbl}>Where is the number from? *
                                    <select required value={p.source} onChange={set("source")} className={inputCls}>
                                        <option value="">Choose…</option>
                                        {LEAD_SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                    </select>
                                </label>
                                <label className={lbl}>About which job?
                                    <select value={p.jobId} onChange={set("jobId")} className={inputCls}>
                                        <option value="">General</option>
                                        {openJobs.map((j) => <option key={j.id} value={j.id}>{j.requisitionCode ? `${j.requisitionCode} · ` : ""}{j.title}{j.clientName ? ` · ${j.clientName}` : ""}</option>)}
                                    </select>
                                </label>
                            </div>
                            <button type="button" onClick={() => setAbout(!about)} aria-expanded={about} className="text-[12.5px] font-medium text-navy cursor-pointer">
                                {about ? "− Hide profile details" : "+ Add email, company, experience, skills (optional)"}
                            </button>
                            {about && (
                                <div className="grid grid-cols-2 gap-2">
                                    <label className={lbl}>Email<input type="email" maxLength={160} value={p.email} onChange={set("email")} className={inputCls} /></label>
                                    <label className={lbl}>Source detail<input maxLength={200} value={p.sourceDetail} onChange={set("sourceDetail")} className={inputCls} placeholder="Sheet name, profile link, who referred" /></label>
                                    <label className={lbl}>Current company<input maxLength={160} value={p.currentCompany} onChange={set("currentCompany")} className={inputCls} /></label>
                                    <label className={lbl}>Designation<input maxLength={120} value={p.currentDesignation} onChange={set("currentDesignation")} className={inputCls} /></label>
                                    <label className={lbl}>Experience (yrs)<input type="number" min="0" max="60" step="0.1" value={p.totalExperienceYears} onChange={set("totalExperienceYears")} className={inputCls} /></label>
                                    <label className={lbl}>Skills (comma separated)<input value={p.skills} onChange={set("skills")} className={inputCls} placeholder="Java, SQL" /></label>
                                </div>
                            )}
                            {inDb && (
                                <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center justify-between gap-3">
                                    <span className="flex items-center gap-1.5"><AlertTriangle size={14} /> <b>{inDb.name}</b> ({inDb.candidateCode}) is already in your database. Log it there so the history stays together.</span>
                                    <button type="button" onClick={() => onUseDatabase(inDb.id)} className="px-2.5 py-1.5 bg-amber-600 text-white rounded-lg font-bold shrink-0">Log as database call</button>
                                </div>
                            )}
                            {!inDb && last && (
                                <div className="p-3 rounded-xl border border-sky-200 bg-sky-50 text-xs text-sky-800 flex items-center justify-between gap-3">
                                    <span>Called {lookup.data!.previous.length} time(s) before — last on {new Date(last.calledAt).toLocaleDateString("en-IN", { dateStyle: "medium" })} by {last.recruiterName}.</span>
                                    <button type="button" onClick={useLast} className="px-2.5 py-1.5 bg-sky-600 text-white rounded-lg font-bold shrink-0">Use saved details</button>
                                </div>
                            )}
                        </div>
                    </CallForm>
                </div>
                <div className="lg:col-span-2">
                    <p className="text-xs font-bold text-neutral-500 mb-2">Earlier calls to this number ({lookup.data?.previous.length ?? 0})</p>
                    {!lookupKey ? <p className="text-xs text-neutral-400">Enter the phone number to see earlier calls.</p>
                        : <CallHistory key={last?.id ?? "none"} calls={(lookup.data?.previous ?? []).slice(0, 8).map(asCall)} />}
                </div>
            </div>
        </ModalShell>
    );
}

const toCandidateSource = (s: string) => (["NAUKRI", "INDEED", "MONSTER", "SHINE", "APNA", "OTHER_PORTAL"].includes(s) ? "JOB_PORTAL" : s === "LINKEDIN" ? "LINKEDIN" : s === "WALK_IN" ? "WALK_IN" : "OTHER");
const NOTICE = [["0", "Immediate"], ["15", "15 days"], ["30", "30 days"], ["60", "60 days"], ["90", "90 days"]];

/** Turn an outside-data contact into a database candidate (and optionally add them to the job the call was about). */
export function AddToDatabaseDialog({ call, onClose }: { call: OutsideCall; onClose: () => void }) {
    const qc = useQueryClient();
    const [f, setF] = useState({
        name: call.personName, phone: call.phone, email: call.email ?? "", currentCompany: call.currentCompany ?? "", currentDesignation: call.currentDesignation ?? "",
        totalExperienceYears: call.totalExperienceYears != null ? String(call.totalExperienceYears) : "", location: call.currentLocation ?? "",
        skills: [...new Set([...(call.skills ?? []), ...(call.skillsAssessed ?? [])])].join(", "),
        currentCtcLpa: call.currentCtcLpa != null ? String(call.currentCtcLpa) : "", expectedCtcLpa: call.expectedCtcLpa != null ? String(call.expectedCtcLpa) : "",
        noticePeriodDays: call.noticePeriodDays != null ? String(call.noticePeriodDays) : "",
    });
    const [addToJob, setAddToJob] = useState(!!call.jobId);
    const [existing, setExisting] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

    async function finish(candidateId: string) {
        await api(`/api/ta/external-calls/${call.id}/link`, "POST", { candidateId });
        if (addToJob && call.jobId) {
            try { await api("/api/ta/applications", "POST", { candidateId, jobId: call.jobId, screeningNotes: call.screeningFeedback ?? call.callOutcome ?? null }); }
            catch (e) { toast.warning(`Added to database, but not to the job: ${(e as Error).message}`); }
        }
        toast.success("Added to the candidate database — call history moved with them");
        ["ta-external-calls", "ta-follow-ups", "ta-calls-log", "pipeline"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
        onClose();
    }

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        setBusy(true);
        try {
            const res = await fetch("/api/admin/candidates", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...f, source: toCandidateSource(call.source), preferredLocation: "",
                    skills: f.skills.split(",").map((x) => x.trim()).filter(Boolean),
                    bio: [call.screeningFeedback, call.strengths && `Strengths: ${call.strengths}`, call.concerns && `Concerns: ${call.concerns}`].filter(Boolean).join("\n") || null,
                }),
            });
            const d = await res.json().catch(() => ({}));
            if (res.status === 409 && d.candidateId) { setExisting(d.candidateId); toast.error(d.error); return; }
            if (!res.ok) throw new Error(d.error ?? "Could not create the candidate");
            await finish(d.id);
        } catch (err) {
            toast.error((err as Error).message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <ModalShell title={`Add to database · ${call.personName}`} onClose={onClose} wide>
            <form onSubmit={submit} className="space-y-3 text-sm">
                <p className="text-xs text-neutral-500">Details are filled from the call. Check them — every outside call to this number will move to the new candidate profile.</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className={lbl}>Name *<input required value={f.name} onChange={set("name")} className={inputCls} /></label>
                    <label className={lbl}>Phone *<input required type="tel" value={f.phone} onChange={set("phone")} className={inputCls} /></label>
                    <label className={lbl}>Email *<input required type="email" value={f.email} onChange={set("email")} className={inputCls} placeholder="needed for a candidate profile" /></label>
                    <label className={lbl}>Current company<input value={f.currentCompany} onChange={set("currentCompany")} className={inputCls} /></label>
                    <label className={lbl}>Designation<input value={f.currentDesignation} onChange={set("currentDesignation")} className={inputCls} /></label>
                    <label className={lbl}>Total exp (yrs)<input type="number" min="0" max="60" step="0.1" value={f.totalExperienceYears} onChange={set("totalExperienceYears")} className={inputCls} /></label>
                    <label className={lbl}>Current CTC (LPA)<input type="number" min="0" max="500" step="0.1" value={f.currentCtcLpa} onChange={set("currentCtcLpa")} className={inputCls} /></label>
                    <label className={lbl}>Expected CTC (LPA)<input type="number" min="0" max="500" step="0.1" value={f.expectedCtcLpa} onChange={set("expectedCtcLpa")} className={inputCls} /></label>
                    <label className={lbl}>Notice period *
                        <select required value={f.noticePeriodDays} onChange={set("noticePeriodDays")} className={inputCls}>
                            {!f.noticePeriodDays && <option value="">Confirm with candidate</option>}
                            {NOTICE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            {f.noticePeriodDays && !NOTICE.some(([v]) => v === f.noticePeriodDays) && <option value={f.noticePeriodDays}>{f.noticePeriodDays} days</option>}
                        </select>
                    </label>
                    <label className={lbl}>Location<input value={f.location} onChange={set("location")} className={inputCls} /></label>
                    <label className={`${lbl} sm:col-span-2`}>Skills<input value={f.skills} onChange={set("skills")} className={inputCls} /></label>
                </div>
                {call.jobId && (
                    <label className="flex items-center gap-2 text-xs font-bold text-neutral-700">
                        <input type="checkbox" checked={addToJob} onChange={(e) => setAddToJob(e.target.checked)} />
                        Also add to the pipeline for {call.jobTitle}
                    </label>
                )}
                {existing && (
                    <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center justify-between gap-3">
                        <span>This person is already a candidate. Link these calls to the existing profile instead.</span>
                        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await finish(existing); } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); } }} className="px-2.5 py-1.5 bg-amber-600 text-white rounded-lg font-bold shrink-0 disabled:opacity-50">Link to existing profile</button>
                    </div>
                )}
                <button disabled={busy} className="w-full py-2.5 rounded-md bg-primary text-white font-medium disabled:opacity-50 flex items-center justify-center gap-1.5"><UserPlus size={14} /> {busy ? "Saving…" : "Create candidate"}</button>
            </form>
        </ModalShell>
    );
}
