"use client";

import { useRef, useState } from "react";
import { CheckCircle2, FileText, Loader2, Upload, X } from "lucide-react";

const MIME: Record<string, string> = {
    pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const EMPTY = {
    name: "", phone: "", email: "", location: "", totalExperienceYears: "", currentCompany: "", currentDesignation: "",
    currentCtcLpa: "", expectedCtcLpa: "", noticePeriodDays: "", skills: "", message: "", website: "",
};
type Form = typeof EMPTY;
const input = "w-full h-11 px-3 rounded-md border border-neutral-300 bg-white text-base sm:text-sm text-neutral-900 outline-none focus:border-navy focus:ring-2 focus:ring-navy/15";

async function post(url: string, body: unknown) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error ?? "Something went wrong. Please try again.");
    return d;
}

export default function ApplyForm({ token, by, via, orgName }: { token: string; by: string; via: string; orgName: string }) {
    const [f, setF] = useState<Form>(EMPTY);
    const [consent, setConsent] = useState(false);
    const [resume, setResume] = useState<{ name: string; mimeType: string; dataBase64: string } | null>(null);
    const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
    const [reading, setReading] = useState(false);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const pick = useRef(0); // the latest file chosen; an older one finishing late is ignored

    const field = (k: keyof Form) => ({ id: `f-${k}`, name: k, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value })) });

    async function onFile(chosen?: File) {
        if (!chosen) return;
        const mimeType = MIME[chosen.name.split(".").pop()?.toLowerCase() ?? ""];
        if (!mimeType) return setNote({ tone: "warn", text: "Please choose a PDF or Word file." });
        if (chosen.size > 3 * 1024 * 1024) return setNote({ tone: "warn", text: "This file is larger than 3 MB. Please choose a smaller one." });
        const n = ++pick.current;
        setReading(true); setNote(null);
        try {
            const dataBase64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] ?? ""); r.onerror = () => rej(new Error("Could not open this file")); r.readAsDataURL(chosen); });
            if (n !== pick.current) return;
            setResume({ name: chosen.name, mimeType, dataBase64 });
            const d = await post(`/api/apply/${token}/resume`, { mimeType, dataBase64 });
            if (n !== pick.current) return;
            // Only empty boxes are filled, so nothing the person typed is lost
            setF((p) => {
                const next = { ...p };
                for (const k of Object.keys(EMPTY) as (keyof Form)[]) {
                    const v = Array.isArray(d[k]) ? d[k].join(", ") : d[k];
                    if (!next[k] && v !== null && v !== undefined) next[k] = String(v);
                }
                return next;
            });
            setNote({ tone: "ok", text: "We filled in what we found. Please check your details below." });
        } catch (e) {
            if (n === pick.current) setNote({ tone: "warn", text: (e as Error).message });
        } finally { if (n === pick.current) setReading(false); }
    }
    const clearFile = () => { pick.current++; setResume(null); setNote(null); setReading(false); if (file.current) file.current.value = ""; };

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        setError(""); setSending(true);
        try { await post(`/api/apply/${token}`, { ...f, consent, resume, by, via }); setDone(true); document.getElementById("apply")?.scrollIntoView({ block: "start" }); }
        catch (err) { setError((err as Error).message); }
        finally { setSending(false); }
    }

    if (done) return (
        <div role="status" className="py-6 text-center space-y-2">
            <CheckCircle2 size={40} className="mx-auto text-emerald-700" />
            <h2 className="text-lg font-semibold text-neutral-900">Application received</h2>
            <p className="text-sm text-neutral-600">Thank you, {f.name.trim().split(" ")[0]}. Our recruiter will contact you on {f.phone} if your profile matches.</p>
        </div>
    );

    return (
        <form onSubmit={submit} className="space-y-4">
            <h2 className="text-lg font-semibold text-neutral-900">Apply for this job</h2>

            <div>
                <input ref={file} id="f-resume" type="file" accept=".pdf,.doc,.docx" className="sr-only peer" onChange={(e) => void onFile(e.target.files?.[0])} />
                {resume ? (
                    <div className="flex items-center gap-2.5 rounded-md border border-neutral-300 px-3 h-12 text-sm">
                        {reading ? <Loader2 size={17} className="animate-spin text-navy shrink-0" /> : <FileText size={17} className="text-navy shrink-0" />}
                        <span className="truncate flex-1 text-neutral-900">{resume.name}</span>
                        <button type="button" onClick={clearFile} aria-label="Remove resume" className="w-9 h-9 -mr-2 flex items-center justify-center text-neutral-500 hover:text-neutral-900"><X size={17} /></button>
                    </div>
                ) : (
                    <label htmlFor="f-resume" className="flex items-center justify-center gap-2 rounded-md border border-dashed border-neutral-400 px-3 py-4 text-sm font-medium text-navy cursor-pointer hover:bg-neutral-50 peer-focus-visible:ring-2 peer-focus-visible:ring-navy/40">
                        <Upload size={17} /> Upload resume to fill the form
                    </label>
                )}
                <p aria-live="polite" className={`text-xs mt-1.5 ${note ? (note.tone === "ok" ? "text-emerald-800" : "text-amber-800") : "text-neutral-500"}`}>{reading ? "Reading your resume…" : note?.text ?? "PDF or Word, up to 3 MB. Optional."}</p>
            </div>

            <Field label="Full name" htmlFor="f-name" required><input {...field("name")} required minLength={2} maxLength={100} autoComplete="name" className={input} /></Field>
            <Field label="Mobile number (WhatsApp)" htmlFor="f-phone" required><input {...field("phone")} required type="tel" inputMode="tel" autoComplete="tel" maxLength={20} className={input} /></Field>
            <Field label="Email" htmlFor="f-email" required><input {...field("email")} required type="email" autoComplete="email" maxLength={160} className={input} /></Field>
            <div className="grid grid-cols-2 gap-3">
                <Field label="Experience (years)" htmlFor="f-totalExperienceYears" required><input {...field("totalExperienceYears")} required type="number" inputMode="decimal" min="0" max="60" step="any" className={input} /></Field>
                <Field label="Current city" htmlFor="f-location"><input {...field("location")} maxLength={100} autoComplete="address-level2" className={input} /></Field>
                <Field label="Current company" htmlFor="f-currentCompany"><input {...field("currentCompany")} maxLength={120} autoComplete="organization" className={input} /></Field>
                <Field label="Current role" htmlFor="f-currentDesignation"><input {...field("currentDesignation")} maxLength={120} autoComplete="organization-title" className={input} /></Field>
                <Field label="Current salary (LPA)" htmlFor="f-currentCtcLpa"><input {...field("currentCtcLpa")} type="number" inputMode="decimal" min="0" max="1000" step="any" className={input} /></Field>
                <Field label="Expected salary (LPA)" htmlFor="f-expectedCtcLpa"><input {...field("expectedCtcLpa")} type="number" inputMode="decimal" min="0" max="1000" step="any" className={input} /></Field>
            </div>
            <Field label="Notice period (days)" htmlFor="f-noticePeriodDays"><input {...field("noticePeriodDays")} type="number" inputMode="numeric" min="0" max="365" placeholder="0 if you can join now" className={input} /></Field>
            <Field label="Skills" htmlFor="f-skills"><input {...field("skills")} maxLength={600} placeholder="Separate with commas" className={input} /></Field>
            <Field label="Message to the recruiter" htmlFor="f-message"><textarea {...field("message")} rows={3} maxLength={1000} className={`${input} h-auto py-2.5`} /></Field>
            <div className="hidden" aria-hidden="true"><label htmlFor="f-website">Website</label><input {...field("website")} tabIndex={-1} autoComplete="off" /></div>

            <label className="flex items-start gap-2.5 text-sm text-neutral-700">
                <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 w-4 h-4 shrink-0" />
                <span>I agree that {orgName} may store my details, contact me by phone, WhatsApp or email, and share my profile with employers for job openings.</span>
            </label>
            {error && <p role="alert" className="text-sm text-red-800 bg-red-50 rounded-md px-3 py-2.5">{error}</p>}
            <button disabled={sending || reading} className="w-full h-12 rounded-md bg-accent text-white text-[15px] font-semibold hover:bg-accent-dark disabled:opacity-60 inline-flex items-center justify-center gap-2">
                {sending && <Loader2 size={17} className="animate-spin" />}{sending ? "Sending…" : "Submit application"}
            </button>
        </form>
    );
}

function Field({ label, htmlFor, required, children }: { label: string; htmlFor: string; required?: boolean; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <label htmlFor={htmlFor} className="block text-[13px] font-medium text-neutral-800 mb-1">{label}{required && <span className="text-red-700"> *</span>}</label>
            {children}
        </div>
    );
}
