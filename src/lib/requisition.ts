// ─── Requisition validation (server) ──────────────────────────
// One parser for the requisition wizard, used on create and on edit. Drafts only need
// a title and client (anything else entered must still be well-formed); submitting
// checks every required field, the location hierarchy and the work-mode rules.

import type { JobLocation, JobRequisition, User } from "@/lib/types";
import { clients, users } from "@/lib/mock/data";
import { validRecruiters } from "@/lib/mock/pipeline";
import { validateLocation, type ResolvedLocation, type WorkModeValue } from "@/lib/geo/india";
import { MAX_JOB_LOCATIONS, jobLocations, locationsLabel, placeLabel } from "@/lib/job-locations";
import {
    BILLING_TYPES, CONTRACT_TYPES, EMPLOYMENT_TYPES, HIRING_REASONS, JOB_CATEGORIES, JOINING_TIMELINES, LEGACY_EMPLOYMENT_TYPES, NOTICE_PERIODS,
    PRIORITIES, QUALIFICATIONS, REQUISITION_TYPES, SALARY_TYPES, WORK_MODES, keys, toLpa,
} from "@/lib/requisition-options";

// ── Rich text ──
const ALLOWED = new Set(["p", "br", "strong", "em", "u", "h3", "h4", "ul", "ol", "li"]);
const RENAME: Record<string, string> = { b: "strong", i: "em", div: "p", h1: "h3", h2: "h3", h5: "h4", h6: "h4" };

/** Keeps only basic formatting tags (no attributes, scripts or styles). */
export function sanitizeHtml(input: unknown, max = 20000): string {
    let s = String(input ?? "").slice(0, max * 2);
    s = s.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|iframe|object|embed|svg|math|template)[\s\S]*?<\/\1\s*>/gi, "").replace(/<(script|style|iframe|object|embed)[^>]*>/gi, "");
    s = s.replace(/<\s*(\/?)\s*([a-z0-9]+)[^>]*?(\/?)\s*>/gi, (_m, close: string, tag: string) => {
        const t = RENAME[tag.toLowerCase()] ?? tag.toLowerCase();
        if (!ALLOWED.has(t)) return "";
        if (t === "br") return "<br>";
        return `<${close ? "/" : ""}${t}>`;
    });
    // Any stray "<" left is text, not markup
    s = s.replace(/<(?!\/?(p|br|strong|em|u|h3|h4|ul|ol|li)>)/g, "&lt;");
    s = s.replace(/(<p>\s*(<br>)?\s*<\/p>\s*)+$/g, "").trim();
    return s.slice(0, max);
}

/** Plain-text version for search, emails and older screens. */
export function htmlToText(html: string): string {
    return html
        .replace(/<li>/g, "• ").replace(/<\/(p|h3|h4|li)>|<br>/g, "\n").replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
        .replace(/\n{3,}/g, "\n\n").trim();
}

// ── Field helpers ──
type Errors = Record<string, string>;
const str = (v: unknown, max: number) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : null; };
const longStr = (v: unknown, max: number) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };
const numOrNull = (v: unknown) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : NaN);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);
const tags = (v: unknown, max: number, each = 40) => {
    const raw = Array.isArray(v) ? v : String(v ?? "").split(",");
    const out: string[] = [];
    for (const x of raw) {
        const t = String(x).replace(/\s+/g, " ").trim().slice(0, each);
        if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    }
    return out.slice(0, max);
};
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(s);
/** Indian mobile (+91 optional) or landline with STD code. */
export const isIndianPhone = (s: string) => {
    const d = s.replace(/[\s\-().]/g, "");
    return /^(\+91|91|0)?[6-9]\d{9}$/.test(d) || /^0\d{2,4}\d{6,8}$/.test(d);
};
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type RequisitionValues = Partial<JobRequisition>;

/**
 * Validates the requisition body (full wizard or Quick Create).
 * Always required: title and client. `strict` (submitting / creating) also needs openings,
 * employment type, requisition type, priority and work mode (the forms default these) and,
 * for a replacement, who is being replaced. Everything else is optional and can be added
 * later by editing, but anything given must still be valid. Not strict = a draft.
 */
export function parseRequisition(b: Record<string, unknown>, ctx: { me: User; manager: boolean; strict: boolean; existing?: JobRequisition }) {
    const { me, manager, strict, existing } = ctx;
    const errors: Errors = {};
    const warnings: string[] = [];
    const v: RequisitionValues = {};
    const need = (field: string, ok: boolean, msg: string) => { if (!ok && !errors[field]) errors[field] = msg; };

    // ── Step 1 — basic information ──
    v.title = str(b.title, 120) ?? undefined;
    need("title", !!v.title, "Job title is required");
    const client = clients.find((c) => c.id === b.clientId && c.orgId === me.orgId);
    if (b.clientId && !client) errors.clientId = "Client not found";
    need("clientId", !!client, "Select a client");
    if (client) v.clientId = client.id;
    v.clientRequisitionId = str(b.clientRequisitionId, 60);
    v.department = str(b.department, 80) ?? undefined;
    v.channel = str(b.channel, 120);
    v.jobCategory = oneOf(keys(JOB_CATEGORIES), b.jobCategory) ?? undefined;
    if (b.jobCategory && !v.jobCategory) errors.jobCategory = "Unknown job category";
    const empTypes = [...keys(EMPLOYMENT_TYPES), ...LEGACY_EMPLOYMENT_TYPES];
    v.employmentType = oneOf(empTypes, b.employmentType) ?? undefined;
    if (b.employmentType && !v.employmentType) errors.employmentType = "Unknown employment type";
    if (strict) need("employmentType", !!v.employmentType, "Employment type is required");
    v.requisitionType = oneOf(keys(REQUISITION_TYPES), b.requisitionType) ?? undefined;
    if (strict) need("requisitionType", !!v.requisitionType, "Requisition type is required");
    const replacing = v.requisitionType === "REPLACEMENT" || v.requisitionType === "BACKFILL";
    v.vacancyType = replacing ? "REPLACEMENT" : "NEW_HIRING";
    v.replacementFor = replacing ? str(b.replacementFor, 120) : null;
    if (strict && replacing) need("replacementFor", !!v.replacementFor, "Name the employee being replaced");
    const openings = numOrNull(b.openings);
    if (openings !== null && (!Number.isInteger(openings) || openings < 1 || openings > 500)) errors.openings = "Openings must be a whole number between 1 and 500";
    else if (openings !== null) v.openings = openings;
    if (strict) need("openings", openings !== null, "Number of openings is required");
    if (existing && v.openings !== undefined && v.openings < (existing.filled || 0)) errors.openings = `${existing.filled} position(s) are already filled — openings cannot go below that`;
    v.priority = oneOf(keys(PRIORITIES), b.priority) ?? undefined;
    if (strict) need("priority", !!v.priority, "Priority is required");

    // ── Step 2 — requirements ──
    const minExp = numOrNull(b.experienceMinYears), maxExp = numOrNull(b.experienceMaxYears);
    for (const [k, x] of [["experienceMinYears", minExp], ["experienceMaxYears", maxExp]] as const) {
        if (x !== null && (Number.isNaN(x) || x < 0 || x > 50)) errors[k] = "Experience must be between 0 and 50 years";
    }
    if (minExp !== null && maxExp !== null && !errors.experienceMinYears && minExp > maxExp) errors.experienceMaxYears = "Maximum experience must be at least the minimum";
    if (minExp !== null && !Number.isNaN(minExp)) v.experienceMinYears = minExp;
    if (maxExp !== null && !Number.isNaN(maxExp)) v.experienceMaxYears = maxExp;

    v.salaryType = oneOf(keys(SALARY_TYPES), b.salaryType) ?? undefined;
    if (b.salaryType && !v.salaryType) errors.salaryType = "Unknown salary type";
    const unit = v.salaryType ?? "ANNUAL_CTC";
    const maxFor = unit === "MONTHLY" ? 5_000_000 : unit === "HOURLY" ? 50_000 : 500;
    const minSal = numOrNull(b.salaryAmountMin), maxSal = numOrNull(b.salaryAmountMax);
    for (const [k, x] of [["salaryAmountMin", minSal], ["salaryAmountMax", maxSal]] as const) {
        if (x !== null && (Number.isNaN(x) || x <= 0 || x > maxFor)) errors[k] = unit === "ANNUAL_CTC" ? "Enter the salary in lakhs per annum (e.g. 12.5)" : "Enter a valid amount in rupees";
    }
    if (minSal !== null && maxSal !== null && !errors.salaryAmountMin && !errors.salaryAmountMax && minSal > maxSal) errors.salaryAmountMax = "Maximum salary must be at least the minimum";
    if (minSal !== null && !errors.salaryAmountMin) { v.salaryAmountMin = minSal; v.salaryMinLpa = toLpa(minSal, unit); }
    if (maxSal !== null && !errors.salaryAmountMax) { v.salaryAmountMax = maxSal; v.salaryMaxLpa = toLpa(maxSal, unit); }
    v.salaryCurrency = "INR";
    v.noticePeriodPreference = oneOf(NOTICE_PERIODS, b.noticePeriodPreference) ?? undefined;
    v.joiningPreference = oneOf(JOINING_TIMELINES, b.joiningPreference) ?? undefined;

    v.skills = tags(b.skills, 30);
    const primary = new Set(v.skills.map((s) => s.toLowerCase()));
    v.preferredSkills = tags(b.preferredSkills, 30).filter((s) => !primary.has(s.toLowerCase()));
    v.minimumQualification = oneOf(QUALIFICATIONS, b.minimumQualification);
    if (b.minimumQualification && !v.minimumQualification) errors.minimumQualification = "Pick a qualification from the list";
    v.education = v.minimumQualification ?? undefined;
    v.preferredQualification = str(b.preferredQualification, 200);
    v.certifications = tags(b.certifications, 20, 80);
    v.descriptionHtml = sanitizeHtml(b.descriptionHtml);
    v.description = htmlToText(v.descriptionHtml);
    v.responsibilitiesHtml = sanitizeHtml(b.responsibilitiesHtml) || null;
    v.responsibilities = v.responsibilitiesHtml ? htmlToText(v.responsibilitiesHtml) : undefined;
    v.additionalRequirements = longStr(b.additionalRequirements, 2000);

    // ── Step 3 — location ──
    const workMode = oneOf([...keys(WORK_MODES), "FIELD"] as WorkModeValue[], b.workMode);
    if (strict) need("workMode", !!workMode, "Work mode is required");
    if (workMode) v.workMode = workMode;
    const office = (b.officeAddress && typeof b.officeAddress === "object" ? b.officeAddress : {}) as Record<string, unknown>;
    const officeAddress = { building: str(office.building, 120), floor: str(office.floor, 60), street: str(office.street, 160), landmark: str(office.landmark, 120) };
    // One or more places: `locations` (several, each with optional openings) or the single location* fields
    const many = Array.isArray(b.locations) && b.locations.length > 0;
    const rawLocs = (many ? (b.locations as unknown[]) : [b]).map((x) => (x && typeof x === "object" ? x : {}) as Record<string, unknown>);
    if (rawLocs.length > MAX_JOB_LOCATIONS) errors.locations = `A job can have at most ${MAX_JOB_LOCATIONS} locations`;
    const pick = (r: Record<string, unknown>, a: string, c: string) => r[a] ?? r[c];
    const resolved: { loc: ResolvedLocation; openings: number | null }[] = [];
    const seen = new Set<string>();
    rawLocs.slice(0, MAX_JOB_LOCATIONS).forEach((r, i) => {
        const input = {
            stateCode: str(pick(r, "stateCode", "locationStateCode"), 4), districtId: str(pick(r, "districtId", "locationDistrictId"), 120),
            cityId: str(pick(r, "cityId", "locationCityId"), 180), locality: str(pick(r, "locality", "locationLocality"), 120), pincode: str(pick(r, "pincode", "locationPincode"), 10),
        };
        if (many && !Object.values(input).some(Boolean)) return; // an empty row
        const res = validateLocation(me.orgId, { workMode: workMode ?? "REMOTE", ...input, officeAddress });
        const label = many ? `Location ${i + 1}: ` : "";
        // The location is optional (it can be added later); only format / hierarchy problems block saving
        for (const e of res.errors.filter((e) => !/is required/.test(e))) {
            const field = many ? "locations" : /PIN/.test(e) ? "locationPincode" : /Locality/.test(e) ? "locationLocality" : /address/.test(e) ? "officeAddress" : /city/i.test(e) ? "locationCityId" : /district/i.test(e) ? "locationDistrictId" : "locationStateCode";
            if (!errors[field]) errors[field] = label + e;
        }
        warnings.push(...res.warnings.map((w) => label + w));
        const key = `${res.location.cityId ?? res.location.districtId ?? res.location.stateCode}|${(res.location.locality ?? "").toLowerCase()}`;
        if (seen.has(key)) { if (!errors.locations) errors.locations = `${label}${placeLabel({ locality: res.location.locality, city: res.location.cityName })} is listed twice`; return; }
        seen.add(key);
        const n = many ? numOrNull(r.openings) : null;
        if (n !== null && (!Number.isInteger(n) || n < 1 || n > 500)) { if (!errors.locations) errors.locations = `${label}openings must be a whole number between 1 and 500`; }
        resolved.push({ loc: res.location, openings: n !== null && Number.isInteger(n) && n >= 1 && n <= 500 ? n : null });
    });
    const split = resolved.reduce((t, x) => t + (x.openings ?? 0), 0);
    if (split > 0 && v.openings !== undefined && split > v.openings) errors.locations ??= `Openings by location add up to ${split}, more than the job's ${v.openings} opening(s): raise the total or lower a location`;
    const L: ResolvedLocation = resolved[0]?.loc ?? validateLocation(me.orgId, { workMode: "REMOTE", stateCode: null, districtId: null, cityId: null, locality: null, pincode: null }).location;
    const locations: JobLocation[] = resolved.map(({ loc: x, openings }) => ({
        stateCode: x.stateCode, state: x.stateName, districtId: x.districtId, district: x.districtName,
        cityId: x.cityId, city: x.cityName, locality: x.locality, pincode: x.pincode, openings,
    }));
    Object.assign(v, {
        locationStateCode: L.stateCode, locationState: L.stateName, locationDistrictId: L.districtId, locationDistrict: L.districtName,
        locationCityId: L.cityId, city: L.cityName ?? undefined, locationLocality: L.locality, locationPincode: L.pincode,
        locations: locations.length ? locations : null,
        officeAddress: Object.values(officeAddress).some(Boolean) ? officeAddress : null,
        country: "India",
        // Older screens read `location`; keep a short human version
        location: locationsLabel(locations) || (workMode === "REMOTE" ? "Remote" : ""),
        remoteLocationPreference: workMode === "REMOTE" ? str(b.remoteLocationPreference, 120) : null,
        relocationRequired: b.relocationRequired === true,
        travelRequired: b.travelRequired === true,
    });

    // ── Step 4 — hiring & assignment ──
    const recruiterIds = [b.primaryRecruiterId, ...(Array.isArray(b.assignedTas) ? b.assignedTas : [])].filter((x): x is string => typeof x === "string" && !!x);
    if (recruiterIds.length && !manager && recruiterIds.some((id) => id !== existing?.primaryRecruiterId && !(existing?.assignedTas ?? []).includes(id))) {
        errors.primaryRecruiterId = "Only a team lead can assign recruiters";
    } else if (recruiterIds.length) {
        const bad = validRecruiters(me.orgId, recruiterIds).invalid;
        if (bad.length) errors.primaryRecruiterId = "Pick recruiters from your team";
    }
    v.primaryRecruiterId = typeof b.primaryRecruiterId === "string" && b.primaryRecruiterId ? b.primaryRecruiterId : null;
    v.assignedTas = [...new Set([v.primaryRecruiterId, ...(Array.isArray(b.assignedTas) ? b.assignedTas : [])].filter((x): x is string => typeof x === "string" && !!x))];
    v.hiringManagerName = str(b.hiringManagerName, 120);
    if (b.accountManagerId) {
        const am = users.find((u) => u.id === b.accountManagerId && u.orgId === me.orgId && ["SUPER_ADMIN", "TA_MANAGER"].includes(u.role));
        if (!am) errors.accountManagerId = "Account manager must be a team lead or admin";
        else v.accountManagerId = am.id;
    } else v.accountManagerId = null;
    v.recruiterTeam = str(b.recruiterTeam, 80);
    const today = todayIst();
    const closeDate = str(b.targetCloseDate, 10);
    if (closeDate && !DATE_RE.test(closeDate)) errors.targetCloseDate = "Invalid date";
    else if (closeDate && closeDate < today && closeDate !== existing?.targetCloseDate) errors.targetCloseDate = "Target closure date cannot be in the past";
    v.targetCloseDate = closeDate;
    const joinDate = str(b.targetJoiningDate, 10);
    if (joinDate && !DATE_RE.test(joinDate)) errors.targetJoiningDate = "Invalid date";
    else if (joinDate && joinDate < today && joinDate !== existing?.targetJoiningDate) errors.targetJoiningDate = "Expected joining date cannot be in the past";
    v.targetJoiningDate = joinDate;
    v.interviewRounds = tags(b.interviewRounds, 12, 60);
    v.hiringReason = oneOf(keys(HIRING_REASONS), b.hiringReason) ?? undefined;
    if (manager) v.internalNotes = longStr(b.internalNotes, 3000);

    // ── Step 5 — client & commercials ──
    v.clientContactName = str(b.clientContactName, 120);
    v.clientContactEmail = str(b.clientContactEmail, 160)?.toLowerCase() ?? null;
    if (v.clientContactEmail && !isEmail(v.clientContactEmail)) errors.clientContactEmail = "Enter a valid email address";
    v.clientContactPhone = str(b.clientContactPhone, 20);
    if (v.clientContactPhone && !isIndianPhone(v.clientContactPhone)) errors.clientContactPhone = "Enter a valid Indian phone number (10-digit mobile or landline with STD code)";
    v.billingType = oneOf(keys(BILLING_TYPES), b.billingType);
    const fee = numOrNull(b.placementFeePct);
    if (fee !== null && (Number.isNaN(fee) || fee < 0 || fee > 100)) errors.placementFeePct = "Placement fee must be between 0 and 100%";
    else v.placementFeePct = fee;
    v.contractType = oneOf(keys(CONTRACT_TYPES), b.contractType);
    const guarantee = numOrNull(b.replacementGuaranteeDays);
    if (guarantee !== null && (Number.isNaN(guarantee) || !Number.isInteger(guarantee) || guarantee < 0 || guarantee > 365)) errors.replacementGuaranteeDays = "Guarantee must be 0–365 days";
    else v.replacementGuaranteeDays = guarantee;
    v.commercialNotes = longStr(b.commercialNotes, 2000);

    return { errors, warnings, values: v, location: L, locations: resolved.map((x) => x.loc) };
}

/** Requisitions that look like the same opening: same client and title, still active, open in one of the same cities. */
export function findDuplicate(list: JobRequisition[], v: RequisitionValues, exceptId?: string) {
    const n = (s: string | null | undefined) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const cities = (j: Partial<JobRequisition>) => new Set(jobLocations(j).flatMap((l) => [l.cityId, n(l.city) && `name:${n(l.city)}`]).filter(Boolean) as string[]);
    const mine = cities(v);
    return list.find((j) => j.id !== exceptId && j.clientId === v.clientId && n(j.title) === n(v.title)
        && !["CLOSED", "CANCELLED", "FULFILLED", "DRAFT"].includes(j.status)
        && (mine.size ? [...cities(j)].some((c) => mine.has(c)) : n(j.location) === n(v.location)));
}

export type ApprovalMode = "RECRUITERS_ONLY" | "ALL" | "NONE";
export const approvalModeOf = (settings: Record<string, unknown> | undefined): ApprovalMode =>
    (["RECRUITERS_ONLY", "ALL", "NONE"] as const).includes(settings?.requisitionApprovalMode as ApprovalMode) ? (settings!.requisitionApprovalMode as ApprovalMode) : "RECRUITERS_ONLY";
