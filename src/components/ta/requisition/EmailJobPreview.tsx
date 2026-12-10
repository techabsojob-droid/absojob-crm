"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
    AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, FilePenLine, Layers, Loader2, Mail, Paperclip, Save, Send, Sparkles,
} from "lucide-react";
import { api } from "@/lib/api";
import { Combobox, Field, inputCls, type Option } from "./controls";
import { EMPTY_QUICK, quickToForm } from "./quick-values";
import type { RequisitionFormValues } from "./RequisitionWizard";
import GmailImportDialog, { type ImportedEmail, type ImportedJob } from "./GmailImportDialog";
import { withLocations } from "./location-fields";
import { refreshJobEmails } from "@/components/shared/job-email-store";
import { JobPreviewCards, money, shortPlace } from "./JobPreviewCards";

interface Options {
    clients: { id: string; name: string; status: string; assignable?: boolean; creditHold: boolean }[];
}

type SourceEmail = ImportedEmail["sourceEmail"] & { part?: string | null; partLabel?: string | null };
type Outcome = { kind: "created"; id: string; code: string } | { kind: "error"; message: string; fields?: Record<string, string> };

/** The jobs in an import (older responses carry a single job at the top level). */
function jobsOf(r: ImportedEmail): ImportedJob[] {
    return r.jobs?.length ? r.jobs : [{ values: r.values, extra: r.extra, found: r.found, part: null, partLabel: null, importedJob: r.importedJob }];
}

/** One job read from the email as full requisition form values. */
function formOf(j: ImportedJob): Partial<RequisitionFormValues> {
    return { ...quickToForm({ ...EMPTY_QUICK, ...j.values }), ...(j.extra ?? {}) };
}

/**
 * The job(s) the AI built from a Gmail email, shown in full before anything is saved.
 * An email with a vacancy table gives one job per row. Each can be created as is, saved
 * as a draft, or opened in the full form; "Create all" makes every ticked one at once.
 */
export default function EmailJobPreview({ imported: first, onEdit, onBack }: {
    imported: ImportedEmail;
    onEdit: (values: Partial<RequisitionFormValues>, sourceEmail: SourceEmail) => void;
    onBack: () => void;
}) {
    const router = useRouter();
    const qc = useQueryClient();
    const options = useQuery<Options>({ queryKey: ["requisition-options"], queryFn: () => api("/api/ta/requisition-options") });

    const [imported, setImported] = useState(first);
    const jobs = useMemo(() => jobsOf(imported), [imported]);
    const many = jobs.length > 1;
    const [picking, setPicking] = useState(false);
    const [sel, setSel] = useState(0);
    const [titles, setTitles] = useState<string[]>(() => jobsOf(first).map((j) => j.values.title ?? ""));
    const [clientId, setClientId] = useState(first.values.clientId ?? jobsOf(first)[0]?.values.clientId ?? "");
    const [ticked, setTicked] = useState<boolean[]>(() => jobsOf(first).map((j) => !j.importedJob));
    const [outcomes, setOutcomes] = useState<Record<number, Outcome>>({});
    const [saving, setSaving] = useState<null | "submit" | "draft" | "all">(null);

    const clients = options.data?.clients ?? [];
    const client = clients.find((c) => c.id === clientId);
    const clientOpts: Option[] = clients.filter((c) => c.assignable !== false).map((c) => ({ value: c.id, label: c.name, hint: c.creditHold ? "Credit hold" : c.status }));

    const job = jobs[sel];
    const v = formOf(job);
    const title = titles[sel] ?? "";
    const outcome = outcomes[sel];
    const sourceOf = (i: number): SourceEmail => ({ ...imported.sourceEmail, part: jobs[i].part, partLabel: jobs[i].partLabel });
    const valuesOf = (i: number): Partial<RequisitionFormValues> => ({ ...formOf(jobs[i]), title: (titles[i] ?? "").trim(), clientId });
    const doneOf = (i: number) => (outcomes[i]?.kind === "created" ? outcomes[i] as Extract<Outcome, { kind: "created" }> : null);
    const existing = (i: number) => jobs[i].importedJob;

    const pickAnother = (r: ImportedEmail) => {
        const js = jobsOf(r);
        setPicking(false);
        setImported(r);
        setSel(0);
        setTitles(js.map((j) => j.values.title ?? ""));
        setClientId(r.values.clientId ?? js[0]?.values.clientId ?? "");
        setTicked(js.map((j) => !j.importedJob));
        setOutcomes({});
        window.scrollTo({ top: 0 });
    };

    /** Creates job i; returns what happened (never navigates). */
    async function createOne(i: number, intent: "submit" | "draft", opts: { askOnDuplicate: boolean }): Promise<Outcome> {
        const post = async (allowDuplicate: boolean) => {
            const res = await fetch("/api/admin/jobs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ intent, allowDuplicate, ...withLocations(valuesOf(i)), sourceEmail: sourceOf(i) }),
            });
            return { res, d: await res.json().catch(() => ({})) };
        };
        try {
            let { res, d } = await post(false);
            if (res.status === 409) {
                if (!opts.askOnDuplicate || !window.confirm(`${d.error}\n\nCreate this job anyway?`)) return { kind: "error", message: d.error ?? "Possible duplicate" };
                ({ res, d } = await post(true));
            }
            if (res.status === 422 && d.fieldErrors) return { kind: "error", message: d.error ?? "Some details need fixing", fields: d.fieldErrors };
            if (!res.ok) return { kind: "error", message: d.error ?? "Could not create the job" };
            for (const w of d.warnings ?? []) toast.warning(w);
            return { kind: "created", id: d.id, code: d.requisitionCode ?? "Job" };
        } catch (e) {
            return { kind: "error", message: (e as Error).message };
        }
    }

    const refresh = () => { refreshJobEmails(); refreshQueries(); };
    const refreshQueries = () => ["ta-jobs", "job-360", "ta-dashboard", "sidebar-badges", "approvals", "gmail-jobs"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    const missingFor = (i: number) => [!(titles[i] ?? "").trim() && "job title", !clientId && "client"].filter(Boolean) as string[];

    async function create(intent: "submit" | "draft") {
        const missing = missingFor(sel);
        if (missing.length) { toast.error(`Add the ${missing.join(" and ")}`); return; }
        setSaving(intent);
        const r = await createOne(sel, intent, { askOnDuplicate: true });
        setSaving(null);
        setOutcomes((o) => ({ ...o, [sel]: r }));
        if (r.kind === "error") { toast.error(r.fields ? "Some details need fixing: see the list above, or use Edit all details." : r.message); return; }
        refresh();
        if (intent === "draft") { toast.success(`Draft saved · ${r.code}`); if (!many) router.push(`/ta/requisitions/${r.id}/review`); }
        else toast.success(`${r.code} created`);
        if (!many) { if (intent === "submit") router.push(`/ta/requisitions/${r.id}`); return; }
        // Next job still to do
        const next = jobs.findIndex((_, k) => k !== sel && !doneOf(k) && !existing(k));
        if (next >= 0) { setSel(next); window.scrollTo({ top: 0, behavior: "smooth" }); }
    }

    async function createAll() {
        const todo = jobs.map((_, i) => i).filter((i) => ticked[i] && !doneOf(i) && !existing(i));
        if (!todo.length) { toast.error("Tick the jobs to create"); return; }
        if (!clientId) { toast.error("Select the client first"); return; }
        const noTitle = todo.filter((i) => !(titles[i] ?? "").trim());
        if (noTitle.length) { setSel(noTitle[0]); toast.error(`Job ${noTitle.map((i) => i + 1).join(", ")} has no title`); return; }
        setSaving("all");
        let ok = 0;
        for (const i of todo) {
            const r = await createOne(i, "submit", { askOnDuplicate: false });
            setOutcomes((o) => ({ ...o, [i]: r }));
            if (r.kind === "created") ok++;
        }
        setSaving(null);
        refresh();
        if (ok === todo.length) toast.success(`${ok} job(s) created`);
        else toast.warning(`${ok} of ${todo.length} created. The others are marked: open each to see why.`);
    }

    const allDone = many && jobs.every((_, i) => doneOf(i) || existing(i));
    const todoCount = jobs.filter((_, i) => ticked[i] && !doneOf(i) && !existing(i)).length;
    const missing = missingFor(sel);
    const done = doneOf(sel);

    return (
        <div className="max-w-4xl mx-auto pb-28 space-y-4">
            <div>
                <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-500 hover:text-neutral-800">
                    <ArrowLeft size={13} /> Back to Create Job
                </button>
                <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-neutral-900 mt-1 flex items-center gap-2">
                    <Sparkles size={20} className="text-violet-600" /> {many ? `${jobs.length} jobs from email: preview` : "Job from email: preview"}
                </h1>
                <p className="text-sm text-neutral-500 mt-0.5">
                    {imported.readBy === "ai" ? "AI built this from the email." : "Built with the basic reader (AI not available)."}{" "}
                    {many ? "Check each job, then create them one by one or all at once." : "Check it, then create it, save it as a draft, or edit anything first."}
                </p>
            </div>

            {/* The email */}
            <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4 flex items-start gap-3">
                <Mail size={17} className="text-primary shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-neutral-900 truncate">{imported.sourceEmail.subject}</p>
                    <p className="text-xs text-neutral-600 truncate">
                        {imported.sourceEmail.from}
                        {imported.sourceEmail.receivedAt ? ` · ${new Date(imported.sourceEmail.receivedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
                    </p>
                    {imported.attachmentNames.length > 0 && <p className="text-xs text-neutral-500 mt-0.5 flex items-center gap-1"><Paperclip size={11} /> JD read from: {imported.attachmentNames.join(", ")}</p>}
                </div>
                <button type="button" onClick={() => setPicking(true)} className="text-xs font-semibold text-primary hover:underline shrink-0">Pick another email</button>
            </div>
            {imported.aiError && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{imported.aiError}</div>}

            {/* Client: the same for every job in the email */}
            <section className="bg-white rounded-2xl border border-neutral-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5">
                <Field
                    label={many ? "Client (for all jobs)" : "Client"}
                    required
                    error={!clientId ? (imported.clientNameMentioned ? `"${imported.clientNameMentioned}" isn't a client in the CRM (or not assigned to you): pick one or add the client first` : "Select the client") : undefined}
                    hint={clientId && imported.clientMatchedBy ? `Recognised by ${imported.clientMatchedBy}` : undefined}
                >
                    {options.isLoading ? <div className={`${inputCls()} flex items-center text-neutral-400`}><Loader2 size={14} className="animate-spin" /></div>
                        : <Combobox options={clientOpts} value={clientId} onChange={setClientId} placeholder="Select client…" error={!clientId ? "x" : undefined} />}
                </Field>
                {client?.creditHold && <p className="mt-2 text-xs text-amber-700">This client is on credit hold: finance must clear it before a job can be raised.</p>}
            </section>

            {/* Several jobs: pick one to see it; tick the ones to create together */}
            {many && (
                <section className="bg-white rounded-2xl border border-neutral-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
                    <div className="px-5 py-3 border-b border-neutral-100 flex items-center gap-2">
                        <Layers size={15} className="text-primary" />
                        <h2 className="text-sm font-semibold text-neutral-900 flex-1">This email has {jobs.length} jobs</h2>
                        <button type="button" className="text-xs font-semibold text-primary hover:underline"
                            onClick={() => setTicked(jobs.map((_, i) => !doneOf(i) && !existing(i) && !ticked.every((t, k) => t || !!doneOf(k) || !!existing(k))))}>
                            {ticked.every((t, k) => t || !!doneOf(k) || !!existing(k)) ? "Untick all" : "Tick all"}
                        </button>
                    </div>
                    <ul className="divide-y divide-neutral-100">
                        {jobs.map((j, i) => {
                            const f = formOf(j);
                            const d = doneOf(i), ex = existing(i), err = outcomes[i]?.kind === "error";
                            return (
                                <li key={i} className={`flex items-center gap-3 px-5 py-2.5 ${sel === i ? "bg-primary/5" : "hover:bg-neutral-50"}`}>
                                    <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary,#2563eb)]" disabled={!!d || !!ex}
                                        checked={!d && !ex && !!ticked[i]} onChange={(e) => setTicked((t) => t.map((x, k) => (k === i ? e.target.checked : x)))} />
                                    <button type="button" onClick={() => setSel(i)} className="flex-1 min-w-0 text-left">
                                        <span className="block text-sm font-semibold text-neutral-900 truncate">{i + 1}. {(titles[i] ?? "").trim() || <span className="text-red-600">No title</span>}</span>
                                        <span className="block text-xs text-neutral-500 truncate">
                                            {[shortPlace(f), money(f.salaryAmountMin, f.salaryAmountMax), f.clientRequisitionId ? `ID ${f.clientRequisitionId}` : ""].filter(Boolean).join(" · ") || "—"}
                                        </span>
                                    </button>
                                    {d ? <Link href={`/ta/requisitions/${d.id}`} className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">Created · {d.code}</Link>
                                        : ex ? <Link href={`/ta/requisitions/${ex.id}`} className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">Already imported · {ex.requisitionCode ?? "job"}</Link>
                                            : err ? <span className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">Needs fixing</span> : null}
                                    <ChevronRight size={14} className={sel === i ? "text-primary" : "text-neutral-300"} />
                                </li>
                            );
                        })}
                    </ul>
                    {allDone && (
                        <div className="px-5 py-3 border-t border-neutral-100 bg-emerald-50/60 text-sm text-emerald-800 flex items-center gap-2">
                            <CheckCircle2 size={15} /> All jobs from this email are created. <Link href="/ta/requisitions" className="font-semibold underline">Go to Job Openings</Link>
                        </div>
                    )}
                </section>
            )}

            {/* The selected job in full */}
            {many && <h2 className="text-sm font-semibold text-neutral-700 pt-1">Job {sel + 1} of {jobs.length}{job.partLabel ? `: ${job.partLabel}` : ""}</h2>}

            {!many && existing(0) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-start gap-2">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>A job was already created from this email: <Link href={`/ta/requisitions/${existing(0)!.id}`} className="font-semibold underline">{existing(0)!.requisitionCode ?? existing(0)!.title}</Link>.</span>
                </div>
            )}
            {outcome?.kind === "error" && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                    <p className="font-semibold mb-1">{outcome.fields ? "These details need fixing before this job can be created:" : outcome.message}</p>
                    {outcome.fields && <ul className="list-disc pl-5 space-y-0.5">{Object.entries(outcome.fields).map(([k, m]) => <li key={k}>{m}</li>)}</ul>}
                    <button type="button" onClick={() => onEdit(valuesOf(sel), sourceOf(sel))} className="mt-2 font-semibold underline">Open it in the full form</button>
                </div>
            )}
            {done && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 size={15} /> Created as <Link href={`/ta/requisitions/${done.id}`} className="font-semibold underline">{done.code}</Link>.
                </div>
            )}

            <section className="bg-white rounded-2xl border border-neutral-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5">
                <Field label="Job Title" required error={!title.trim() ? "Not found in the email: type it" : undefined}>
                    <input value={title} onChange={(e) => setTitles((t) => t.map((x, k) => (k === sel ? e.target.value : x)))} maxLength={120} disabled={!!done}
                        className={inputCls(!title.trim() ? "x" : null)} placeholder="e.g. Relationship Officer" />
                </Field>
            </section>

            <JobPreviewCards v={v} emptyText="Not in the email" />
            {job.found.length > 0 && (
                <p className="text-xs text-neutral-500 flex items-start gap-1.5"><CheckCircle2 size={13} className="text-emerald-600 shrink-0 mt-0.5" /> Read from the email: {job.found.join(", ")}.</p>
            )}

            {/* Actions */}
            <div className="fixed bottom-0 inset-x-0 z-30 border-t border-neutral-200 bg-white/95 backdrop-blur">
                <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center gap-2">
                    <p className="flex-1 min-w-[160px] text-xs text-neutral-500">
                        {done ? <>Job {many ? sel + 1 : ""} is created.</>
                            : missing.length ? <span className="text-red-700 font-semibold">Add the {missing.join(" and ")} to continue.</span>
                                : "Everything else can be changed later with Edit."}
                    </p>
                    {!done && (
                        <>
                            <button type="button" onClick={() => onEdit(valuesOf(sel), sourceOf(sel))} disabled={!!saving}
                                className="h-10 px-4 rounded-xl border border-neutral-300 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 disabled:opacity-50">
                                <FilePenLine size={15} /> Edit all details
                            </button>
                            <button type="button" onClick={() => create("draft")} disabled={!!saving || missing.length > 0}
                                className="h-10 px-4 rounded-xl border border-neutral-300 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 disabled:opacity-50">
                                {saving === "draft" ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save as draft
                            </button>
                            <button type="button" onClick={() => create("submit")} disabled={!!saving || missing.length > 0}
                                className={`h-10 px-5 rounded-xl text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50 ${many ? "border border-primary text-primary hover:bg-primary/5" : "bg-primary text-white hover:bg-primary-dark"}`}>
                                {saving === "submit" ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} {many ? "Create this job" : "Create job"}
                            </button>
                        </>
                    )}
                    {many && (
                        <button type="button" onClick={createAll} disabled={!!saving || todoCount === 0 || !clientId}
                            className="h-10 px-5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-dark flex items-center gap-1.5 disabled:opacity-50">
                            {saving === "all" ? <Loader2 size={15} className="animate-spin" /> : <Layers size={15} />} Create all ticked ({todoCount})
                        </button>
                    )}
                </div>
            </div>

            {picking && <GmailImportDialog onClose={() => setPicking(false)} onPick={pickAnother} />}
        </div>
    );
}
