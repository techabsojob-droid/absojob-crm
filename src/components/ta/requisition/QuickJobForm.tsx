"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ListChecks, Loader2, Mail, Send, Sparkles, Zap } from "lucide-react";
import { api } from "@/lib/api";
import { PRIORITIES, WORK_MODES } from "@/lib/requisition-options";
import { Combobox, Field, inputCls, TagInput, textareaCls, type Option } from "./controls";
import { MultiLocationPicker } from "./MultiLocationPicker";
import { checkEntries, entriesOf, fieldsOf, withLocations } from "./location-fields";
import { EMPTY_QUICK, quickToForm, type QuickJobValues } from "./quick-values";
import type { RequisitionFormValues } from "./RequisitionWizard";
import GmailImportDialog, { type ImportedEmail } from "./GmailImportDialog";
import { useJobEmailWatch } from "@/components/shared/job-email-store";

interface Options {
    isManager: boolean; needsApproval: boolean;
    clients: { id: string; name: string; industry: string; status: string; assignable?: boolean; creditHold: boolean; creditReasons: string[] }[];
    recruiters: { id: string; name: string; role: string; department: string | null }[];
    skillSuggestions: string[];
}

type Errors = Partial<Record<string, string>>;

/**
 * One-page job creation: only the title and client are required. Everything else
 * (department, address, commercials, interview rounds…) can be added later with Edit,
 * or by switching to the full form, which keeps what was typed here.
 */
/**
 * `onFromEmail`: a job email was picked in Gmail; the page shows it as a full job preview
 * (this form is not filled from it, so nothing read from the email is lost).
 */
export default function QuickJobForm({ onFullForm, onFromEmail, prefill, openGmail = false }: { openGmail?: boolean; onFullForm: (values: Partial<RequisitionFormValues>) => void; onFromEmail: (r: ImportedEmail) => void; prefill?: Partial<QuickJobValues> }) {
    const router = useRouter();
    const qc = useQueryClient();
    const options = useQuery<Options>({ queryKey: ["requisition-options"], queryFn: () => api("/api/ta/requisition-options") });
    const [q, setQ] = useState<QuickJobValues>(() => ({ ...EMPTY_QUICK, ...prefill }));
    const [errors, setErrors] = useState<Errors>({});
    const [saving, setSaving] = useState(false);
    const [gmailOpen, setGmailOpen] = useState(openGmail);
    const jobEmails = useJobEmailWatch();

    const o = options.data;
    const client = o?.clients.find((c) => c.id === q.clientId);
    const set = <K extends keyof QuickJobValues>(k: K, v: QuickJobValues[K]) => {
        setQ((p) => ({ ...p, [k]: v }));
        setErrors((e) => ({ ...e, [k]: undefined }));
    };
    const bind = (k: keyof QuickJobValues) => ({ value: q[k] as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(k, e.target.value as never) });

    function check(): Errors {
        const e: Errors = {};
        if (!q.title.trim()) e.title = "Job title is required";
        if (!q.clientId) e.clientId = "Select a client";
        const n = Number(q.openings);
        if (!Number.isInteger(n) || n < 1 || n > 500) e.openings = "1 to 500";
        const mn = q.experienceMinYears === "" ? null : Number(q.experienceMinYears), mx = q.experienceMaxYears === "" ? null : Number(q.experienceMaxYears);
        if (mn !== null && mx !== null && mn > mx) e.experienceMaxYears = "Max must be at least min";
        const a = q.salaryAmountMin === "" ? null : Number(q.salaryAmountMin), b = q.salaryAmountMax === "" ? null : Number(q.salaryAmountMax);
        if ((a ?? 0) > 500 || (b ?? 0) > 500) e.salaryAmountMax = "In lakhs per annum, e.g. 6.5";
        else if (a !== null && b !== null && a > b) e.salaryAmountMax = "Max must be at least min";
        const places = checkEntries(entriesOf(q), q.openings);
        if (places) e.locations = places;
        return e;
    }

    async function create(allowDuplicate = false) {
        const e = check();
        if (Object.keys(e).length) { setErrors(e); toast.error("Please fix the highlighted fields"); return; }
        setSaving(true);
        try {
            const res = await fetch("/api/admin/jobs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ intent: "submit", allowDuplicate, ...withLocations(quickToForm(q)) }),
            });
            const d = await res.json().catch(() => ({}));
            if (res.status === 409 && d.duplicate) {
                if (window.confirm(`${d.error}\n\nCreate this job anyway?`)) { setSaving(false); return create(true); }
                return;
            }
            if (res.status === 422 && d.fieldErrors) {
                setErrors(d.fieldErrors);
                toast.error(d.error ?? "Please fix the highlighted fields");
                return;
            }
            if (!res.ok) throw new Error(d.error ?? "Could not create the job");
            for (const w of d.warnings ?? []) toast.warning(w);
            ["ta-jobs", "job-360", "ta-dashboard", "sidebar-badges", "approvals"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
            toast.success(d.status === "PENDING_APPROVAL" ? `${d.requisitionCode} sent for approval` : `${d.requisitionCode} created. Add more details anytime with Edit.`);
            router.push(`/ta/requisitions/${d.id}`);
        } catch (err) {
            toast.error((err as Error).message);
        } finally {
            setSaving(false);
        }
    }

    if (options.isLoading) return <div className="flex items-center justify-center py-32 text-neutral-400"><Loader2 className="animate-spin" /></div>;
    if (options.isError) return <p className="text-sm text-red-600 py-20 text-center">{(options.error as Error).message}</p>;

    const recruiterOpts: Option[] = (o?.recruiters ?? []).map((r) => ({ value: r.id, label: r.name, hint: [r.role === "TA_MANAGER" ? "Team lead" : "Recruiter", r.department].filter(Boolean).join(" · ") }));

    return (
        <div className="max-w-3xl mx-auto pb-6">
            <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                    <Link href="/ta/requisitions" className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-500 hover:text-neutral-800">
                        <ArrowLeft size={13} /> Job Openings
                    </Link>
                    <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-neutral-900 mt-1 flex items-center gap-2">
                        <Zap size={20} className="text-primary" /> Quick Create Job
                    </h1>
                    <p className="text-sm text-neutral-500 mt-0.5">
                        Only <b className="text-neutral-700">Job Title</b> and <b className="text-neutral-700">Client</b> are required. Add the rest now or later with Edit.
                    </p>
                </div>
                <button type="button" onClick={() => onFullForm(quickToForm(q))}
                    className="shrink-0 h-9 px-3 rounded-xl border border-neutral-200 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 flex items-center gap-1.5">
                    <ListChecks size={14} /> Full form
                </button>
            </div>

            {/* Import from Gmail: the email becomes a full job preview (create, save as draft or edit) */}
            <div className="mb-4 rounded-2xl border border-dashed border-neutral-300 bg-neutral-50/60 p-4 flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-white border border-neutral-200 flex items-center justify-center shrink-0"><Mail size={16} className="text-primary" /></span>
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-neutral-800 flex items-center gap-1.5">
                        Got the job by email? <Sparkles size={13} className="text-violet-600" />
                        {jobEmails.count > 0 && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">{jobEmails.count} new</span>}
                    </p>
                    <p className="text-xs text-neutral-500">Pick it from your Gmail: AI builds the whole job from it (title, client, salary, location, skills, JD and more). You see a preview, then create it or edit it.</p>
                </div>
                <button type="button" onClick={() => setGmailOpen(true)}
                    className="h-9 px-3 rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-dark flex items-center gap-1.5 shrink-0">
                    <Mail size={13} /> Import from Gmail
                </button>
            </div>
            {gmailOpen && <GmailImportDialog onClose={() => setGmailOpen(false)} onPick={(r) => { setGmailOpen(false); onFromEmail(r); }} />}

            <form
                onSubmit={(e) => { e.preventDefault(); void create(); }}
                className="bg-white rounded-2xl border border-neutral-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 sm:p-6 space-y-5"
            >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label="Job Title" required error={errors.title} htmlFor="qtitle" className="sm:col-span-2">
                        <input id="qtitle" autoFocus maxLength={120} {...bind("title")} placeholder="e.g. Relationship Manager" className={inputCls(errors.title)} />
                    </Field>
                    <Field label="Client" required error={errors.clientId} htmlFor="qclient" hint={client?.creditHold ? `Credit hold: ${client.creditReasons.join("; ")}` : undefined}>
                        <Combobox id="qclient" value={q.clientId} error={errors.clientId} placeholder="Search client"
                            options={(o?.clients ?? []).filter((c) => c.assignable !== false || c.id === q.clientId).map((c) => ({ value: c.id, label: c.name, hint: [c.industry, c.creditHold ? "credit hold" : ""].filter(Boolean).join(" · ") }))}
                            onChange={(v) => set("clientId", v)} />
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="Openings" required error={errors.openings}>
                            <input type="number" min={1} max={500} step={1} {...bind("openings")} className={inputCls(errors.openings)} />
                        </Field>
                        <Field label="Priority">
                            <select {...bind("priority")} className={inputCls()}>{PRIORITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        </Field>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="Experience min (yrs)" error={errors.experienceMinYears}>
                            <input type="number" min={0} max={50} step={0.5} {...bind("experienceMinYears")} placeholder="e.g. 1" className={inputCls(errors.experienceMinYears)} />
                        </Field>
                        <Field label="Experience max (yrs)" error={errors.experienceMaxYears}>
                            <input type="number" min={0} max={50} step={0.5} {...bind("experienceMaxYears")} placeholder="e.g. 4" className={inputCls(errors.experienceMaxYears)} />
                        </Field>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="Salary min (LPA)" error={errors.salaryAmountMin}>
                            <input type="number" min={0} step="any" {...bind("salaryAmountMin")} placeholder="e.g. 3.5" className={inputCls(errors.salaryAmountMin)} />
                        </Field>
                        <Field label="Salary max (LPA)" error={errors.salaryAmountMax}>
                            <input type="number" min={0} step="any" {...bind("salaryAmountMax")} placeholder="e.g. 6" className={inputCls(errors.salaryAmountMax)} />
                        </Field>
                    </div>
                    <Field label="Skills" hint="Type a skill and press Enter" className="sm:col-span-2" error={errors.skills}>
                        <TagInput value={q.skills} onChange={(v) => set("skills", v)} suggestions={o?.skillSuggestions ?? []} placeholder="e.g. Sales, Excel, Hindi" />
                    </Field>
                </div>

                <div className="space-y-3">
                    <Field label="Work mode">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Work mode">
                            {WORK_MODES.map(([k, l]) => (
                                <button key={k} type="button" role="radio" aria-checked={q.workMode === k} onClick={() => set("workMode", k)}
                                    className={`h-9 rounded-xl border text-xs font-semibold transition-colors ${q.workMode === k ? "border-primary bg-primary/5 text-primary" : "border-neutral-200 text-neutral-600 hover:border-neutral-300"}`}>{l}</button>
                            ))}
                        </div>
                    </Field>
                    <div>
                        <p className="text-[13px] font-semibold text-neutral-800 mb-1.5">Location <span className="font-normal text-neutral-400">(optional · add more if the job is open in several places)</span></p>
                        <MultiLocationPicker value={entriesOf(q)} totalOpenings={q.openings} errors={errors}
                            onChange={(es) => { setQ((p) => ({ ...p, ...fieldsOf(es) })); setErrors((e) => ({ ...e, locations: undefined, locationPincode: undefined, locationCityId: undefined })); }} />
                    </div>
                </div>

                <Field label="Job Description" hint="Paste the JD from the client's email or WhatsApp as it is" error={errors.descriptionHtml}>
                    <textarea maxLength={20000} {...bind("description")} placeholder="Paste or type the job details…" className={`${textareaCls()} min-h-[140px]`} />
                </Field>

                {o?.isManager && (
                    <Field label="Assign Recruiter" hint="Optional: you can assign later" error={errors.primaryRecruiterId}>
                        <Combobox value={q.primaryRecruiterId} options={recruiterOpts} placeholder="Search recruiter" error={errors.primaryRecruiterId} onChange={(v) => set("primaryRecruiterId", v)} />
                    </Field>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-neutral-100">
                    <Link href="/ta/requisitions" className="h-10 px-4 rounded-xl text-sm font-semibold text-neutral-600 hover:bg-neutral-100 inline-flex items-center">Cancel</Link>
                    <button type="submit" disabled={saving}
                        className="h-10 px-5 rounded-xl bg-primary text-white text-sm font-semibold shadow-sm hover:bg-primary-dark disabled:opacity-50 flex items-center gap-1.5">
                        {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {o?.needsApproval ? "Create & Send for Approval" : "Create Job"}
                    </button>
                </div>
            </form>
        </div>
    );
}
