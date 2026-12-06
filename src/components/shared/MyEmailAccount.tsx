"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Mail } from "lucide-react";
import { toast } from "sonner";
import { btn, inputCls } from "@/components/finance/kit";
import { api } from "@/lib/api";

interface MailAccount { address: string | null; verifiedAt: string | null; shared: string | null }

/**
 * The signed-in user's own Gmail for sending (trackers, candidate and client emails).
 * Each person connects their Gmail once with a Google App Password; emails they send then go from it.
 */
export default function MyEmailAccount({ onChange, startOpen = false }: { onChange?: () => void; startOpen?: boolean }) {
    const qc = useQueryClient();
    const { data } = useQuery<MailAccount>({ queryKey: ["my-mail"], queryFn: () => api("/api/me/mail"), staleTime: 60_000 });
    const [open, setOpen] = useState(startOpen);
    const [f, setF] = useState({ address: "", appPassword: "" });

    const done = async () => { await qc.invalidateQueries({ queryKey: ["my-mail"] }); onChange?.(); };
    const connect = useMutation({
        mutationFn: () => api<{ address: string }>("/api/me/mail", "POST", f),
        onSuccess: async (r) => { setOpen(false); setF({ address: "", appPassword: "" }); await done(); toast.success(`Connected. Your emails will now go from ${r.address}.`); },
        onError: (e: Error) => toast.error(e.message, { duration: 8000 }),
    });
    const remove = useMutation({
        mutationFn: () => api("/api/me/mail", "DELETE"),
        onSuccess: async () => { await done(); toast.success("Your Gmail is disconnected from the CRM"); },
        onError: (e: Error) => toast.error(e.message),
    });

    if (!data) return null;

    return (
        <div className="rounded-md border border-neutral-200 px-3 py-2.5 text-[13px] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-neutral-800">
                    {data.address
                        ? <><CheckCircle2 size={15} className="text-emerald-600 shrink-0" /> Sending from your Gmail: <b>{data.address}</b></>
                        : data.shared
                            ? <><Mail size={15} className="text-neutral-400 shrink-0" /> Sending from the company account: <b>{data.shared}</b></>
                            : <><Mail size={15} className="text-neutral-400 shrink-0" /> Your Gmail is not connected, so the CRM can&apos;t send email for you.</>}
                </p>
                <div className="flex gap-3 text-xs">
                    <button type="button" className="text-navy hover:underline" onClick={() => setOpen(!open)}>{open ? "Cancel" : data.address ? "Change" : "Connect my Gmail"}</button>
                    {data.address && <button type="button" className="text-red-700 hover:underline disabled:opacity-50" disabled={remove.isPending} onClick={() => { if (window.confirm("Disconnect your Gmail from the CRM?")) remove.mutate(); }}>Disconnect</button>}
                </div>
            </div>

            {open && (
                <form className="space-y-2.5 pt-1" onSubmit={(e) => { e.preventDefault(); connect.mutate(); }}>
                    <ol className="list-decimal pl-5 text-xs text-neutral-600 space-y-1">
                        <li>Turn on 2-Step Verification for your Gmail: <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noopener" className="text-navy underline inline-flex items-center gap-0.5">open <ExternalLink size={11} /></a></li>
                        <li>Make an App Password named “AbsoJob CRM”: <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener" className="text-navy underline inline-flex items-center gap-0.5">open <ExternalLink size={11} /></a></li>
                        <li>Paste your Gmail and the 16-letter App Password below. Not your normal Gmail password.</li>
                    </ol>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label className="block text-xs font-semibold text-neutral-700 space-y-1"><span>Your Gmail</span>
                            <input type="email" required autoComplete="email" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="yourname@gmail.com" className={inputCls} /></label>
                        <label className="block text-xs font-semibold text-neutral-700 space-y-1"><span>App Password</span>
                            <input type="password" required autoComplete="new-password" value={f.appPassword} onChange={(e) => setF({ ...f, appPassword: e.target.value })} placeholder="abcd efgh ijkl mnop" className={inputCls} /></label>
                    </div>
                    <div className="flex items-center gap-3">
                        <button type="submit" disabled={connect.isPending} className={btn.primary}>{connect.isPending ? "Checking with Gmail…" : "Check & connect"}</button>
                        <p className="text-[11px] text-neutral-500">The CRM logs in once to check it. The password is stored encrypted and only used to send your emails.</p>
                    </div>
                </form>
            )}
        </div>
    );
}
