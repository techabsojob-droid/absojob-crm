"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Clock, FilePenLine, Loader2, Mail, Send } from "lucide-react";
import { api } from "@/lib/api";
import type { JobRequisition } from "@/lib/types";
import { JobPreviewCards } from "./JobPreviewCards";
import { fromJob } from "./RequisitionWizard";
import { withLocations } from "./location-fields";

interface Options { needsApproval: boolean; clients: { id: string; name: string; creditHold: boolean }[] }

/**
 * A draft shown the way a job from email is: every detail in read-only cards, with
 * "Edit details" (the full form) and "Submit" right there. Anything still missing for
 * submitting is listed, with a way into the form to add it.
 */
export default function DraftReview({ jobId }: { jobId: string }) {
    const router = useRouter();
    const qc = useQueryClient();
    const source = useQuery<{ job: Partial<JobRequisition>; canEdit: boolean }>({ queryKey: ["job-360", jobId], queryFn: () => api(`/api/admin/jobs/${jobId}`) });
    const options = useQuery<Options>({ queryKey: ["requisition-options"], queryFn: () => api("/api/ta/requisition-options") });
    const [saving, setSaving] = useState(false);
    const [problems, setProblems] = useState<{ message: string; fields?: Record<string, string> } | null>(null);

    if (source.isLoading) return <div className="max-w-4xl mx-auto py-20 flex justify-center text-neutral-400"><Loader2 className="animate-spin" /></div>;
    if (source.isError || !source.data?.job) {
        return <div className="max-w-4xl mx-auto py-16 text-center text-sm text-neutral-600">This draft could not be loaded. <Link href="/ta/requisitions" className="text-primary font-semibold">Back to Job Openings</Link></div>;
    }
    const { job, canEdit } = source.data;
    if (job.status !== "DRAFT") {
        return (
            <div className="max-w-4xl mx-auto py-16 text-center text-sm text-neutral-600">
                This job is no longer a draft. <Link href={`/ta/requisitions/${jobId}`} className="text-primary font-semibold">Open the job</Link>
            </div>
        );
    }

    const v = fromJob(job, false);
    const client = options.data?.clients.find((c) => c.id === v.clientId);
    const submitLabel = options.data?.needsApproval ? "Submit for approval" : "Create job";
    const editHref = `/ta/requisitions/${jobId}/edit`;

    async function submit() {
        setSaving(true);
        setProblems(null);
        const send = async (allowDuplicate: boolean) => {
            const res = await fetch(`/api/admin/jobs/${jobId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    intent: "submit", allowDuplicate, ...withLocations(v),
                    assignedTas: v.primaryRecruiterId ? [v.primaryRecruiterId, ...v.assignedTas.filter((x) => x !== v.primaryRecruiterId)] : v.assignedTas,
                }),
            });
            return { res, d: await res.json().catch(() => ({})) };
        };
        try {
            let { res, d } = await send(false);
            if (res.status === 409 && d.duplicate) {
                if (!window.confirm(`${d.error}\n\nSubmit this job anyway?`)) return;
                ({ res, d } = await send(true));
            }
            if (!res.ok) {
                setProblems({ message: d.error ?? "Could not submit the draft", fields: d.fieldErrors });
                window.scrollTo({ top: 0, behavior: "smooth" });
                return;
            }
            for (const w of d.warnings ?? []) toast.warning(w);
            ["ta-jobs", "job-360", "ta-dashboard", "sidebar-badges", "approvals"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
            toast.success(d.status === "PENDING_APPROVAL" ? `${d.requisitionCode ?? "Job"} sent for approval` : `${d.requisitionCode ?? "Job"} created`);
            router.push(`/ta/requisitions/${jobId}`);
        } catch (e) {
            setProblems({ message: (e as Error).message });
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="max-w-4xl mx-auto pb-28 space-y-4">
            <div>
                <Link href="/ta/requisitions" className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-500 hover:text-neutral-800">
                    <ArrowLeft size={13} /> Job Openings
                </Link>
                <div className="mt-1 flex items-start gap-3 flex-wrap">
                    <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-neutral-900 flex-1 min-w-0">{v.title || <span className="italic text-neutral-400">Untitled job</span>}</h1>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-neutral-100 px-2 py-1 text-xs font-semibold text-neutral-700"><Clock size={12} /> Draft{job.requisitionCode ? ` · ${job.requisitionCode}` : ""}</span>
                </div>
                <p className="text-sm text-neutral-500 mt-0.5">
                    {client?.name ?? "No client"}{job.updatedAt ? ` · last saved ${new Date(job.updatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}.
                    {" "}Check the details, then submit it or edit anything first.
                </p>
            </div>

            {job.sourceEmail && (
                <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4 flex items-start gap-3">
                    <Mail size={17} className="text-primary shrink-0 mt-0.5" />
                    <div className="min-w-0">
                        <p className="text-sm font-semibold text-neutral-900 truncate">From email: {job.sourceEmail.subject}</p>
                        <p className="text-xs text-neutral-600 truncate">{job.sourceEmail.from}{job.sourceEmail.partLabel ? ` · ${job.sourceEmail.partLabel}` : ""}</p>
                    </div>
                </div>
            )}
            {job.statusReason && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{job.statusReason}</div>}
            {client?.creditHold && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">This client is on credit hold: finance must clear it before the job can be submitted.</div>}
            {problems && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                    <p className="font-semibold mb-1 flex items-center gap-1.5"><AlertTriangle size={15} /> {problems.fields ? "Add these before submitting:" : problems.message}</p>
                    {problems.fields && <ul className="list-disc pl-5 space-y-0.5">{Object.values(problems.fields).map((m, i) => <li key={i}>{m}</li>)}</ul>}
                    {canEdit && <Link href={editHref} className="mt-2 inline-block font-semibold underline">Open the form to fix them</Link>}
                </div>
            )}

            <JobPreviewCards v={v} />

            {canEdit && (
                <div className="fixed bottom-0 inset-x-0 z-30 border-t border-neutral-200 bg-white/95 backdrop-blur">
                    <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center gap-2">
                        <p className="flex-1 min-w-[160px] text-xs text-neutral-500">Nothing is sent until you submit. Edit details to change anything.</p>
                        <Link href={editHref} className="h-10 px-4 rounded-xl border border-neutral-300 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5">
                            <FilePenLine size={15} /> Edit details
                        </Link>
                        <button type="button" onClick={submit} disabled={saving}
                            className="h-10 px-5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-dark flex items-center gap-1.5 disabled:opacity-50">
                            {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} {submitLabel}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
