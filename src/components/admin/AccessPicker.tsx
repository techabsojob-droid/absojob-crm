"use client";

import { useState } from "react";
import { ShieldCheck, RotateCcw } from "lucide-react";
import { GRANT_ROLE, GRANTABLE_WORKSPACES, WORKSPACE_LABEL, workspacesFor } from "@/lib/access";
import type { UserRole, Workspace } from "@/lib/types";
import { PAGE_SECTIONS, SECTION_PAGES, pickedPages, sectionOfPage, type PageSection } from "@/lib/page-access";

const SECTION_HINT: Record<"TA" | "HR" | "FINANCE", string> = {
    TA: "Jobs, candidates, pipeline and clients",
    HR: "Employees, leave, attendance and payroll",
    FINANCE: "Invoices, expenses, vendors and accounting",
};

const roleName = (r: string) => r.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Super Admin control for what one person can open: whole sections, and optionally only
 * some pages inside a section. `value` null = the sections their role opens;
 * `pages` null = every page of those sections.
 */
export function AccessPicker({ role, value, onChange, pages, onPagesChange }: {
    role: string;
    value: Workspace[] | null;
    onChange: (v: Workspace[] | null) => void;
    pages: string[] | null;
    onPagesChange: (v: string[] | null) => void;
}) {
    // Sections switched to "only some pages" (kept here so the list stays open before any page is ticked)
    const [limited, setLimited] = useState<Set<PageSection>>(
        () => new Set(PAGE_SECTIONS.filter((s) => (pages ?? []).some((p) => sectionOfPage(p) === s))),
    );

    if (role === "SUPER_ADMIN") {
        return (
            <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50 text-[11px] text-neutral-600 flex items-start gap-2">
                <ShieldCheck size={14} className="text-primary shrink-0 mt-0.5" />
                <span>The Super Admin always has every section and page, including the Admin Console.</span>
            </div>
        );
    }

    const own = workspacesFor(role as UserRole);
    const roleDefault = GRANTABLE_WORKSPACES.filter((w) => own.includes(w));
    const current = value ?? roleDefault;
    const picked = pages ?? [];
    const custom = value !== null || picked.length > 0;

    const setPages = (next: string[]) => onPagesChange(next.length ? next : null);

    const toggle = (ws: Workspace) => {
        const turningOff = current.includes(ws);
        const next = turningOff ? current.filter((w) => w !== ws) : [...current, ws];
        const ordered = GRANTABLE_WORKSPACES.filter((w) => next.includes(w));
        const same = ordered.length === roleDefault.length && ordered.every((w) => roleDefault.includes(w));
        onChange(same ? null : ordered);
        if (turningOff) {
            setPages(picked.filter((p) => sectionOfPage(p) !== ws));
            setLimited((prev) => { const n = new Set(prev); n.delete(ws as PageSection); return n; });
        }
    };

    const setMode = (s: PageSection, some: boolean) => {
        setLimited((prev) => { const n = new Set(prev); if (some) n.add(s); else n.delete(s); return n; });
        if (!some) setPages(picked.filter((p) => sectionOfPage(p) !== s));
    };

    const togglePage = (path: string) =>
        setPages(picked.includes(path) ? picked.filter((p) => p !== path) : [...picked, path]);

    const reset = () => {
        onChange(null);
        onPagesChange(null);
        setLimited(new Set());
    };

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-neutral-700">Section & Page Access</label>
                {custom ? (
                    <button
                        type="button"
                        onClick={reset}
                        className="flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                    >
                        <RotateCcw size={11} /> Reset to role default
                    </button>
                ) : (
                    <span className="text-[10px] font-semibold text-neutral-400">Role default</span>
                )}
            </div>
            <div className="rounded-xl border border-neutral-200 divide-y divide-neutral-100">
                {GRANTABLE_WORKSPACES.map((ws) => {
                    const key = ws as PageSection;
                    const on = current.includes(ws);
                    const extra = on && !own.includes(ws);
                    const removed = !on && own.includes(ws);
                    const some = on && limited.has(key);
                    const sectionPages = SECTION_PAGES[key];
                    const count = sectionPages.filter((p) => picked.includes(p.path)).length;
                    return (
                        <div key={ws}>
                            <label className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-neutral-50">
                                <input
                                    type="checkbox"
                                    checked={on}
                                    onChange={() => toggle(ws)}
                                    className="w-4 h-4 rounded border-neutral-300 text-primary focus:ring-primary cursor-pointer"
                                />
                                <span className="flex-1 min-w-0">
                                    <span className="block text-xs font-semibold text-neutral-800">{WORKSPACE_LABEL[ws]}</span>
                                    <span className="block text-[10px] text-neutral-400">{SECTION_HINT[key]}</span>
                                </span>
                                {extra && (
                                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">
                                        Added · as {roleName(GRANT_ROLE[key])}
                                    </span>
                                )}
                                {removed && (
                                    <span className="text-[10px] font-semibold text-red-600 bg-red-50 border border-red-100 rounded-md px-1.5 py-0.5 whitespace-nowrap">
                                        Removed
                                    </span>
                                )}
                            </label>
                            {on && (
                                <div className="pl-10 pr-3 pb-3 space-y-2">
                                    <div className="inline-flex rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 text-[11px] font-semibold">
                                        <button
                                            type="button"
                                            onClick={() => setMode(key, false)}
                                            className={`px-2.5 py-1 rounded-md ${!some ? "bg-white text-neutral-900 shadow-xs" : "text-neutral-500"}`}
                                        >
                                            All pages
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setMode(key, true)}
                                            className={`px-2.5 py-1 rounded-md ${some ? "bg-white text-neutral-900 shadow-xs" : "text-neutral-500"}`}
                                        >
                                            Only some pages{some && count > 0 ? ` (${count})` : ""}
                                        </button>
                                    </div>
                                    {some && (
                                        <>
                                            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                                                {sectionPages.map((pg) => (
                                                    <label key={pg.path} className="flex items-center gap-2 text-[11px] text-neutral-700 cursor-pointer py-0.5">
                                                        <input
                                                            type="checkbox"
                                                            checked={picked.includes(pg.path)}
                                                            onChange={() => togglePage(pg.path)}
                                                            className="w-3.5 h-3.5 rounded border-neutral-300 text-primary focus:ring-primary cursor-pointer"
                                                        />
                                                        <span className="truncate">{pg.label}</span>
                                                    </label>
                                                ))}
                                            </div>
                                            {count === 0 && (
                                                <p className="text-[10px] font-medium text-amber-700">
                                                    Tick at least one page. With none ticked, every page of {WORKSPACE_LABEL[ws]} stays open.
                                                </p>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
            <p className="text-[10px] text-neutral-400 leading-relaxed">
                My Workspace, the person&apos;s own Daily Report and Tasks are always on. The Admin Console comes only with
                the Super Admin role. In an added section the person works with that section&apos;s role.
            </p>
        </div>
    );
}

/** Compact list of the sections a person can open (and how many pages, where limited), for cards and tables. */
export function AccessChips({ workspaces, custom, pageAccess }: { workspaces?: Workspace[]; custom?: boolean; pageAccess?: string[] | null }) {
    const list = (workspaces ?? []).filter((w) => w !== "PORTAL");
    return (
        <div className="flex flex-wrap items-center gap-1">
            {list.length === 0 ? (
                <span className="text-[10px] text-neutral-400">My Workspace only</span>
            ) : list.map((w) => {
                const pg = pickedPages(pageAccess, w);
                return (
                    <span
                        key={w}
                        title={pg ? pg.map((p) => p.label).join(", ") : undefined}
                        className="text-[10px] font-semibold text-neutral-700 bg-white border border-neutral-200 rounded-md px-1.5 py-0.5"
                    >
                        {WORKSPACE_LABEL[w]}{pg ? ` · ${pg.length} page${pg.length > 1 ? "s" : ""}` : ""}
                    </span>
                );
            })}
            {(custom || !!pageAccess?.length) && (
                <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-1.5 py-0.5">Custom</span>
            )}
        </div>
    );
}
