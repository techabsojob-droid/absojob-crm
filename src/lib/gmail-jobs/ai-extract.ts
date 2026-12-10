// ─── Reading a job email with AI (server only) ──
// The rule-based parser (parse.ts) only finds what is written as "Label: value". Here the
// AI reads the whole email and JD like a recruiter would:
//  • one email can list several jobs (a vacancy table): each becomes its own job;
//  • it works out the job title even when the mail never says "Title";
//  • it writes a clean job description instead of copying the mail, and puts instructions
//    meant for the agency (how to share profiles, interview slots, meeting links) in the
//    internal notes;
//  • it converts pay to LPA, recognises the client and fills the full requisition form.
// Every value is checked again before it is used.

import type { RequisitionFormValues } from "@/components/ta/requisition/RequisitionWizard";
import type { QuickJobValues } from "@/components/ta/requisition/quick-values";
import {
    DEFAULT_DEPARTMENTS, DEFAULT_INTERVIEW_ROUNDS, EMPLOYMENT_TYPES, JOB_CATEGORIES, JOINING_TIMELINES, NOTICE_PERIODS,
    PRIORITIES, QUALIFICATIONS, SALES_CHANNEL_VALUES, WORK_MODES,
} from "@/lib/requisition-options";
import { AI_MODEL, openai, reasoningParams } from "@/lib/ai/openai";
import type { CityMatch, ClientForMatch, JobEmailInput } from "./parse";
import { MAX_JOB_LOCATIONS } from "@/lib/job-locations";
import { fieldsOf, type LocationEntry } from "@/components/ta/requisition/location-fields";

/** Fields of the full form that Quick Create doesn't show; kept and sent with the job. */
export type ExtraJobValues = Partial<Pick<RequisitionFormValues,
    | "department" | "jobCategory" | "employmentType" | "channel" | "clientRequisitionId"
    | "noticePeriodPreference" | "joiningPreference" | "preferredSkills" | "minimumQualification" | "preferredQualification" | "certifications"
    | "responsibilitiesHtml" | "additionalRequirements" | "travelRequired" | "relocationRequired"
    | "hiringManagerName" | "targetJoiningDate" | "interviewRounds" | "internalNotes"
    | "clientContactName" | "clientContactEmail" | "clientContactPhone"
>>;

/** One job read from the email. */
export interface AiJob {
    values: Partial<QuickJobValues>;
    extra: ExtraJobValues;
    found: string[];
}

export interface AiJobEmail {
    jobs: AiJob[];
    clientId: string | null;
    /** The hiring company named in the mail, when it isn't one of the CRM's clients. */
    clientNameMentioned: string | null;
}

const keysOf = <T extends readonly (readonly [string, string])[]>(o: T) => o.map(([k]) => k);
const nullable = (schema: Record<string, unknown>) => ({ ...schema, type: [schema.type as string, "null"] });
const nullableEnum = (values: readonly string[]) => ({ type: ["string", "null"], enum: [...values, null] });
const strList = (description: string) => ({ type: "array", items: { type: "string" }, description });
const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

function schema(clientIds: string[]) {
    const job = object({
        title: nullable({ type: "string", description: "The job title / designation, Title Case, max 80 chars" }),
        clientRequisitionId: nullable({ type: "string", description: "The client's own job ID / reference for this job, e.g. 9193 or '8385 & 8393'" }),
        openings: nullable({ type: "integer", description: "Number of positions for this job, only if stated" }),
        experienceMinYears: nullable({ type: "number" }),
        experienceMaxYears: nullable({ type: "number" }),
        salaryMinLpa: nullable({ type: "number", description: "Minimum annual CTC in lakhs per annum" }),
        salaryMaxLpa: nullable({ type: "number", description: "Maximum annual CTC in lakhs per annum" }),
        locations: {
            type: "array",
            description: "Every place this job is open in, main one first (several areas of one city, or several cities)",
            items: object({
                city: { type: "string", description: "City / town in India (one name)" },
                state: nullable({ type: "string", description: "Indian state of that city" }),
                locality: nullable({ type: "string", description: "ONE area / branch name within the city (no 'and', no lists, no word 'branch'), if given" }),
                pincode: nullable({ type: "string" }),
                openings: nullable({ type: "integer", description: "Positions at this place, only if the mail splits them" }),
            }),
        },
        workMode: nullableEnum(keysOf(WORK_MODES)),
        employmentType: nullableEnum(keysOf(EMPLOYMENT_TYPES)),
        priority: nullableEnum(keysOf(PRIORITIES)),
        department: nullable({ type: "string" }),
        jobCategory: nullableEnum(keysOf(JOB_CATEGORIES)),
        channel: nullableEnum(SALES_CHANNEL_VALUES),
        channelAsWritten: nullable({ type: "string", description: "Channel / team / vertical exactly as the mail writes it, e.g. 'Canara · FLS'" }),
        skills: strList("Must-have skills, short (1-3 words each), max 12"),
        preferredSkills: strList("Good-to-have skills, max 8"),
        minimumQualification: nullableEnum(QUALIFICATIONS),
        preferredQualification: nullable({ type: "string" }),
        certifications: strList("Required certifications or licences"),
        noticePeriodPreference: nullableEnum(NOTICE_PERIODS),
        joiningPreference: nullableEnum(JOINING_TIMELINES),
        description: { type: "string", description: "A clean job description written for this job (see rules)" },
        responsibilities: nullable({ type: "string", description: "Key responsibilities as '- ' bullet lines, only if the mail/JD describes the duties" }),
        additionalRequirements: nullable({ type: "string", description: "Other conditions for candidates of this job" }),
        travelRequired: nullable({ type: "boolean" }),
        relocationRequired: nullable({ type: "boolean" }),
        interviewRounds: strList("Interview rounds in order, if the mail lists them"),
        targetJoiningDate: nullable({ type: "string", description: "YYYY-MM-DD, only if a date is given" }),
        hiringManagerName: nullable({ type: "string" }),
    });
    return object({
        clientId: clientIds.length ? nullableEnum(clientIds) : { type: "null" },
        clientNameMentioned: nullable({ type: "string", description: "Name of the company that is hiring, as written in the mail" }),
        clientContactName: nullable({ type: "string", description: "Contact person at the hiring company (not AbsoJob, not a forwarding agency)" }),
        clientContactEmail: nullable({ type: "string" }),
        clientContactPhone: nullable({ type: "string" }),
        notesForRecruiters: nullable({ type: "string", description: "Instructions in the mail meant for the recruiting agency (see rules)" }),
        jobs: { type: "array", items: job, description: "Every distinct job in the email, in the order they appear" },
    });
}

const INSTRUCTIONS = `You read job requirement emails received by AbsoJob, an Indian recruitment agency, and turn them into job requisitions. Emails come from clients (companies hiring) or are forwarded by staff or partner agencies; they may be informal, in Hinglish, in tables (often flattened so each table cell is on its own line), or have the JD in an attachment.

Jobs:
- One email can list several jobs, e.g. a vacancy table where each row is a designation + location + job ID. Return one entry in "jobs" per row/distinct job, in order. Rows with the same designation but a different job ID or CTC are separate jobs; separate rows that each have their own job ID stay separate even when only the location differs. One job (one ID / one pay) open in several places is ONE job with several locations. A single requirement is one job.
- Work out table columns from the header cells (e.g. Channel | FLS TAG | Designation | Base Location | JOB ID) and read each row's cells in that order.

For each job:
- title: the role being hired for. Mails often don't label it: work it out from the subject, phrases like "we need 5 Java developers", the designation cell, or the duties. Clean title like "Relationship Officer" or "Senior Java Developer": no company, city, count, salary ("CTC Max 4 lac"), "urgent", "requirement for".
- clientRequisitionId: the client's job ID / reference for that row.
- Numbers: "2-4 yrs" → 2 and 4; "min 3 years" → min 3; "fresher" → 0 and 1. Salary in LPA: "3.5 LPA" → 3.5; "CTC Max 4.20 lac" → max 4.2; "₹25,000/month" or "25k pm" → 3 (monthly × 12 ÷ 100000, 2 decimals); "up to 6 LPA" → max 6. Unknown → null; never guess. openings only if a count is given.
- locations: every place this job is open in, main one first. One job can be open in several areas of the same city ("Andheri, Powai and Thane branches" → three entries) or in several cities; give each its own entry ("Pollachi and Ettimadai branches" → two entries, locality "Pollachi" and "Ettimadai"), with openings when the mail splits the count ("2 in Pune, 3 in Mumbai"). city is the town the area really belongs to, not the nearest metro or a village: "Thane West" → city Thane, locality Thane West (not Mumbai); "Vashi" → Navi Mumbai; "Vellakovil (Tiruppur)" → city Tiruppur, locality Vellakovil. Correct obvious misspellings (Dindugul → Dindigul, Thuthukudi → Thoothukudi). No place given → [].
- workMode: ONSITE for office, branch and field jobs unless the mail says WFH, remote or hybrid. priority: URGENT for "urgent", "immediate", "ASAP"; otherwise null.
- employmentType: FULL_TIME for regular jobs ("permanent", "on roll" → PERMANENT), CONTRACT for "contract", "third party", "off roll"; null if unclear.
- channel: insurance / banking sales channel when the mail names one. A bank partner name (Canara, SBI, PNB, HDFC Bank…) or "Banca" means Bancassurance (a public-sector bank → "Bancassurance Channel · Banca PSU Bank Channel"); "Credit Life" → "Credit Life Channel"; "Agency" → "Agency"; unknown abbreviations → null. Always copy the channel/team text as written into channelAsWritten.
- department: prefer the CRM department list.
- minimumQualification / noticePeriodPreference / joiningPreference: closest list value, only if the mail states it.
- description: WRITE a proper job description for this one job in plain text, 50-180 words: one or two lines on the role (company, role, location, channel), then "- " bullets with the facts that matter to a candidate (CTC, experience, eligibility, location/branches, timings). Never copy the email as it is. Leave out: greetings, instructions to the agency (portals, job ID rules, how to share profiles), meeting links / IDs / passcodes, signatures, disclaimers, "Classification", other jobs' rows. Use only facts from the email; don't invent duties or benefits.
- responsibilities: only when the email/JD describes the duties; otherwise null.
- additionalRequirements: conditions for this job's candidates (shift, languages, two-wheeler, age as stated).

Shared:
- clientId: choose from the CRM client list only when the hiring company clearly matches one (by name or email domain; in a forwarded mail the original sender is usually the client). Never pick AbsoJob or a forwarding agency. Otherwise null, with the company's name in clientNameMentioned.
- clientContact*: the person at the hiring company who sent the requirement (from their signature), not the forwarder.
- notesForRecruiters: plain-text "- " bullets with instructions for the agency: how and where to share or upload profiles, job ID rules, interview schedule, meeting link, meeting ID, passcode, deadlines. Null if none.
- Use only what the email says. Unknown → null or [].`;

const num = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);
const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const list = (v: unknown, max: number, len = 60) => (Array.isArray(v) ? [...new Set(v.map((x) => str(x, len)).filter((x): x is string => !!x))].slice(0, max) : []);
const pick = <T extends string>(allowed: readonly T[], v: unknown) => (allowed.includes(v as T) ? (v as T) : null);
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const round2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

/** "- a\n- b" → <ul><li>…; other text → paragraphs. */
function toHtml(text: string): string {
    const out: string[] = [];
    let items: string[] = [];
    const flush = () => { if (items.length) out.push(`<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`); items = []; };
    for (const l of text.split("\n").map((x) => x.trim())) {
        const b = /^[-*•]\s+(.*)$/.exec(l);
        if (b) { items.push(b[1]); continue; }
        flush();
        if (l) out.push(`<p>${escapeHtml(l)}</p>`);
    }
    flush();
    return out.join("");
}

// Same rules as the server's checks
const okEmail = (v: unknown) => (typeof v === "string" && /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v.trim()) && !/absojob/i.test(v) ? v.trim().toLowerCase() : null);
function okPhone(v: unknown): string | null {
    if (typeof v !== "string") return null;
    const d = v.replace(/[\s\-().]/g, "");
    return /^(\+91|91|0)?[6-9]\d{9}$/.test(d) || /^0\d{2,4}\d{6,8}$/.test(d) ? v.trim().slice(0, 20) : null;
}

type Raw = Record<string, unknown>;

function toJob(a: Raw, shared: { clientId: string | null; contact: ExtraJobValues; notes: string | null }, ctx: { findCity: (name: string, state?: string | null) => CityMatch | null }, today: string): AiJob {
    const values: Partial<QuickJobValues> = {};
    const extra: ExtraJobValues = {};
    const found: string[] = [];

    const title = str(a.title, 80);
    if (title) { values.title = title; found.push("Job title"); }
    if (shared.clientId) { values.clientId = shared.clientId; found.push("Client"); }
    const openings = num(a.openings, 1, 500);
    if (openings !== null && Number.isInteger(openings)) { values.openings = String(openings); found.push("Openings"); }

    let minExp = num(a.experienceMinYears, 0, 50), maxExp = num(a.experienceMaxYears, 0, 50);
    if (minExp !== null && maxExp !== null && minExp > maxExp) [minExp, maxExp] = [maxExp, minExp];
    if (minExp !== null || maxExp !== null) {
        values.experienceMinYears = minExp === null ? "" : String(minExp);
        values.experienceMaxYears = maxExp === null ? "" : String(maxExp);
        found.push("Experience");
    }
    let minSal = round2(num(a.salaryMinLpa, 0.1, 500)), maxSal = round2(num(a.salaryMaxLpa, 0.1, 500));
    if (minSal !== null && maxSal !== null && minSal > maxSal) [minSal, maxSal] = [maxSal, minSal];
    if (minSal !== null || maxSal !== null) {
        values.salaryAmountMin = minSal === null ? "" : String(minSal);
        values.salaryAmountMax = maxSal === null ? "" : String(maxSal);
        found.push("Salary");
    }

    // Every place the job is open in; names that aren't known places are kept as text
    const rawPlaces = (Array.isArray(a.locations) ? a.locations : []).slice(0, MAX_JOB_LOCATIONS).filter((x): x is Raw => !!x && typeof x === "object");
    const places: LocationEntry[] = [];
    const unknownPlaces: string[] = [];
    for (const p of rawPlaces) {
        const name = str(p.city, 80);
        if (!name) continue;
        const hit = ctx.findCity(name, str(p.state, 60));
        const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
        // The list may name the town's taluka differently (Kota → Ladpura): keep the name from the mail as the area
        const locality = str(p.locality, 120) ?? (hit && !norm(hit.city.name).includes(norm(name)) && !norm(name).includes(norm(hit.city.name)) ? name : null);
        if (!hit) { unknownPlaces.push([locality, name].filter(Boolean).join(", ")); continue; }
        const pin = typeof p.pincode === "string" && /^[1-9]\d{5}$/.test(p.pincode.trim()) ? p.pincode.trim() : "";
        const n = num(p.openings, 1, 500);
        const entry: LocationEntry = {
            locationStateCode: hit.state.code, locationStateName: hit.state.name,
            locationDistrictId: hit.district.id, locationDistrictName: hit.district.name,
            locationCityId: hit.city.id, locationCityName: hit.city.name,
            locationLocality: locality ?? "", locationPincode: pin, openings: n !== null && Number.isInteger(n) ? String(n) : "",
        };
        if (!places.some((e) => e.locationCityId === entry.locationCityId && e.locationLocality.toLowerCase() === entry.locationLocality.toLowerCase())) places.push(entry);
    }
    if (places.length) {
        // Openings split across places that add up to more than the job's total are dropped
        const split = places.reduce((t, e) => t + (Number(e.openings) || 0), 0);
        if (values.openings && split > Number(values.openings)) for (const e of places) e.openings = "";
        else if (!values.openings && split > 0) values.openings = String(split);
        Object.assign(values, fieldsOf(places));
        found.push(places.length > 1 ? `${places.length} locations` : "Location");
    }

    const workMode = pick(keysOf(WORK_MODES), a.workMode);
    if (workMode) { values.workMode = workMode; found.push("Work mode"); }
    const priority = pick(keysOf(PRIORITIES), a.priority);
    if (priority) { values.priority = priority; found.push("Priority"); }
    const skills = list(a.skills, 12, 40);
    if (skills.length) { values.skills = skills; found.push("Skills"); }
    const description = str(a.description, 6000);
    if (description) { values.description = description; found.push("Job description"); }

    const set = <K extends keyof ExtraJobValues>(k: K, v: ExtraJobValues[K] | null | undefined, label: string) => {
        if (v === null || v === undefined || (Array.isArray(v) && !v.length)) return;
        extra[k] = v;
        found.push(label);
    };
    set("employmentType", pick(keysOf(EMPLOYMENT_TYPES), a.employmentType), "Employment type");
    set("department", str(a.department, 80), "Department");
    set("jobCategory", pick(keysOf(JOB_CATEGORIES), a.jobCategory), "Job category");
    set("channel", pick(SALES_CHANNEL_VALUES, a.channel), "Sales channel");
    set("clientRequisitionId", str(a.clientRequisitionId, 60), "Client job ID");
    set("noticePeriodPreference", pick(NOTICE_PERIODS, a.noticePeriodPreference), "Notice period");
    set("joiningPreference", pick(JOINING_TIMELINES, a.joiningPreference), "Joining timeline");
    const lowerSkills = new Set(skills.map((s) => s.toLowerCase()));
    set("preferredSkills", list(a.preferredSkills, 8, 40).filter((s) => !lowerSkills.has(s.toLowerCase())), "Preferred skills");
    set("minimumQualification", pick(QUALIFICATIONS, a.minimumQualification), "Qualification");
    set("preferredQualification", str(a.preferredQualification, 200), "Preferred qualification");
    set("certifications", list(a.certifications, 10, 80), "Certifications");
    const resp = str(a.responsibilities, 6000);
    set("responsibilitiesHtml", resp ? toHtml(resp) : null, "Responsibilities");

    // Channel as written and the job's other locations are worth keeping with the requirements
    const asWritten = str(a.channelAsWritten, 120);
    const more = [
        asWritten ? `Channel / team: ${asWritten}` : "",
        unknownPlaces.length ? `${places.length ? "Other locations" : "Locations"} (not matched to the India list): ${unknownPlaces.join("; ")}` : "",
        str(a.additionalRequirements, 1500) ?? "",
    ].filter(Boolean).join("\n");
    set("additionalRequirements", more ? more.slice(0, 2000) : null, "Other requirements");
    if (a.travelRequired === true) set("travelRequired", true, "Travel");
    if (a.relocationRequired === true) set("relocationRequired", true, "Relocation");
    set("interviewRounds", list(a.interviewRounds, 8, 60), "Interview rounds");
    const joinDate = typeof a.targetJoiningDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.targetJoiningDate) && a.targetJoiningDate >= today ? a.targetJoiningDate : null;
    set("targetJoiningDate", joinDate, "Joining date");
    set("hiringManagerName", str(a.hiringManagerName, 120), "Hiring manager");
    for (const [k, v] of Object.entries(shared.contact) as [keyof ExtraJobValues, string][]) set(k, v, k === "clientContactName" ? "Client contact" : k === "clientContactEmail" ? "Client email" : "Client phone");
    set("internalNotes", shared.notes, "Notes for recruiters");

    return { values, extra, found };
}

const EMAIL_CHARS = 16_000;
const ATTACHMENT_CHARS = 14_000;
const MAX_JOBS = 25;

export async function extractJobWithAi(
    input: JobEmailInput,
    ctx: { clients: ClientForMatch[]; findCity: (name: string, state?: string | null) => CityMatch | null },
): Promise<AiJobEmail> {
    const clients = ctx.clients.slice(0, 300);
    const clientList = clients.map((c) => `${c.id}: ${c.name}${c.domains.length ? ` (${c.domains.slice(0, 3).join(", ")})` : ""}`).join("\n") || "(none)";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const mail = [
        `Today: ${today}`,
        `From: ${input.fromName ? `${input.fromName} <${input.fromAddress}>` : input.fromAddress}`,
        `Subject: ${input.subject}`,
        "",
        (input.text ?? "").slice(0, EMAIL_CHARS),
        input.attachmentText ? `\n--- JD attachment ---\n${input.attachmentText.slice(0, ATTACHMENT_CHARS)}` : "",
    ].join("\n");

    const res = await openai().chat.completions.create({
        model: AI_MODEL,
        messages: [
            // Fixed text first so OpenAI can reuse its cache of this prefix across emails
            { role: "system", content: INSTRUCTIONS },
            { role: "system", content: `CRM clients (id: name (email domains)):\n${clientList}\n\nDepartments used in the CRM (prefer one of these when it fits): ${DEFAULT_DEPARTMENTS.join(", ")}.\nUsual interview rounds: ${DEFAULT_INTERVIEW_ROUNDS.join(", ")}.` },
            { role: "user", content: mail },
        ],
        response_format: { type: "json_schema", json_schema: { name: "job_requisitions", strict: true, schema: schema(clients.map((c) => c.id)) } },
        prompt_cache_key: "absojob-gmail-job-extract",
        max_completion_tokens: 16_000,
        ...reasoningParams(),
    });
    const choice = res.choices[0];
    if (choice?.finish_reason === "length") throw new Error("The email has too many jobs to read at once");
    const content = choice?.message?.content;
    if (!content) throw new Error("The AI returned nothing");
    const a = JSON.parse(content) as Raw;

    const clientId = clients.some((c) => c.id === a.clientId) ? (a.clientId as string) : null;
    const contact: ExtraJobValues = {};
    const name = str(a.clientContactName, 120), email = okEmail(a.clientContactEmail), phone = okPhone(a.clientContactPhone);
    if (name) contact.clientContactName = name;
    if (email) contact.clientContactEmail = email;
    if (phone) contact.clientContactPhone = phone;
    const shared = { clientId, contact, notes: str(a.notesForRecruiters, 3000) };

    const rawJobs = (Array.isArray(a.jobs) ? a.jobs : []).slice(0, MAX_JOBS) as Raw[];
    const jobs = rawJobs.map((j) => toJob(j, shared, ctx, today)).filter((j) => j.values.title || j.values.description);
    if (!jobs.length) jobs.push(toJob({}, shared, ctx, today));

    return { jobs, clientId, clientNameMentioned: clientId ? null : str(a.clientNameMentioned, 120) };
}
