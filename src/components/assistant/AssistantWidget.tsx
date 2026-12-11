"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, Check, Loader2, Mic, MicOff, Plus, Send, Sparkles, X, Search, Zap } from "lucide-react";
import { useAuth } from "@/lib/auth";

// The chat as the API keeps it (OpenAI chat format); opaque here apart from what we display
type ToolCall = { id: string; type: string; function?: { name: string; arguments: string } };
type Msg = { role: "user" | "assistant" | "tool"; content?: string | null; tool_calls?: ToolCall[] };
interface Pending { id: string; method: string; path: string; summary: string }
interface Saved { messages: Msg[]; pending: Pending[] }

type Item =
    | { kind: "user"; text: string }
    | { kind: "bot"; text: string }
    | { kind: "step"; text: string; action: boolean };

const OPEN_PATHS = ["/login", "/register", "/maintenance", "/apply/"];
const CONTEXT_PREFIX = "(context:";
const STORE_VERSION = "v2"; // v1 chats were in another AI's format

const SUGGESTIONS: Record<string, string[]> = {
    TA: ["What interviews are scheduled today?", "Show my open jobs", "Find Java developers in Pune", "Create a follow-up task for tomorrow"],
    HR: ["Who is absent today?", "Show pending leave requests", "Who is joining this month?", "Show the 2026 holiday list"],
    FINANCE: ["How many invoices are unpaid?", "How much did we collect this month?", "Show pending expenses"],
    ADMIN: ["Give me today's company overview", "Which approvals are pending?", "How many placements this month?"],
    PORTAL: ["What is my leave balance?", "Check me in", "When is the next holiday?", "Show my tasks"],
};

function suggestionsFor(role: string): string[] {
    if (role === "SUPER_ADMIN") return SUGGESTIONS.ADMIN;
    if (role.startsWith("TA_")) return SUGGESTIONS.TA;
    if (role === "HR_ADMIN") return SUGGESTIONS.HR;
    if (role === "FINANCE_ADMIN") return SUGGESTIONS.FINANCE;
    return SUGGESTIONS.PORTAL;
}

function argsOf(t: ToolCall): Record<string, unknown> {
    try { return JSON.parse(t.function?.arguments || "{}"); } catch { return {}; }
}

function itemsOf(messages: Msg[]): Item[] {
    const items: Item[] = [];
    for (const m of messages) {
        const text = typeof m.content === "string" ? m.content : "";
        if (m.role === "user") {
            // Drop the time/page line the server adds in front of each question
            const shown = text.startsWith(CONTEXT_PREFIX) ? text.slice(text.indexOf("\n") + 1) : text;
            if (shown.trim()) items.push({ kind: "user", text: shown });
            continue;
        }
        if (m.role !== "assistant") continue;
        if (text.trim()) items.push({ kind: "bot", text });
        for (const t of m.tool_calls ?? []) {
            const a = argsOf(t);
            const name = t.function?.name;
            if (name === "crm_read") items.push({ kind: "step", text: `Checked ${String(a.path ?? "").replace(/^\/?(api\/)?/, "")}`, action: false });
            else if (name === "crm_action") items.push({ kind: "step", text: String(a.summary ?? "Action"), action: true });
            else if (name === "open_page") items.push({ kind: "step", text: `Opened ${String(a.path ?? "")}`, action: false });
        }
    }
    // Consecutive lookups read as one line
    return items.reduce<Item[]>((acc, it) => {
        const last = acc[acc.length - 1];
        if (it.kind === "step" && !it.action && last?.kind === "step" && !last.action) {
            const n = Number(/\+(\d+)$/.exec(last.text)?.[1] ?? 0) + 1;
            acc[acc.length - 1] = { ...last, text: `${last.text.replace(/ \+\d+$/, "")} +${n}` };
        } else acc.push(it);
        return acc;
    }, []);
}

/** **bold**, `code`, "- " bullets and line breaks, built as React nodes (no HTML injection). */
function inline(text: string): ReactNode[] {
    return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-neutral-100 px-1 text-[12px]">{part.slice(1, -1)}</code>;
        return <Fragment key={i}>{part}</Fragment>;
    });
}

function RichText({ text }: { text: string }) {
    const lines = text.split("\n");
    return (
        <div className="space-y-1">
            {lines.map((line, i) => {
                const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
                const num = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
                const head = /^#{1,4}\s+(.*)$/.exec(line);
                if (bullet) return <div key={i} className="flex gap-1.5 pl-1"><span className="text-neutral-400">•</span><span>{inline(bullet[1])}</span></div>;
                if (num) return <div key={i} className="flex gap-1.5 pl-1"><span className="text-neutral-400">{num[1]}.</span><span>{inline(num[2])}</span></div>;
                if (head) return <div key={i} className="pt-1 font-semibold">{inline(head[1])}</div>;
                if (!line.trim()) return <div key={i} className="h-1" />;
                return <div key={i}>{inline(line)}</div>;
            })}
        </div>
    );
}

// Browser speech recognition (Chrome / Edge); typed loosely since it is not in the TS DOM lib
type Recognition = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
function speechCtor(): (new () => Recognition) | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as Record<string, unknown>;
    return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => Recognition) | null;
}

export default function AssistantWidget() {
    const { user } = useAuth();
    const pathname = usePathname() ?? "/";
    const router = useRouter();
    const qc = useQueryClient();

    const storeKey = user ? `crm-assistant-${STORE_VERSION}:${user.id}` : "";
    const [open, setOpen] = useState(false);
    const [chat, setChat] = useState<Saved>({ messages: [], pending: [] });
    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState<string | null>(null); // text being sent, shown at once
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [cached, setCached] = useState(false);
    const [listening, setListening] = useState(false);
    const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN">("en-IN");
    const recRef = useRef<Recognition | null>(null);
    const endRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    // Keep the chat across page loads in this tab
    useEffect(() => {
        if (!storeKey) return;
        try {
            const saved = JSON.parse(sessionStorage.getItem(storeKey) ?? "null") as Saved | null;
            if (saved && Array.isArray(saved.messages)) setChat({ messages: saved.messages, pending: saved.pending ?? [] });
        } catch { /* ignore a broken copy */ }
    }, [storeKey]);
    useEffect(() => {
        if (storeKey) try { sessionStorage.setItem(storeKey, JSON.stringify(chat)); } catch { /* full: keep in memory only */ }
    }, [chat, storeKey]);

    // Ctrl/Cmd + J opens and closes it
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen((o) => !o); }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const items = useMemo(() => itemsOf(chat.messages), [chat.messages]);
    useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [items.length, sending, busy, chat.pending.length, open]);
    useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 50); }, [open]);

    const call = useCallback(async (payload: { text: string } | { approve: boolean }) => {
        setBusy(true);
        setError(null);
        setNotice(null);
        setCached(false);
        if ("text" in payload) setSending(payload.text);
        try {
            const res = await fetch("/api/assistant", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ messages: chat.messages, page: pathname, ...payload }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(data.error || "The assistant could not answer.");
                if ("text" in payload) setDraft(payload.text);
                return;
            }
            setChat({ messages: data.messages ?? [], pending: data.pending ?? [] });
            if (data.notice) setNotice(data.notice);
            setCached(!!data.cached);
            if (data.error) setError(data.error);
            if (data.changed) qc.invalidateQueries();
            if (data.navigate) router.push(data.navigate);
        } catch {
            setError("Network problem. Check your connection and try again.");
            if ("text" in payload) setDraft(payload.text);
        } finally {
            setBusy(false);
            setSending(null);
        }
    }, [chat.messages, pathname, qc, router]);

    const send = (text?: string) => {
        const t = (text ?? draft).trim();
        if (!t || busy) return;
        setDraft("");
        call({ text: t });
    };

    const newChat = () => {
        if (busy) return;
        setChat({ messages: [], pending: [] });
        setError(null);
        setNotice(null);
    };

    const toggleMic = () => {
        if (listening) { recRef.current?.stop(); return; }
        const Ctor = speechCtor();
        if (!Ctor) { setError("Voice input works in Chrome or Edge."); return; }
        const rec = new Ctor();
        rec.lang = voiceLang;
        rec.interimResults = true;
        rec.continuous = false;
        const before = draft ? `${draft.trim()} ` : "";
        rec.onresult = (e) => {
            const said = Array.from(e.results).map((r) => r[0].transcript).join("");
            setDraft(before + said);
        };
        rec.onend = () => { setListening(false); recRef.current = null; inputRef.current?.focus(); };
        rec.onerror = () => { setListening(false); recRef.current = null; };
        recRef.current = rec;
        setListening(true);
        rec.start();
    };

    if (!user || user.assistant === false || OPEN_PATHS.some((p) => pathname.startsWith(p))) return null;

    const empty = items.length === 0 && !sending;

    return (
        <>
            {!open && (
                <button
                    onClick={() => setOpen(true)}
                    title="AbsoJob Assistant (Ctrl+J)"
                    className="fixed bottom-5 right-5 z-[60] flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 transition hover:scale-105 hover:bg-indigo-700"
                >
                    <Sparkles size={20} />
                </button>
            )}

            {open && (
                <div className="fixed bottom-5 right-5 z-[60] flex h-[min(640px,calc(100vh-40px))] w-[min(420px,calc(100vw-40px))] flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
                    {/* Header */}
                    <div className="flex items-center gap-2 border-b border-neutral-100 bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 text-white">
                        <Bot size={18} />
                        <div className="flex-1">
                            <div className="text-sm font-semibold leading-tight">AbsoJob Assistant</div>
                            <div className="text-[11px] text-white/75">Ask a question or tell me what to do</div>
                        </div>
                        <button onClick={newChat} disabled={busy} title="New chat" className="rounded-md p-1.5 hover:bg-white/15 disabled:opacity-50"><Plus size={16} /></button>
                        <button onClick={() => setOpen(false)} title="Close (Ctrl+J)" className="rounded-md p-1.5 hover:bg-white/15"><X size={16} /></button>
                    </div>

                    {/* Messages */}
                    <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-[13.5px] leading-relaxed text-neutral-800">
                        {empty && (
                            <div className="space-y-3">
                                <div className="rounded-xl bg-indigo-50 p-3 text-indigo-900">
                                    Hi {user.name.split(" ")[0]}! Ask me anything about the CRM, or tell me what to do: jobs, candidates, tasks, interviews, leave, attendance. I will always ask you to confirm before I change anything.
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {suggestionsFor(user.role).map((s) => (
                                        <button key={s} onClick={() => send(s)} className="rounded-full border border-neutral-200 px-3 py-1.5 text-left text-[12.5px] text-neutral-700 hover:border-indigo-300 hover:bg-indigo-50">{s}</button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {items.map((it, i) =>
                            it.kind === "user" ? (
                                <div key={i} className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 text-white">{it.text}</div></div>
                            ) : it.kind === "bot" ? (
                                <div key={i} className="max-w-[92%] rounded-2xl rounded-bl-md bg-neutral-100 px-3 py-2"><RichText text={it.text} /></div>
                            ) : (
                                <div key={i} className={`flex items-center gap-1.5 text-[11.5px] ${it.action ? "text-emerald-700" : "text-neutral-400"}`}>
                                    {it.action ? <Zap size={11} /> : <Search size={11} />} {it.text}
                                </div>
                            ),
                        )}

                        {sending && <div className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600/80 px-3 py-2 text-white">{sending}</div></div>}
                        {busy && <div className="flex items-center gap-2 text-[12px] text-neutral-500"><Loader2 size={13} className="animate-spin" /> Working on it…</div>}

                        {chat.pending.length > 0 && !busy && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                                <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-amber-800">Confirm?</div>
                                <ul className="mb-3 space-y-1.5">
                                    {chat.pending.map((p) => (
                                        <li key={p.id} className="flex gap-2 text-amber-950"><Zap size={13} className="mt-1 shrink-0" /> <span>{p.summary}</span></li>
                                    ))}
                                </ul>
                                <div className="flex gap-2">
                                    <button onClick={() => call({ approve: true })} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-emerald-700"><Check size={14} /> Confirm</button>
                                    <button onClick={() => call({ approve: false })} className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-[13px] text-neutral-700 hover:bg-neutral-50">Cancel</button>
                                </div>
                            </div>
                        )}

                        {cached && !busy && <div className="text-[11px] text-neutral-400">Answered from cache (asked a few minutes ago)</div>}
                        {notice && <div className="rounded-lg bg-neutral-50 px-3 py-2 text-[12.5px] text-neutral-600">{notice}</div>}
                        {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{error}</div>}
                        <div ref={endRef} />
                    </div>

                    {/* Input */}
                    <div className="border-t border-neutral-100 p-3">
                        <div className="flex items-end gap-2 rounded-xl border border-neutral-200 px-2 py-1.5 focus-within:border-indigo-400">
                            <textarea
                                ref={inputRef}
                                value={draft}
                                onChange={(e) => setDraft(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                                rows={1}
                                placeholder={listening ? "Listening…" : chat.pending.length ? "Or type something else (cancels the pending action)" : "Type or use the mic…"}
                                className="max-h-32 min-h-[36px] flex-1 resize-none bg-transparent px-1 py-1.5 text-[13.5px] outline-none placeholder:text-neutral-400"
                            />
                            <button
                                onClick={() => setVoiceLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN"))}
                                title="Voice language"
                                className="mb-1 rounded-md px-1.5 py-1 text-[11px] font-semibold text-neutral-500 hover:bg-neutral-100"
                            >
                                {voiceLang === "en-IN" ? "EN" : "हिं"}
                            </button>
                            <button onClick={toggleMic} title={listening ? "Stop" : "Speak"} className={`mb-0.5 rounded-lg p-2 ${listening ? "animate-pulse bg-red-100 text-red-600" : "text-neutral-500 hover:bg-neutral-100"}`}>
                                {listening ? <MicOff size={16} /> : <Mic size={16} />}
                            </button>
                            <button onClick={() => send()} disabled={busy || !draft.trim()} className="mb-0.5 rounded-lg bg-indigo-600 p-2 text-white hover:bg-indigo-700 disabled:opacity-40"><Send size={16} /></button>
                        </div>
                        <div className="mt-1.5 px-1 text-[10.5px] text-neutral-400">AI can make mistakes: double-check important details. Ctrl+J opens and closes this.</div>
                    </div>
                </div>
            )}
        </>
    );
}
