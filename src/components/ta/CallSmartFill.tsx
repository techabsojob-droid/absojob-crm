"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Sparkles, X } from "lucide-react";
import { api } from "@/lib/api";

/** What the AI read from the notes (see src/lib/ai/call-notes.ts). */
export interface CallNotesFill {
    callStatus?: string; candidateInterest?: string; remarks?: string; callOutcome?: string;
    currentCtcLpa?: number; expectedCtcLpa?: number; noticePeriodDays?: number; durationMins?: number;
    nextAction?: string; followUpDate?: string;
    currentLocation?: string; reasonForJobChange?: string; interviewAvailability?: string;
    offerInHand?: boolean; offerInHandCtcLpa?: number; willingToRelocate?: string;
    skillsAssessed?: string[]; strengths?: string; concerns?: string; screeningFeedback?: string;
}

// Browser speech recognition (Chrome / Edge); not in the TS DOM lib
type Recognition = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
function speechCtor(): (new () => Recognition) | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as Record<string, unknown>;
    return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => Recognition) | null;
}

/**
 * "Tell it in your words": the recruiter types or speaks what happened (Hindi, English or both) and
 * one AI call fills the form below. Nothing is saved until they press Save; tokens are used only on the button.
 */
export function CallSmartFill({ context, onFill }: { context?: string; onFill: (f: CallNotesFill) => void }) {
    const [open, setOpen] = useState(false);
    const [notes, setNotes] = useState("");
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [listening, setListening] = useState(false);
    const [lang, setLang] = useState<"hi-IN" | "en-IN">("hi-IN");
    const rec = useRef<Recognition | null>(null);
    useEffect(() => () => rec.current?.stop(), []);

    const mic = () => {
        if (listening) { rec.current?.stop(); return; }
        const Ctor = speechCtor();
        if (!Ctor) { setMsg({ ok: false, text: "Voice works in Chrome or Edge. You can type instead." }); return; }
        const r = new Ctor();
        r.lang = lang; r.interimResults = true; r.continuous = true;
        const before = notes ? `${notes.trim()} ` : "";
        r.onresult = (e) => setNotes(before + Array.from(e.results).map((x) => x[0].transcript).join(" "));
        r.onend = () => { setListening(false); rec.current = null; };
        r.onerror = () => { setListening(false); rec.current = null; };
        rec.current = r; setListening(true); setMsg(null); r.start();
    };

    const fill = async () => {
        rec.current?.stop();
        if (notes.trim().length < 8 || busy) return;
        setBusy(true); setMsg(null);
        try {
            const r = await api<{ fill: CallNotesFill }>("/api/ta/calls/smart-fill", "POST", { notes, context });
            const n = Object.keys(r.fill).length;
            onFill(r.fill);
            setMsg(n ? { ok: true, text: `Filled ${n} field${n > 1 ? "s" : ""} below. Check them, then save.` } : { ok: false, text: "Couldn't find call details in that. Add a bit more." });
        } catch (e) {
            setMsg({ ok: false, text: (e as Error).message });
        } finally { setBusy(false); }
    };

    if (!open) {
        return (
            <button type="button" onClick={() => setOpen(true)}
                className="w-full flex items-center gap-2.5 rounded-lg border border-dashed border-indigo-300 bg-indigo-50/50 px-3 py-2.5 text-left hover:bg-indigo-50 cursor-pointer">
                <Sparkles size={16} className="text-indigo-600 shrink-0" />
                <span className="text-[12.5px]"><b className="text-indigo-900">Just tell what happened</b>
                    <span className="block text-indigo-700/80">Type or speak in Hindi / English — AI fills the form for you</span></span>
            </button>
        );
    }

    return (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-2">
            <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-semibold text-indigo-900 flex items-center gap-1.5"><Sparkles size={14} /> Tell what happened on the call</p>
                <button type="button" aria-label="Close" onClick={() => { rec.current?.stop(); setOpen(false); }} className="text-neutral-400 hover:text-neutral-700"><X size={14} /></button>
            </div>
            <textarea rows={3} autoFocus maxLength={3000} value={notes} onChange={(e) => setNotes(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); void fill(); } }}
                placeholder={listening ? "Listening… speak now" : "e.g. Baat hui, interested hai. Abhi 12 LPA, 16 chahiye, 30 din notice. Pune mein hai. Kal shaam 6 baje call karna."}
                className="w-full rounded-md border border-indigo-200 bg-white px-3 py-2 text-[13px] outline-none focus:border-indigo-400" />
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={mic} title={listening ? "Stop" : "Speak"}
                    className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 ${listening ? "animate-pulse border-red-300 bg-red-50 text-red-700" : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"}`}>
                    {listening ? <MicOff size={13} /> : <Mic size={13} />} {listening ? "Stop" : "Speak"}
                </button>
                <button type="button" onClick={() => setLang(lang === "hi-IN" ? "en-IN" : "hi-IN")} disabled={listening} title="Voice language"
                    className="h-8 px-2 rounded-md border border-neutral-200 bg-white text-xs text-neutral-600">{lang === "hi-IN" ? "हिं" : "EN"}</button>
                <button type="button" onClick={() => void fill()} disabled={busy || notes.trim().length < 8}
                    className="h-8 px-3 rounded-md bg-indigo-600 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 ml-auto">
                    <Sparkles size={13} /> {busy ? "Reading…" : "Fill form"}
                </button>
            </div>
            {msg && <p className={`text-[11.5px] ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
        </div>
    );
}
