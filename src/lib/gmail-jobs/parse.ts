// ─── Job email → Quick Create fields (rule-based) ─────────────
// Reads what a client's job email states: title, openings, experience, salary,
// location, skills, urgency, work mode, and which client sent it. Nothing is guessed:
// a field the email doesn't state stays empty for the person to fill in.
// The email body (without sign-off, meeting invite and disclaimer) and any JD attachment become the job description.

import type { QuickJobValues } from "@/components/ta/requisition/quick-values";

export interface ClientForMatch { id: string; name: string; domains: string[] }
export interface CityMatch { state: { code: string; name: string }; district: { id: string; name: string }; city: { id: string; name: string } }

export interface JobEmailInput {
    subject: string;
    fromName: string;
    fromAddress: string;
    text: string;
    /** Text of JD attachments (PDF / Word), if any. */
    attachmentText?: string;
}

export interface ParsedJobEmail {
    values: Partial<QuickJobValues>;
    /** Labels of what was read from the email, shown to the person. */
    found: string[];
    /** How the client was recognised, if it was. */
    clientMatchedBy: "sender" | "email address in the mail" | "name in the mail" | null;
}

const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "live.com", "rediffmail.com", "icloud.com", "proton.me", "protonmail.com", "zoho.com", "aol.com"]);

export const domainOf = (email: string | null | undefined) => (email ?? "").toLowerCase().split("@")[1]?.trim() ?? "";
/** Company domains of a client, from its contact emails and website. */
export function clientDomains(emails: (string | null | undefined)[], website?: string | null): string[] {
    const out = new Set<string>();
    for (const e of emails) { const d = domainOf(e); if (d && !FREE_MAIL.has(d)) out.add(d); }
    const w = (website ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
    if (w && w.includes(".")) out.add(w);
    return [...out];
}

/** Email HTML → text, one paragraph / list item / table row per line. */
export function htmlToText(html: string): string {
    return html
        .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
        .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h\d|table)>/gi, "\n").replace(/<li[^>]*>/gi, "• ")
        .replace(/<\/t[dh]>/gi, " ").replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:–\-*•|]+|[\s:–\-*•|.]+$/g, "").trim();
const num = (s: string) => Number(s.replace(/,/g, ""));
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Drops reply / forward markers from a subject. */
export function cleanSubject(subject: string): string {
    let s = subject.trim();
    for (let i = 0; i < 4; i++) s = s.replace(/^\s*(re|fw|fwd|aw|tr)\s*:\s*/i, "");
    return s.trim();
}

/** Removes forwarded-message header lines (From:, Sent:, To:…) so they don't land in the description. */
function stripForwardHeaders(text: string): string {
    return text
        .replace(/-{2,}\s*Forwarded message\s*-{2,}/gi, "")
        .split(/\r?\n/)
        .filter((l) => !/^\s*(from|sent|date|to|cc|subject)\s*:/i.test(l))
        .join("\n");
}

/**
 * The email body without what doesn't belong in a job description: everything from the
 * sign-off ("Regards", "Thanks"), meeting invites, disclaimers and classification lines on.
 */
export function jdText(body: string): string {
    const lines = body.split("\n");
    const stop = lines.findIndex((l) => /^\s*(regards|warm regards|best regards|thanks(?: & regards| and regards)?|thank you|sincerely)\b[,.!]?\s*$/i.test(l)
        || /^\s*(microsoft teams meeting|join (?:zoom|teams|google meet)|disclaimer\s*:|classification\s*-|_{10,}|-{2}\s*$)/i.test(l));
    const kept = (stop > 0 ? lines.slice(0, stop) : lines)
        .filter((l) => !/(teams\.microsoft\.com|zoom\.us\/j|meet\.google\.com|meeting id\s*:|passcode\s*:)/i.test(l));
    return kept.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Value of a "Label: value" line for any of the labels. */
function labelled(text: string, labels: string): string | null {
    const re = new RegExp(`^[\\s*•\\-]*(?:${labels})\\s*(?:[:\\-–=]|is)\\s*(.+)$`, "im");
    const m = text.match(re);
    if (!m) return null;
    // Stop at the next "Label:" when several sit on one line ("Designation: X No. of Openings: 4")
    const value = m[1].split(/\s+(?=(?:[A-Z][A-Za-z.()&/]*\s?){1,4}\s*[:–]\s)/)[0];
    return clean(value) || null;
}

const TITLE_LABELS = "job\\s*title|position(?:\\s*name)?|role|designation|profile|post|job\\s*role|opening\\s*for|requirement\\s*for|hiring\\s*for|vacancy\\s*for";
const KEYWORDS = /\b(urgent(?:ly)?|immediate(?:ly)?|requirement|required|hiring|opening|openings|vacancy|vacancies|job\s*description|jd|position|positions|for|new|job|need|needed)\b/gi;

function titleFrom(subject: string, text: string): string | null {
    const fromBody = labelled(text, TITLE_LABELS);
    if (fromBody && fromBody.length <= 80) return fromBody;
    const s = cleanSubject(subject);
    // "Hiring for Relationship Manager - Mumbai" / "Requirement: Sales Executive | ABC Ltd"
    const m = s.match(/(?:hiring|requirement|opening|vacancy|position|jd|job\s*description)\s*(?:for|of|:|-|–)\s*(.+)/i);
    const core = (m ? m[1] : s).split(/\s+[|–]\s+|\s+-\s+|\s*\|\s*/)[0];
    const t = clean(core.replace(/\b(?:at|in)\s+[A-Z][\w .]+$/, "").replace(KEYWORDS, " ").replace(/\(\s*\)/g, ""));
    return t.length >= 3 && t.length <= 80 ? t : null;
}

function openingsFrom(text: string): string | null {
    const m = text.match(/(?:no\.?\s*of\s*(?:positions?|openings?|vacanc(?:y|ies)|requirements?|candidates?|hc)|positions?|openings?|vacanc(?:y|ies)|head\s*count|hc)\s*[:\-–=]?\s*(\d{1,3})\b/i)
        ?? text.match(/\b(\d{1,3})\s*(?:positions?|openings?|vacanc(?:y|ies)|nos\.?|candidates?\s+required)\b/i);
    const n = m ? Number(m[1]) : NaN;
    return n >= 1 && n <= 500 ? String(n) : null;
}

function experienceFrom(text: string): { min: string; max: string } | null {
    if (/\bfreshers?\b/i.test(text) && !/\d\s*(?:\+|-|–|to)\s*\d*\s*(?:yrs?|years?)/i.test(text)) return { min: "0", max: "1" };
    const range = text.match(/(\d{1,2}(?:\.\d)?)\s*(?:-|–|to)\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:yrs?|years?)/i);
    if (range && Number(range[1]) <= Number(range[2])) return { min: range[1], max: range[2] };
    const plus = text.match(/(?:experience|exp)[^\n\d]{0,20}(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:yrs?|years?)/i) ?? text.match(/(?:minimum|min\.?|atleast|at\s*least)\s*(\d{1,2}(?:\.\d)?)\s*(?:yrs?|years?)/i);
    return plus ? { min: plus[1], max: "" } : null;
}

/** Salary in lakhs per annum (LPA), as written or converted from rupees. */
function salaryFrom(text: string): { min: string; max: string } | null {
    const lpa = text.match(/(\d{1,3}(?:\.\d{1,2})?)\s*(?:lpa|l\.p\.a|lakhs?|lacs?)?\s*(?:-|–|to)\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:lpa|l\.p\.a|lakhs?|lacs?)/i);
    if (lpa && Number(lpa[1]) <= Number(lpa[2])) return { min: lpa[1], max: lpa[2] };
    const upto = text.match(/(?:up\s*to|upto|max(?:imum)?)\s*(?:rs\.?|inr|₹)?\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:lpa|l\.p\.a|lakhs?|lacs?)/i);
    if (upto) return { min: "", max: upto[1] };
    // Rupees: "CTC: 25,000 - 35,000 per month" or "Salary 3,00,000 to 4,50,000 p.a."
    const rs = text.match(/(?:ctc|salary|package|stipend|pay)[^\n\d]{0,25}(?:rs\.?|inr|₹)?\s*([\d,]{4,})\s*(?:\/-)?\s*(?:-|–|to)\s*(?:rs\.?|inr|₹)?\s*([\d,]{4,})\s*(?:\/-)?\s*(per\s*month|p\.?\s*m\.?|pm|monthly|\/\s*month|per\s*annum|p\.?\s*a\.?|annually|yearly)?/i);
    if (rs) {
        const a = num(rs[1]), b = num(rs[2]);
        if (a > 0 && b >= a) {
            const monthly = rs[3] ? /m/i.test(rs[3]) && !/annum/i.test(rs[3]) : b < 200000;
            const toLpa = (x: number) => String(round1(monthly ? (x * 12) / 100000 : x / 100000));
            return { min: toLpa(a), max: toLpa(b) };
        }
    }
    return null;
}

function locationFrom(text: string): string | null {
    const v = labelled(text, "(?:job\\s*|work\\s*|work\\s*place\\s*|posting\\s*)?locations?|place\\s*of\\s*posting|city|base\\s*location");
    return v ? v.split(/[\/;|]|\s+or\s+/i)[0].replace(/\(.*?\)/g, "").trim() || null : null;
}

function skillsFrom(text: string): string[] {
    const v = labelled(text, "(?:key\\s*|primary\\s*|technical\\s*|required\\s*|mandatory\\s*)?skills?(?:\\s*(?:set|required))?|must\\s*have|key\\s*requirements");
    if (!v) return [];
    return [...new Set(v.split(/[,;|/•]|\s+and\s+/i).map((x) => clean(x)).filter((x) => x.length >= 2 && x.length <= 40))].slice(0, 15);
}

function workModeFrom(text: string): string | null {
    if (/\b(work\s*from\s*home|wfh)\b/i.test(text)) return "WFH";
    if (/\bhybrid\b/i.test(text)) return "HYBRID";
    if (/\b(fully\s*)?remote\b/i.test(text)) return "REMOTE";
    if (/\b(work\s*from\s*office|wfo|on[\s-]?site)\b/i.test(text)) return "ONSITE";
    return null;
}

function matchClient(input: JobEmailInput, body: string, clients: ClientForMatch[]): { id: string; by: ParsedJobEmail["clientMatchedBy"] } | null {
    const byDomain = (d: string) => clients.find((c) => c.domains.some((x) => d === x || d.endsWith(`.${x}`)));
    const sender = domainOf(input.fromAddress);
    if (sender && !FREE_MAIL.has(sender)) { const c = byDomain(sender); if (c) return { id: c.id, by: "sender" }; }
    // Forwarded mails: the client's address is usually in the body
    for (const m of body.matchAll(/[\w.+-]+@([\w-]+\.[\w.-]+)/g)) {
        const d = m[1].toLowerCase();
        if (FREE_MAIL.has(d)) continue;
        const c = byDomain(d);
        if (c) return { id: c.id, by: "email address in the mail" };
    }
    const hay = `${input.subject}\n${body}`.toLowerCase();
    const named = clients
        .filter((c) => c.name.trim().length >= 3)
        .map((c) => ({ c, key: c.name.toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|inc|co)\b\.?/g, "").replace(/\s+/g, " ").trim() }))
        .filter(({ key }) => key.length >= 3 && new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay))
        .sort((a, b) => b.key.length - a.key.length)[0];
    return named ? { id: named.c.id, by: "name in the mail" } : null;
}

export function parseJobEmail(input: JobEmailInput, ctx: { clients: ClientForMatch[]; findCity: (name: string) => CityMatch | null }): ParsedJobEmail {
    const body = stripForwardHeaders(input.text ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
    const all = [body, input.attachmentText ?? ""].filter(Boolean).join("\n\n");
    const values: Partial<QuickJobValues> = {};
    const found: string[] = [];

    const title = titleFrom(input.subject, all);
    if (title) { values.title = title; found.push("Job title"); }

    // The raw text still has forwarded "From: … <hr@client.com>" lines, which name the client
    const client = matchClient(input, [input.text ?? "", input.attachmentText ?? ""].join("\n"), ctx.clients);
    if (client) { values.clientId = client.id; found.push("Client"); }

    const openings = openingsFrom(all);
    if (openings) { values.openings = openings; found.push("Openings"); }

    const exp = experienceFrom(all);
    if (exp) { values.experienceMinYears = exp.min; values.experienceMaxYears = exp.max; found.push("Experience"); }

    const sal = salaryFrom(all);
    if (sal && Number(sal.max || sal.min) <= 500) { values.salaryAmountMin = sal.min; values.salaryAmountMax = sal.max; found.push("Salary"); }

    const skills = skillsFrom(all);
    if (skills.length) { values.skills = skills; found.push("Skills"); }

    const mode = workModeFrom(all);
    if (mode) { values.workMode = mode; found.push("Work mode"); }

    const loc = locationFrom(all);
    const city = loc ? ctx.findCity(loc.split(",").pop()!.trim()) ?? ctx.findCity(loc.split(",")[0].trim()) : null;
    if (city) {
        Object.assign(values, {
            locationStateCode: city.state.code, locationStateName: city.state.name,
            locationDistrictId: city.district.id, locationDistrictName: city.district.name,
            locationCityId: city.city.id, locationCityName: city.city.name,
        });
        found.push("Location");
    }

    if (/\b(urgent|immediate(?:ly)?|asap|priority)\b/i.test(`${input.subject}\n${all.slice(0, 600)}`)) { values.priority = "HIGH"; found.push("Urgent"); }

    const description = [jdText(body), input.attachmentText ? `--- From the attached JD ---\n${input.attachmentText.trim()}` : ""].filter(Boolean).join("\n\n").slice(0, 20000);
    if (description) { values.description = description; found.push("Job description"); }

    return { values, found, clientMatchedBy: client?.by ?? null };
}
