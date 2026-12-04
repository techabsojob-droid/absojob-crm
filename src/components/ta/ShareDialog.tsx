"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, ExternalLink, Mail } from "lucide-react";
import { toast } from "sonner";
import { ModalShell } from "@/components/shared/ui";
import { SkeletonPulse } from "@/components/shared/UIStates";
import WhatsAppIcon from "@/components/shared/WhatsAppIcon";
import { btn, inputCls } from "@/components/finance/kit";
import { api } from "@/lib/api";

interface Message { kind: "JD" | "INTERVIEW"; label: string; subject: string; text: string }
interface ShareData {
    job: { id: string; title: string }; link: string | null; closed: "OFF" | "CLOSED" | "PAUSED" | null; messages: Message[]; emailReady: boolean;
    showClient: boolean; canManage: boolean; applied: number;
    candidate: { id: string; name: string; email: string | null; phone: string | null; applicationId: string; blocked: boolean } | null;
}
export type ShareTarget = { jobId: string } | { applicationId: string } | { interviewId: string };

const CLOSED_TEXT = {
    OFF: "The apply link is turned off for this opening.",
    CLOSED: "This opening is not live (draft, on hold, filled or closed), so it has no apply link right now.",
    PAUSED: "The CRM is in maintenance mode, so the apply page is paused.",
};
const waButton = "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-[#128C4A] text-white text-sm font-semibold hover:bg-[#0E7A40] disabled:opacity-50 disabled:pointer-events-none";

/**
 * Share an opening's apply link, or send one candidate the job description / interview details, on WhatsApp or email.
 * WhatsApp opens with the message ready; the recruiter presses send there.
 */
export default function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
    const qc = useQueryClient();
    const query = new URLSearchParams(target as Record<string, string>).toString();
    const { data, error } = useQuery<ShareData>({ queryKey: ["share", query], queryFn: () => api(`/api/ta/share?${query}`), refetchOnWindowFocus: false, staleTime: 0, gcTime: 0 });
    const [kind, setKind] = useState<string | null>(null);
    const [edited, setEdited] = useState<Record<string, string>>({});
    const [to, setTo] = useState({ phone: "", email: "" });

    const msg = data?.messages.find((m) => m.kind === kind) ?? data?.messages[0];
    const text = msg ? edited[msg.kind] ?? msg.text : "";
    const cand = data?.candidate ?? null;
    // Each channel gets its own link, so an application shows where it came from
    const via = (t: string, v: "wa" | "em" | "ln") => (data?.link ? t.split(data.link).join(`${data.link}&via=${v}`) : t);
    const forEmail = () => via(text, "em").replace(/\*([^*\n]+)\*/g, "$1");
    const mailto = (address: string) => { window.location.href = `mailto:${address}?subject=${encodeURIComponent(msg!.subject)}&body=${encodeURIComponent(forEmail())}`; };

    const setting = useMutation({
        mutationFn: (v: { off?: boolean; showClient?: boolean }) => api("/api/ta/share", "PATCH", { jobId: data!.job.id, ...v }),
        onSuccess: () => { setEdited({}); return qc.invalidateQueries({ queryKey: ["share", query] }); },
        onError: (e: Error) => toast.error(e.message),
    });
    const send = useMutation({
        mutationFn: async (channel: "WHATSAPP" | "EMAIL") => {
            if (cand) {
                // Opened before the request, otherwise the browser blocks it as a pop-up
                const tab = channel === "WHATSAPP" ? window.open("about:blank", "_blank") : null;
                try {
                    const r = await api<{ link: string | null }>("/api/ta/communications", "POST", {
                        candidateId: cand.id, applicationId: cand.applicationId, channel, subject: msg!.subject, message: channel === "EMAIL" ? forEmail() : via(text, "wa"),
                        outcome: "Connected",
                    });
                    if (r.link) { if (tab) { tab.opener = null; tab.location.href = r.link; } else window.location.href = r.link; }
                } catch (e) { tab?.close(); throw e; }
                if (channel === "EMAIL" && !data!.emailReady) mailto(cand.email!);
                return;
            }
            if (channel === "WHATSAPP") {
                const n = to.phone.replace(/\D/g, "");
                if (n && (n.length < 10 || n.length > 15)) throw new Error("Enter a valid mobile number, or leave it empty to choose a contact in WhatsApp");
                window.open(`https://wa.me/${n ? (n.length === 10 ? `91${n}` : n) : ""}?text=${encodeURIComponent(via(text, "wa"))}`, "_blank", "noopener");
                return;
            }
            if (data!.emailReady && to.email.trim()) await api("/api/ta/share", "POST", { jobId: data!.job.id, to: to.email, subject: msg!.subject, message: forEmail() });
            else mailto(to.email.trim());
        },
        onSuccess: (_r, channel) => {
            toast.success(channel === "WHATSAPP" ? "WhatsApp opened. Press send there." : data!.emailReady && (cand || to.email.trim()) ? "Email sent" : "Your mail app opened. Press send there.");
            if (cand) { qc.invalidateQueries({ queryKey: ["cand-comms"] }); qc.invalidateQueries({ queryKey: ["ta-candidate-detail"] }); }
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const copy = async (t: string, done: string) => {
        try { await navigator.clipboard.writeText(t); toast.success(done); } catch { toast.error("Could not copy. Select the text and copy it."); }
    };

    return (
        <ModalShell wide title={cand ? `Message ${cand.name}` : "Share job opening"} onClose={onClose}>
            {error ? <p className="text-sm text-red-700">{(error as Error).message}</p> : !data || !msg ? <SkeletonPulse className="h-72 w-full" /> : (
                <div className="space-y-4">
                    {!cand && <p className="text-sm font-semibold text-neutral-900">{data.job.title}{data.applied > 0 && <span className="font-normal text-neutral-500"> · {data.applied} applied through the link</span>}</p>}

                    {data.link && !cand && (
                        <div className="space-y-1.5">
                            <label htmlFor="apply-link" className="block text-xs font-semibold text-neutral-700">Apply link</label>
                            <div className="flex gap-2">
                                <input id="apply-link" readOnly value={`${data.link}&via=ln`} onFocus={(e) => e.target.select()} className={inputCls} />
                                <button type="button" onClick={() => copy(`${data.link}&via=ln`, "Link copied")} className={`${btn.ghost} !h-9 shrink-0`}><Copy size={14} /> Copy</button>
                                <a href={`${data.link}&via=ln`} target="_blank" rel="noopener" className={`${btn.ghost} !h-9 shrink-0`}><ExternalLink size={14} /> Open</a>
                            </div>
                            <p className="text-xs text-neutral-500">Anyone with this link can see the job and apply without signing in. Their details come straight into Candidates and this opening&apos;s pipeline.</p>
                            {/\/\/(localhost|127\.|192\.168\.)/.test(data.link) && <p className="text-xs text-amber-800 bg-amber-50 rounded-md px-3 py-2">This link only works on this computer. Share from the live CRM so candidates can open it.</p>}
                        </div>
                    )}
                    {data.closed && <p className="text-xs text-amber-800 bg-amber-50 rounded-md px-3 py-2 flex gap-2"><AlertTriangle size={14} className="shrink-0" /> {CLOSED_TEXT[data.closed]}</p>}
                    {cand?.blocked && <p className="text-xs text-red-800 bg-red-50 rounded-md px-3 py-2 flex gap-2"><AlertTriangle size={14} className="shrink-0" /> This candidate is marked do-not-contact.</p>}

                    {data.messages.length > 1 && (
                        <div className="flex gap-1.5">
                            {data.messages.map((m) => (
                                <button key={m.kind} type="button" aria-pressed={m.kind === msg.kind} onClick={() => setKind(m.kind)}
                                    className={`h-8 px-3 rounded-md text-[13px] font-medium ${m.kind === msg.kind ? "bg-navy text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}>{m.label}</button>
                            ))}
                        </div>
                    )}
                    <div className="space-y-1.5">
                        <label htmlFor="share-message" className="block text-xs font-semibold text-neutral-700">Message</label>
                        <textarea id="share-message" rows={11} maxLength={4500} value={text} onChange={(e) => setEdited({ ...edited, [msg.kind]: e.target.value })} className={inputCls} />
                    </div>

                    {cand ? (
                        <p className="text-xs text-neutral-500">WhatsApp: {cand.phone || "no number"} · Email: {cand.email || "none"}. Sent messages are saved in the candidate&apos;s history.</p>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>WhatsApp number (optional)</span>
                                <input type="tel" value={to.phone} onChange={(e) => setTo({ ...to, phone: e.target.value })} placeholder="Empty = choose a contact or group" className={inputCls} /></label>
                            <label className="block text-xs font-semibold text-neutral-700 space-y-1.5"><span>Email (optional)</span>
                                <input type="email" value={to.email} onChange={(e) => setTo({ ...to, email: e.target.value })} placeholder="name@example.com" className={inputCls} /></label>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={send.isPending || !text.trim() || (!!cand && (cand.blocked || !cand.phone))} onClick={() => send.mutate("WHATSAPP")} className={waButton}><WhatsAppIcon size={17} /> Send on WhatsApp</button>
                        <button type="button" disabled={send.isPending || !text.trim() || (!!cand && (cand.blocked || !cand.email))} onClick={() => send.mutate("EMAIL")} className={`${btn.ghost} !h-10 !px-4`}><Mail size={15} /> Send by email</button>
                        <button type="button" onClick={() => copy(via(text, "ln"), "Message copied")} className={`${btn.ghost} !h-10 !px-4`}><Copy size={15} /> Copy message</button>
                    </div>

                    {data.canManage && !cand && (
                        <div className="pt-3 border-t border-neutral-100 space-y-2 text-[13px] text-neutral-700">
                            <label className="flex items-center gap-2"><input type="checkbox" checked={setting.isPending && setting.variables.off !== undefined ? !setting.variables.off : data.closed !== "OFF"} disabled={setting.isPending} onChange={(e) => setting.mutate({ off: !e.target.checked })} /> Accept applications through the link</label>
                            <label className="flex items-center gap-2"><input type="checkbox" checked={setting.isPending && setting.variables.showClient !== undefined ? setting.variables.showClient : data.showClient} disabled={setting.isPending} onChange={(e) => setting.mutate({ showClient: e.target.checked })} /> Show the client&apos;s name on the page and in the message</label>
                        </div>
                    )}
                </div>
            )}
        </ModalShell>
    );
}

/** Green WhatsApp icon button used on job, candidate and interview rows. */
export function WhatsAppButton({ label, onClick, className = "" }: { label: string; onClick: () => void; className?: string }) {
    return (
        <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }} title={label} aria-label={label}
            className={`inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#128C4A] hover:bg-emerald-50 align-middle ${className}`}><WhatsAppIcon size={17} /></button>
    );
}
