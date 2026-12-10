"use client";

// The read-only view of a job's form values, shared by the email preview and the draft review.

import { EMPLOYMENT_TYPES, JOB_CATEGORIES, PRIORITIES, WORK_MODES, optLabel } from "@/lib/requisition-options";
import { RichText } from "./controls";
import type { RequisitionFormValues } from "./RequisitionWizard";
import { entriesOf, entryLabel } from "./location-fields";

export const money = (a?: string, b?: string) => {
    const x = a ? `₹${a}` : "", y = b ? `₹${b}` : "";
    return x && y ? `${x} – ${y} LPA` : x ? `From ${x} LPA` : y ? `Up to ${y} LPA` : "";
};
// 0 – 0 is what a job saved without any experience holds
const years = (a?: string, b?: string) => (a === "0" && b === "0" ? "" : a && b ? `${a} – ${b} years` : a ? `${a}+ years` : b ? `Up to ${b} years` : "");
/** The job's places: one line each, with openings when split. */
export const placesOf = (v: Partial<RequisitionFormValues>) => entriesOf(v).filter((e) => e.locationStateCode || e.locationLocality);
const placeOf = (v: Partial<RequisitionFormValues>) => {
    const ps = placesOf(v);
    if (ps.length <= 1) return [v.locationLocality, v.locationCityName, v.locationDistrictName && v.locationDistrictName !== v.locationCityName ? v.locationDistrictName : "", v.locationStateName].filter(Boolean).join(", ");
    return (
        <ul className="space-y-0.5">
            {ps.map((e, i) => <li key={i}>{entryLabel(e)}{e.locationStateName ? <span className="text-neutral-500">, {e.locationStateName}</span> : null}{e.openings ? <span className="text-neutral-500"> · {e.openings} opening{e.openings === "1" ? "" : "s"}</span> : null}</li>)}
        </ul>
    );
};
export const shortPlace = (v: Partial<RequisitionFormValues>) => {
    const ps = placesOf(v);
    return ps.length > 1 ? `${ps[0].locationCityName || entryLabel(ps[0])} +${ps.length - 1} more` : v.locationCityName;
};

function Row({ label, value, emptyText = "Not added" }: { label: string; value?: React.ReactNode; emptyText?: string }) {
    const empty = value === undefined || value === null || value === "";
    return (
        <div className="grid grid-cols-[140px_1fr] gap-3 py-2 text-sm">
            <dt className="text-neutral-500">{label}</dt>
            <dd className={empty ? "text-neutral-400 italic" : "text-neutral-900"}>{empty ? emptyText : value}</dd>
        </div>
    );
}

function Chips({ items, tone = "neutral" }: { items?: string[]; tone?: "neutral" | "primary" }) {
    if (!items?.length) return null;
    return (
        <div className="flex flex-wrap gap-1.5">
            {items.map((s) => <span key={s} className={`rounded-lg px-2 py-0.5 text-xs font-medium ${tone === "primary" ? "bg-primary/10 text-primary" : "bg-neutral-100 text-neutral-700"}`}>{s}</span>)}
        </div>
    );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="bg-white rounded-2xl border border-neutral-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5">
            <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1">{title}</h2>
            <dl className="divide-y divide-neutral-100">{children}</dl>
        </section>
    );
}


/** Every detail of the job, grouped in cards. `emptyText` is shown for a blank field. */
export function JobPreviewCards({ v, emptyText = "Not added" }: { v: Partial<RequisitionFormValues>; emptyText?: string }) {
    return (
        <>
            <div className="grid md:grid-cols-2 gap-4">
                <Card title="Basics">
                    <Row emptyText={emptyText} label="Openings" value={v.openings} />
                    <Row emptyText={emptyText} label="Priority" value={optLabel(PRIORITIES, v.priority)} />
                    <Row emptyText={emptyText} label="Employment type" value={optLabel(EMPLOYMENT_TYPES, v.employmentType)} />
                    <Row emptyText={emptyText} label="Department" value={v.department} />
                    <Row emptyText={emptyText} label="Job category" value={optLabel(JOB_CATEGORIES, v.jobCategory)} />
                    {v.channel && <Row emptyText={emptyText} label="Sales channel" value={v.channel} />}
                    <Row emptyText={emptyText} label="Client job ID" value={v.clientRequisitionId} />
                </Card>
                <Card title="Location & work">
                    <Row emptyText={emptyText} label="Work mode" value={optLabel(WORK_MODES, v.workMode)} />
                    <Row emptyText={emptyText} label={placesOf(v).length > 1 ? `Locations (${placesOf(v).length})` : "Location"} value={placeOf(v)} />
                    {v.travelRequired && <Row emptyText={emptyText} label="Travel" value="Required" />}
                    {v.relocationRequired && <Row emptyText={emptyText} label="Relocation" value="Required" />}
                    <Row emptyText={emptyText} label="Joining" value={[v.joiningPreference, v.targetJoiningDate].filter(Boolean).join(" · ")} />
                </Card>
                <Card title="Candidate requirements">
                    <Row emptyText={emptyText} label="Experience" value={years(v.experienceMinYears, v.experienceMaxYears)} />
                    <Row emptyText={emptyText} label="Salary (CTC)" value={money(v.salaryAmountMin, v.salaryAmountMax)} />
                    <Row emptyText={emptyText} label="Notice period" value={v.noticePeriodPreference} />
                    <Row emptyText={emptyText} label="Qualification" value={[v.minimumQualification, v.preferredQualification].filter(Boolean).join(" · ")} />
                    <Row emptyText={emptyText} label="Must-have skills" value={v.skills?.length ? <Chips items={v.skills} tone="primary" /> : undefined} />
                    <Row emptyText={emptyText} label="Good to have" value={v.preferredSkills?.length ? <Chips items={v.preferredSkills} /> : undefined} />
                    {!!v.certifications?.length && <Row emptyText={emptyText} label="Certifications" value={<Chips items={v.certifications} />} />}
                </Card>
                <Card title="Client & hiring">
                    <Row emptyText={emptyText} label="Contact person" value={v.clientContactName} />
                    <Row emptyText={emptyText} label="Contact email" value={v.clientContactEmail} />
                    <Row emptyText={emptyText} label="Contact phone" value={v.clientContactPhone} />
                    <Row emptyText={emptyText} label="Hiring manager" value={v.hiringManagerName} />
                    <Row emptyText={emptyText} label="Interview rounds" value={v.interviewRounds?.length ? v.interviewRounds.join(" → ") : undefined} />
                </Card>
            </div>

            {v.additionalRequirements && (
                <Card title="Other requirements"><p className="py-2 text-sm text-neutral-800 whitespace-pre-line">{v.additionalRequirements}</p></Card>
            )}
            {v.responsibilitiesHtml && (
                <Card title="Key responsibilities"><div className="py-2"><RichText html={v.responsibilitiesHtml} /></div></Card>
            )}
            <Card title="Job description">
                <div className="py-2">{v.descriptionHtml ? <RichText html={v.descriptionHtml} /> : <p className="text-sm italic text-neutral-400">{emptyText}</p>}</div>
            </Card>
            {v.internalNotes && (
                <Card title="Notes for recruiters (internal)">
                    <p className="py-2 text-sm text-neutral-800 whitespace-pre-line break-words">{v.internalNotes}</p>
                </Card>
            )}
        </>
    );
}
