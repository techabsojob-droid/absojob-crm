"use client";

import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { STATUS_STYLE, fmtDate, type TaskRow } from "./bits";
import { CreateTaskModal } from "./CreateTaskModal";
import { TaskDrawer } from "./TaskDrawer";
import { TaskListRow, useTaskMeta, useTasks } from "./TaskWidgets";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_DOTS = 3;

// Local calendar day as YYYY-MM-DD, the format due dates are stored in
const dayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromKey = (key: string) => new Date(`${key}T00:00:00`);

/** Whole weeks (Sunday first) covering the month. */
function monthDays(month: Date): Date[] {
    const y = month.getFullYear(), m = month.getMonth();
    const lead = new Date(y, m, 1).getDay();
    const cells = Math.ceil((lead + new Date(y, m + 1, 0).getDate()) / 7) * 7;
    return Array.from({ length: cells }, (_, i) => new Date(y, m, 1 - lead + i));
}

/** Dashboard card: month calendar of tasks by due date; click a day to see its tasks. */
export function TaskCalendar() {
    const { data: meta } = useTaskMeta();
    const [scope, setScope] = useState<"mine" | "all">("all");
    const { data: tasks = [], isLoading, isError } = useTasks(scope);
    const [selected, setSelected] = useState(() => dayKey(new Date()));
    const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);

    const today = dayKey(new Date());
    const byDay = new Map<string, TaskRow[]>();
    for (const t of tasks) {
        if (!t.dueDate) continue;
        const key = t.dueDate.slice(0, 10);
        byDay.set(key, [...(byDay.get(key) ?? []), t]);
    }
    // Open tasks first, so finished ones never hide them
    for (const list of byDay.values()) list.sort((a, b) => Number(a.status === "DONE") - Number(b.status === "DONE"));
    const dayTasks = byDay.get(selected) ?? [];
    const undated = tasks.filter((t) => !t.dueDate && t.status !== "DONE").length;

    const select = (d: Date) => {
        setSelected(dayKey(d));
        setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    };
    const shiftMonth = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
    const navButton = "w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100";

    return (
        <div className="bg-white rounded-2xl border border-neutral-200/80 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3">
                <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><CalendarDays size={16} /></span>
                    <div>
                        <h3 className="text-sm font-bold text-neutral-900">Task calendar</h3>
                        <p className="text-[11px] text-neutral-500">Tasks by due date. Click a day to see them.</p>
                    </div>
                </div>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-neutral-100">
                    {([["all", "All tasks"], ["mine", "My tasks"]] as const).map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={scope === value} onClick={() => setScope(value)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${scope === value ? "bg-white text-primary shadow-xs" : "text-neutral-500 hover:text-neutral-800"}`}>
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 border-t border-neutral-100">
                <div className="p-4 min-w-0">
                    <div className="flex items-center justify-between mb-2">
                        <p className="text-sm font-bold text-neutral-900" aria-live="polite">{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</p>
                        <div className="flex items-center gap-1">
                            <button type="button" onClick={() => select(new Date())} className="px-2.5 h-8 rounded-lg text-[11px] font-bold text-primary hover:bg-primary/5">Today</button>
                            <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className={navButton}><ChevronLeft size={16} /></button>
                            <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className={navButton}><ChevronRight size={16} /></button>
                        </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                        {WEEKDAYS.map((d) => <span key={d} className="py-1 text-center text-[10px] font-bold text-neutral-500">{d}</span>)}
                        {monthDays(month).map((d) => {
                            const key = dayKey(d);
                            const list = byDay.get(key) ?? [];
                            const isSelected = key === selected;
                            const isToday = key === today;
                            const tone = isSelected ? "bg-primary text-white"
                                : isToday ? "bg-primary/10 text-primary hover:bg-primary/15"
                                : d.getMonth() !== month.getMonth() ? "text-neutral-400 hover:bg-neutral-50"
                                : "text-neutral-800 hover:bg-neutral-100";
                            return (
                                <button
                                    key={key} type="button" onClick={() => select(d)}
                                    aria-pressed={isSelected} aria-current={isToday ? "date" : undefined}
                                    aria-label={`${d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}, ${list.length} ${list.length === 1 ? "task" : "tasks"}`}
                                    className={`h-12 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${tone}`}
                                >
                                    <span className={`text-xs leading-none ${isToday || isSelected ? "font-bold" : "font-medium"}`}>{d.getDate()}</span>
                                    <span className="h-2 flex items-center gap-0.5">
                                        {list.slice(0, MAX_DOTS).map((t) => (
                                            <span key={t.id} className={`w-1.5 h-1.5 rounded-full ${isSelected ? "bg-white" : t.isOverdue ? "bg-red-500" : STATUS_STYLE[t.status].dot}`} />
                                        ))}
                                        {list.length > MAX_DOTS && <span className="text-[9px] font-bold leading-none">+{list.length - MAX_DOTS}</span>}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="min-w-0 flex flex-col border-t lg:border-t-0 lg:border-l border-neutral-100">
                    <div className="flex items-center justify-between px-5 pt-4 pb-2">
                        <div>
                            <p className="text-sm font-bold text-neutral-900">{fromKey(selected).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p>
                            <p className="text-[11px] text-neutral-500">{dayTasks.length} {dayTasks.length === 1 ? "task" : "tasks"} due</p>
                        </div>
                        <button type="button" onClick={() => setCreating(true)} disabled={!meta} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-primary hover:bg-primary/5"><Plus size={13} /> New</button>
                    </div>
                    <div className="px-2 pb-3 flex-1 max-h-80 overflow-y-auto">
                        {isLoading ? <p className="px-3 py-6 text-xs text-neutral-500">Loading…</p>
                            : isError ? <p className="px-3 py-6 text-xs text-red-600">Couldn&apos;t load tasks. Trying again shortly.</p>
                            : dayTasks.length === 0 ? <p className="px-3 py-6 text-xs text-neutral-500 text-center">No tasks due on {fmtDate(selected)}.</p>
                            : dayTasks.map((t) => <TaskListRow key={t.id} t={t} hideDate showAssignee={scope === "all"} onOpen={() => setOpenKey(t.key)} />)}
                    </div>
                    {undated > 0 && <p className="px-5 py-2.5 border-t border-neutral-100 text-[11px] text-neutral-500">{undated} open {undated === 1 ? "task has" : "tasks have"} no due date, so {undated === 1 ? "it isn't" : "they aren't"} on the calendar.</p>}
                </div>
            </div>

            {creating && meta && <CreateTaskModal meta={meta} initial={{ dueDate: selected }} onClose={() => setCreating(false)} onCreated={() => setCreating(false)} />}
            {openKey && meta && <TaskDrawer taskKey={openKey} meta={meta} onClose={() => setOpenKey(null)} />}
        </div>
    );
}
