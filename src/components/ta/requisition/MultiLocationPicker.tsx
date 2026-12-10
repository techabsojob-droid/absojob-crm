"use client";

import { useState } from "react";
import { AlertTriangle, Building2, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { MAX_JOB_LOCATIONS } from "@/lib/job-locations";
import { IndiaLocationPicker, type LocationValue } from "./IndiaLocationPicker";
import { inputCls } from "./controls";
import { EMPTY_ENTRY, checkEntries, entryLabel, type LocationEntry } from "./location-fields";

/**
 * Where the job is open. One place works exactly like before; "Add another location" turns it into a list
 * where each place can be another area of the same city or a different city, with optional openings per place.
 */
export function MultiLocationPicker({ value, onChange, errors = {}, totalOpenings, required = { area: false, place: false } }: {
    value: LocationEntry[];
    onChange: (v: LocationEntry[]) => void;
    errors?: Partial<Record<keyof LocationValue | "locations", string>>;
    totalOpenings?: string;
    required?: { area: boolean; place: boolean };
}) {
    const list = value.length ? value : [EMPTY_ENTRY];
    const [open, setOpen] = useState<number>(() => (list.length > 1 ? -1 : 0));
    const many = list.length > 1;
    const update = (i: number, patch: Partial<LocationEntry>) => onChange(list.map((e, k) => (k === i ? { ...e, ...patch } : e)));
    const remove = (i: number) => {
        const next = list.filter((_, k) => k !== i);
        onChange(next.length ? next : [EMPTY_ENTRY]);
        setOpen(next.length <= 1 ? 0 : -1);
    };
    const add = (sameCityAs?: LocationEntry) => {
        if (list.length >= MAX_JOB_LOCATIONS) return;
        const base: LocationEntry = sameCityAs
            ? { ...EMPTY_ENTRY, locationStateCode: sameCityAs.locationStateCode, locationStateName: sameCityAs.locationStateName, locationDistrictId: sameCityAs.locationDistrictId, locationDistrictName: sameCityAs.locationDistrictName, locationCityId: sameCityAs.locationCityId, locationCityName: sameCityAs.locationCityName }
            : EMPTY_ENTRY;
        onChange([...list, base]);
        setOpen(list.length);
    };
    const last = [...list].reverse().find((e) => e.locationCityId);
    const split = list.reduce((t, e) => t + (Number(e.openings) || 0), 0);
    const total = Number(totalOpenings) || 0;
    const listError = errors.locations ?? (many ? checkEntries(list, totalOpenings ?? "") : undefined);

    // A single place: the usual picker, with a way to add more
    if (!many) {
        return (
            <div className="space-y-3">
                <IndiaLocationPicker value={list[0]} onChange={(v) => update(0, v)} errors={errors} required={required} />
                {errors.locations && <p className="text-xs text-red-600">{errors.locations}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                    {list[0].locationCityId && (
                        <button type="button" onClick={() => { add(list[0]); }} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-dashed border-primary/50 text-xs font-semibold text-primary hover:bg-primary/5">
                            <Plus size={13} /> Another area in {list[0].locationCityName}
                        </button>
                    )}
                    <button type="button" onClick={() => add()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-dashed border-neutral-300 text-xs font-semibold text-neutral-700 hover:bg-neutral-50">
                        <Plus size={13} /> {list[0].locationCityId ? "Another city" : "Add another location"}
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
                <MapPin size={15} className="text-primary" />
                <span className="font-semibold text-neutral-800">Open in {list.length} locations</span>
                {split > 0 && <span className={`text-xs ${total && split > total ? "text-red-600 font-semibold" : "text-neutral-500"}`}>· {split}{total ? ` of ${total}` : ""} openings split by location</span>}
            </div>
            {listError && <p className="text-xs text-red-600 flex items-start gap-1"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{listError}</p>}
            <ul className="space-y-2">
                {list.map((e, i) => (
                    <li key={i} className={`rounded-xl border ${open === i ? "border-primary/40 bg-primary/[0.02]" : "border-neutral-200 bg-white"}`}>
                        <div className="flex items-center gap-3 px-3 py-2.5">
                            <span className="h-6 w-6 shrink-0 rounded-full bg-neutral-100 text-[11px] font-bold text-neutral-600 flex items-center justify-center">{i + 1}</span>
                            <button type="button" onClick={() => setOpen(open === i ? -1 : i)} className="flex-1 min-w-0 text-left">
                                <span className={`block text-sm truncate ${entryLabel(e) ? "font-semibold text-neutral-900" : "italic text-neutral-400"}`}>{entryLabel(e) || "Pick the location"}</span>
                                <span className="block text-xs text-neutral-500 truncate">{[e.locationDistrictName !== e.locationCityName ? e.locationDistrictName : "", e.locationStateName, e.locationPincode].filter(Boolean).join(" · ")}</span>
                            </button>
                            <label className="flex items-center gap-1.5 text-xs text-neutral-500 shrink-0">
                                Openings
                                <input inputMode="numeric" value={e.openings} placeholder="—" aria-label={`Openings at location ${i + 1}`}
                                    onChange={(ev) => update(i, { openings: ev.target.value.replace(/\D/g, "").slice(0, 3) })} className={`${inputCls()} !h-8 !w-14 text-center`} />
                            </label>
                            <button type="button" onClick={() => setOpen(open === i ? -1 : i)} className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100" aria-label={`Edit location ${i + 1}`}><Pencil size={14} /></button>
                            <button type="button" onClick={() => remove(i)} className="p-1.5 rounded-lg text-neutral-500 hover:bg-red-50 hover:text-red-600" aria-label={`Remove location ${i + 1}`}><Trash2 size={14} /></button>
                        </div>
                        {open === i && (
                            <div className="border-t border-neutral-100 p-3">
                                <IndiaLocationPicker key={i} value={e} onChange={(v) => update(i, v)} errors={i === 0 ? errors : {}} required={required} />
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {list.length < MAX_JOB_LOCATIONS && (
                <div className="flex flex-wrap gap-2">
                    {last && (
                        <button type="button" onClick={() => add(last)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-dashed border-primary/50 text-xs font-semibold text-primary hover:bg-primary/5">
                            <Building2 size={13} /> Another area in {last.locationCityName}
                        </button>
                    )}
                    <button type="button" onClick={() => add()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-dashed border-neutral-300 text-xs font-semibold text-neutral-700 hover:bg-neutral-50">
                        <Plus size={13} /> Another city
                    </button>
                </div>
            )}
            <p className="text-xs text-neutral-500">Openings per location are optional. Leave them blank if the client hasn&apos;t split the positions.</p>
        </div>
    );
}
