"use client";

import type { RequisitionFormValues } from "./RequisitionWizard";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronRight, Loader2, Mail, Paperclip, RefreshCw, Search, X } from "lucide-react";
import { dismissJobEmail, refreshJobEmails, useJobEmailWatch } from "@/components/shared/job-email-store";
import { ModalShell } from "@/components/shared/ui";
import MyEmailAccount from "@/components/shared/MyEmailAccount";
import { api } from "@/lib/api";
import type { QuickJobValues } from "./quick-values";

interface EmailRow {
    uid: number; messageId: string; subject: string; fromName: string; fromAddress: string; date: string | null; hasAttachments?: boolean; jobLike?: boolean;
    importedJob: { id: string; requisitionCode: string | null; title: string } | null;
}
interface ListResponse { account: string; query: string; emails: EmailRow[] }

/** One job read from the email (an email can list several). */
export interface ImportedJob {
    values: Partial<QuickJobValues>;
    extra?: Partial<RequisitionFormValues>;
    found: string[];
    /** "#2" when the email lists several jobs; saved on the job so the same one isn't created twice. */
    part: string | null;
    partLabel: string | null;
    importedJob: EmailRow["importedJob"];
}

export interface ImportedEmail {
    /** Every job in the email (one for a normal requirement mail). */
    jobs?: ImportedJob[];
    values: Partial<QuickJobValues>;
    /** Full-form fields read from the email (employment type, notice period, responsibilities…). */
    extra?: Partial<RequisitionFormValues>;
    found: string[];
    clientMatchedBy: string | null;
    /** The hiring company named in the mail when it isn't a CRM client. */
    clientNameMentioned?: string | null;
    readBy?: "ai" | "rules";
    aiError?: string | null;
    attachmentNames: string[];
    importedJob: EmailRow["importedJob"];
    sourceEmail: { messageId: string; subject: string; from: string; receivedAt: string | null };
}

const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/** Pick a job email from the signed-in person's own Gmail; it comes back read (by AI when available) for the job preview. */
export default function GmailImportDialog({ onClose, onPick }: { onClose: () => void; onPick: (r: ImportedEmail) => void }) {
    const mail = useQuery<{ address: string | null }>({ queryKey: ["my-mail"], queryFn: () => api("/api/me/mail"), staleTime: 60_000 });
    const connected = !!mail.data?.address;
    const [input, setInput] = useState("");
    const [query, setQuery] = useState("");
    const [opening, setOpening] = useState<number | null>(null);
    // New job emails (from the background check) are marked, and can be set aside as "not a job"
    const watch = useJobEmailWatch();
    const isNew = new Set(watch.pending.map((p) => p.messageId));

    const list = useQuery<ListResponse>({
        queryKey: ["gmail-jobs", query],
        queryFn: () => api(`/api/ta/gmail-jobs?q=${encodeURIComponent(query)}`),
        enabled: connected,
        retry: false,
        staleTime: 60_000,
    });

    async function open(row: EmailRow) {
        setOpening(row.uid);
        try {
            onPick(await api<ImportedEmail>(`/api/ta/gmail-jobs/${row.uid}`));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setOpening(null);
        }
    }

    return (
        <ModalShell title="Import job from Gmail" onClose={onClose} wide>
            {mail.isLoading ? (
                <div className="flex justify-center py-10 text-neutral-400"><Loader2 className="animate-spin" /></div>
            ) : !connected ? (
                <div className="space-y-3">
                    <p className="text-sm text-neutral-600">
                        Connect your Gmail once with a Google App Password. The CRM only <b>reads</b> job emails you pick; nothing in your inbox is changed.
                    </p>
                    <MyEmailAccount startOpen onChange={() => mail.refetch()} />
                </div>
            ) : (
                <div className="space-y-3">
                    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(input.trim()); }}>
                        <div className="relative flex-1">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input value={input} onChange={(e) => setInput(e.target.value)}
                                placeholder="Search Gmail, e.g. from:hr@client.com or relationship manager"
                                className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-neutral-200 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/15" />
                        </div>
                        <button type="submit" className="h-10 px-4 rounded-xl bg-primary text-white text-sm font-semibold">Search</button>
                        <button type="button" title="Refresh" onClick={() => { list.refetch(); refreshJobEmails(); }} className="h-10 w-10 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-500 hover:bg-neutral-50">
                            <RefreshCw size={14} className={list.isFetching ? "animate-spin" : ""} />
                        </button>
                    </form>
                    {watch.count > 0 && !query && (
                        <div className="flex items-center gap-2 rounded-xl bg-blue-50 border border-blue-100 px-3 py-2 text-xs text-blue-900">
                            <span className="flex-1"><b>{watch.count} new job email{watch.count === 1 ? "" : "s"}</b> waiting to become jobs (marked New below).</span>
                            <button type="button" onClick={() => dismissJobEmail("all")} className="font-semibold hover:underline">Mark all as done</button>
                        </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                        {([["", "Inbox + job mails"], ["jobs", "Only job mails"]] as const).map(([k, l]) => (
                            <button key={k} type="button" onClick={() => { setQuery(k); setInput(""); }}
                                className={`px-2.5 py-1 rounded-full text-xs font-medium border ${query === k ? "bg-navy text-white border-navy" : "bg-white text-neutral-600 border-neutral-200 hover:border-neutral-300"}`}>{l}</button>
                        ))}
                        <p className="text-[11px] text-neutral-500">
                            {query && query !== "jobs" ? <>Results for <b>{query}</b> (all of Gmail). </> : query === "jobs" ? <>Job-like mails and mail from your clients, last 30 days. </> : <>Your inbox (last 14 days) plus job mails, newest first, in <b>{mail.data?.address}</b>. </>}
                            Older mail? Search like in Gmail.
                        </p>
                    </div>

                    <div className="rounded-xl border border-neutral-200 divide-y divide-neutral-100 max-h-[55vh] overflow-y-auto">
                        {list.isLoading ? (
                            <div className="flex items-center justify-center gap-2 py-10 text-sm text-neutral-500"><Loader2 size={16} className="animate-spin" /> Reading your Gmail…</div>
                        ) : list.isError ? (
                            <p className="py-8 px-4 text-center text-sm text-red-600">{(list.error as Error).message}</p>
                        ) : !list.data?.emails.length ? (
                            <p className="py-10 px-4 text-center text-sm text-neutral-500">No matching emails. Try a different search, e.g. the client&apos;s email address.</p>
                        ) : list.data.emails.map((row) => (
                            <div key={row.uid} className={`flex items-center ${isNew.has(row.messageId) ? "bg-blue-50/40" : ""}`}>
                            <button type="button" disabled={opening !== null} onClick={() => open(row)}
                                className="flex-1 min-w-0 text-left px-4 py-3 hover:bg-neutral-50 disabled:opacity-60 flex items-center gap-3">
                                <Mail size={15} className={`${isNew.has(row.messageId) ? "text-blue-600" : "text-neutral-400"} shrink-0`} />
                                <span className="flex-1 min-w-0">
                                    <span className="block text-sm font-semibold text-neutral-900 truncate">{row.subject}</span>
                                    <span className="block text-xs text-neutral-500 truncate">
                                        {row.fromName || row.fromAddress}{row.fromName ? ` <${row.fromAddress}>` : ""} · {when(row.date)}
                                    </span>
                                </span>
                                {row.jobLike && !row.importedJob && <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-md px-1.5 py-0.5">Job</span>}
                                {row.hasAttachments && <Paperclip size={13} className="text-neutral-400 shrink-0" />}
                                {isNew.has(row.messageId) && <span className="text-[10px] font-bold text-white bg-blue-600 rounded-md px-1.5 py-0.5">New</span>}
                                {row.importedJob && (
                                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">
                                        Imported · {row.importedJob.requisitionCode ?? "job"}
                                    </span>
                                )}
                                {opening === row.uid ? <Loader2 size={14} className="animate-spin text-primary shrink-0" /> : <ChevronRight size={14} className="text-neutral-300 shrink-0" />}
                            </button>
                            {isNew.has(row.messageId) && (
                                <button type="button" title="Not a job: stop counting this email" aria-label={`Not a job: ${row.subject}`} onClick={() => dismissJobEmail(row.messageId)}
                                    className="mr-2 p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 shrink-0"><X size={14} /></button>
                            )}
                            </div>
                        ))}
                    </div>
                    {opening !== null && (
                        <p className="text-xs text-primary flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Reading the email and building the job(s). An email with many jobs can take up to 30 seconds…</p>
                    )}
                    {list.data?.emails.some((r) => r.importedJob) && (
                        <p className="text-[11px] text-neutral-500">
                            &ldquo;Imported&rdquo; emails already have a job.{" "}
                            <Link href="/ta/requisitions" className="text-primary font-semibold hover:underline">See Job Openings</Link>
                        </p>
                    )}
                </div>
            )}
        </ModalShell>
    );
}
