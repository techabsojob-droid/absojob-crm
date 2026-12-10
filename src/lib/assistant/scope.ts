// ─── What the assistant may do for one person (server only) ──
// The assistant only helps with the work of the person's role. Each capability below names
// the section it belongs to, the roles that do that work there, the page it lives on and the
// API calls it needs. For a person the assistant is shown only their capabilities (so it
// doesn't know about the rest), and every call outside them is refused before it reaches the
// CRM. The Super Admin's per-person section and page limits apply too.
// The API routes still check permissions themselves: this is a narrower layer on top.

import type { User, UserRole, Workspace } from "@/lib/types";
import { canAccessWorkspace, canOpenPath, sectionRole } from "@/lib/access";

interface Capability {
    /** Section the work belongs to; the person's role inside it is what counts. */
    ws: Workspace;
    roles: UserRole[];
    /** The page this work is done on: closed to the person → no capability. */
    page?: string;
    /** GET paths ("admin/jobs/*": one segment, "hr/**": anything below). */
    read?: string[];
    /** "METHOD path" calls that change data. */
    write?: string[];
    /** Pages the assistant may open for this work. */
    pages?: string[];
    /** How the assistant is told about it. */
    doc: string;
}

const SA: UserRole = "SUPER_ADMIN";
const TA_ALL: UserRole[] = [SA, "TA_MANAGER", "TA_RECRUITER"];
const TA_LEADS: UserRole[] = [SA, "TA_MANAGER"];
const STAFF: UserRole[] = [SA, "TA_MANAGER", "TA_RECRUITER", "HR_ADMIN", "FINANCE_ADMIN", "EMPLOYEE"];
const EVERYONE: UserRole[] = [...STAFF, "AGENT"];

const CAPABILITIES: Capability[] = [
    // ── Everyone: own work ──
    {
        ws: "PORTAL", roles: STAFF,
        read: ["tasks", "tasks/*", "tasks/meta"], write: ["POST tasks", "PATCH tasks/*", "POST tasks/*/comments"],
        doc: `- tasks — the person's tasks (and their team's for managers). tasks/{id} — one task with comments. tasks/meta — people they can assign tasks to (ids, names), labels, linkable jobs/clients.
  Create: POST tasks {title, description?, assignedToId? (default: themselves; ids from tasks/meta), dueDate?, startDate?, priority: LOW|MEDIUM|HIGH|URGENT, type: TASK|FOLLOW_UP|CALL|MEETING|DOCUMENTS|INTERVIEW, labels?: string[], relatedType?: CANDIDATE|JOB|CLIENT|EMPLOYEE, relatedId?}.
  Update: PATCH tasks/{id} {status: TODO|IN_PROGRESS|IN_REVIEW|BLOCKED|DONE, or any field above}. Comment: POST tasks/{id}/comments {body}.`,
    },
    { ws: "PORTAL", roles: STAFF, read: ["daily-report"], doc: "- daily-report — the person's own daily work report." },
    { ws: "PORTAL", roles: [SA, "TA_MANAGER", "HR_ADMIN"], read: ["daily-report/team"], doc: "- daily-report/team [day: YYYY-MM-DD] — their team's daily reports." },
    { ws: "PORTAL", roles: EVERYONE, read: ["notifications"], write: ["PATCH notifications"], doc: "- notifications — the person's notifications. Mark read: PATCH notifications {id} or {all: true}." },
    {
        ws: "PORTAL", roles: STAFF, page: "/portal/dashboard",
        read: ["portal/**"], write: ["POST portal/attendance", "POST portal/leave"],
        pages: ["/portal/dashboard", "/portal/leave", "/portal/attendance", "/portal/payslips", "/portal/tasks"],
        doc: `- portal/me — own profile. portal/dashboard — own summary. portal/directory — employee directory.
- portal/attendance [month: YYYY-MM] — own attendance. Punch: POST portal/attendance {action: check_in|check_out|lunch_start|pause_start|resume, mode?: OFFICE|WFH}.
- portal/leave — own leave balance and requests. Apply: POST portal/leave {leaveType: CASUAL|SICK|EARNED|UNPAID|COMP_OFF|MATERNITY|PATERNITY, fromDate, toDate, halfDay?: boolean, reason}. Cancel: POST portal/leave {action: "cancel", id}.
- portal/holidays [year], portal/payslips, portal/salary, portal/tasks, portal/goals, portal/announcements, portal/policies, portal/training, portal/jobs (open jobs for referral), portal/referrals.`,
    },

    // ── Recruitment ──
    { ws: "TA", roles: TA_ALL, read: ["admin/search"], doc: "- admin/search [q] — search candidates and jobs the person can see." },
    {
        ws: "TA", roles: TA_ALL, page: "/ta/requisitions", read: ["admin/jobs", "admin/jobs/*"], pages: ["/ta/requisitions", "/ta/requisitions/*"],
        doc: `- admin/jobs [q, status, priority, clientId, recruiterId, slaRisk] — job requisitions. admin/jobs/{id} — one job with pipeline.
  status takes one exact value: DRAFT, PENDING_APPROVAL, APPROVED, SOURCING, SCREENING, CLIENT_REVIEW, INTERVIEWING, OFFER_STAGE, JOINING, FULFILLED, ON_HOLD, CLOSED, CANCELLED. There is no "OPEN" status: for open/active jobs read without status and count those not FULFILLED, CLOSED, CANCELLED or DRAFT.`,
    },
    {
        ws: "TA", roles: TA_LEADS, page: "/ta/requisitions/new",
        read: ["ta/requisition-options", "geo"], write: ["POST admin/jobs", "PUT admin/jobs/*", "PATCH admin/jobs/*"], pages: ["/ta/requisitions/new"],
        doc: `- ta/requisition-options — clients the person can create jobs for, recruiters, dropdown values.
  Create a job: POST admin/jobs {intent: "submit" (send for approval) or "draft", title, clientId, openings, workMode: ONSITE|HYBRID|REMOTE|WFH|FIELD, employmentType: FULL_TIME|CONTRACT|PART_TIME|INTERNSHIP|..., requisitionType: NEW_POSITION|REPLACEMENT|BACKFILL|PROJECT_BASED, replacementFor (if REPLACEMENT), priority: LOW|MEDIUM|HIGH|URGENT, experienceMinYears, experienceMaxYears, salaryMinLpa, salaryMaxLpa, skills: string[], description, department?, locationStateCode?, locationDistrictId?, locationCityId?, locationLocality?, locations?: [{stateCode, districtId, cityId, locality?, pincode?, openings?}]}. "draft" needs only title and clientId; "submit" also needs openings, workMode, employmentType, requisitionType and priority. The client must be one from ta/requisition-options. For a location, look the city up with geo [level=search, q=<city>] and copy its state code, district id and city id; leave location out if not given. A job open in several places goes in "locations" (main one first, up to 25, openings per place optional and adding up to no more than the job's openings). The same "locations" list works on PUT admin/jobs/{id}.
  Job status actions: PATCH admin/jobs/{id} {action: approve|hold|resume|close|cancel|publish|unpublish, reason?, resumeDate?, closureReason?, cancelReason?}.`,
    },
    {
        ws: "TA", roles: TA_LEADS, page: "/ta/requisitions/new",
        read: ["ta/gmail-jobs", "ta/gmail-jobs/*"], write: ["POST ta/gmail-jobs/*/create"],
        doc: `- Job emails in the person's own Gmail (if Gmail isn't connected these return code GMAIL_NOT_CONNECTED: tell them to connect it on Create Job › Import from Gmail):
  ta/gmail-jobs/watch — NEW job emails not yet turned into jobs: {count, pending: [{uid, subject, fromName, date}]}. Cheap, no AI. Use it for "any new job mails?".
  ta/gmail-jobs [q: Gmail search, e.g. from:hr@client.com] — recent job-like emails (uid, subject, from, date, importedJob = job already made from it).
  ta/gmail-jobs/{uid} — reads one email into its job(s) with every detail (a vacancy table gives several jobs). Use it to show what an email contains before creating.
  Create jobs from an email: POST ta/gmail-jobs/{uid}/create {intent: "submit" or "draft" (default submit), jobs?: [1,3] (which jobs, 1-based; default all), clientId? (only when the client wasn't recognised; from ta/requisition-options), allowDuplicate?}. Returns per job: created (requisitionCode), already_imported, possible_duplicate, needs_fixing (fieldErrors), failed. Report each; for possible_duplicate ask before retrying with allowDuplicate: true. Never invent job details yourself: the create call reads the email.`,
    },
    {
        ws: "TA", roles: TA_ALL, page: "/ta/candidates", read: ["admin/candidates", "admin/candidates/*"], write: ["POST admin/candidates", "PATCH admin/candidates/*"], pages: ["/ta/candidates"],
        doc: `- admin/candidates [q, stage, source, status, location, skill, minExp, maxExp, maxCtc, maxNotice, recruiterId, preset] — candidate database. admin/candidates/{id} — one profile.
  Create: POST admin/candidates {name, email, phone, location, currentCompany, currentDesignation, totalExperienceYears, relevantExperienceYears, currentCtcLpa, expectedCtcLpa, noticePeriodDays, skills: string[], source}. Check duplicates first with {checkDuplicate: true, email, phone}.
  Update: PATCH admin/candidates/{id} with the fields to change.`,
    },
    {
        ws: "TA", roles: TA_ALL, page: "/ta/pipeline", read: ["ta/applications", "ta/submissions"], write: ["POST ta/applications", "PATCH ta/applications", "POST ta/submissions"], pages: ["/ta/pipeline"],
        doc: `- ta/applications [jobId, mine] — candidates in job pipelines.
  Add a candidate to a job: POST ta/applications {candidateId, jobId, screeningNotes?}.
  Move stage: PATCH ta/applications {id, stage, rejectionReason? (for REJECTED), holdReason? (for ON_HOLD), joinDate? (for JOINED)}. Stages: SOURCED (New Lead), CONTACTED, SCREENING, SHORTLISTED, INTERVIEW_SCHEDULED, TECH_ROUND, CLIENT_ROUND, HR_ROUND, INTERVIEW_COMPLETED, SELECTED, OFFER_SENT, OFFER_ACCEPTED, ONBOARDING, JOINED, ON_HOLD, REJECTED, BACKED_OUT, NOT_INTERESTED, WITHDRAWN.
- ta/submissions [status] — profiles shared with clients. Share a profile with the client by email: POST ta/submissions {applicationId, note?, cc?: string[]}.`,
    },
    {
        ws: "TA", roles: TA_ALL, page: "/ta/interviews", read: ["ta/interviews"], write: ["POST ta/interviews", "PATCH ta/interviews"], pages: ["/ta/interviews"],
        doc: "- ta/interviews [filter: upcoming|completed, assigned: me]. Schedule: POST ta/interviews {applicationId, round, scheduledAt, mode: VIDEO|PHONE|IN_PERSON, durationMins, interviewerUserId? or interviewerName?, meetingLink?}. Update: PATCH ta/interviews {id, status, outcome?, score? (0-10), feedback?, scheduledAt? (for RESCHEDULED)}. If a round value is rejected, the error lists valid rounds.",
    },
    {
        ws: "TA", roles: TA_ALL, read: ["ta/follow-ups", "ta/joinings", "ta/communications", "ta/dashboard", "ta/kpis", "ta/my-performance", "ta/targets", "ta/target-tracking", "admin/placements", "ta/referrals"],
        pages: ["/ta/dashboard", "/ta/tasks", "/ta/daily-report"],
        doc: `- ta/follow-ups — candidates due for follow-up. ta/joinings — upcoming joinings. ta/communications [candidateId] — call/message log.
- ta/dashboard [period: TODAY|THIS_WEEK|THIS_MONTH|LAST_30_DAYS|ALL, clientId, recruiterId, priority, department] — recruitment numbers.
- ta/kpis, ta/my-performance, ta/targets [month: YYYY-MM], ta/target-tracking — targets and performance.
- admin/placements [q, status] — placements. ta/referrals [status] — employee referrals.`,
    },
    {
        ws: "TA", roles: TA_LEADS, page: "/ta/clients", read: ["ta/clients", "admin/clients", "admin/clients/*"], pages: ["/ta/clients"],
        doc: "- ta/clients, admin/clients [q, status, industry] — the clients this person manages. admin/clients/{id} — one client. (Reading only: clients are created and changed by the admin, not here.)",
    },
    { ws: "TA", roles: TA_LEADS, read: ["admin/team-members"], doc: "- admin/team-members [scope] — their recruitment team with roles." },
    {
        ws: "TA", roles: TA_LEADS, page: "/ta/approvals", read: ["admin/approvals"], write: ["PATCH admin/approvals"],
        doc: "- admin/approvals [status, type, q] — job requests waiting for their decision. Decide: PATCH admin/approvals {id, decision or status as the error describes}.",
    },

    // ── HR ──
    {
        ws: "HR", roles: [SA, "HR_ADMIN"], page: "/hr/dashboard", read: ["hr/**"], write: ["PATCH hr/leave"],
        pages: ["/hr/dashboard", "/hr/employees", "/hr/leave", "/hr/attendance"],
        doc: `- hr/employees [q, department, status, id] — employee records. hr/dashboard, hr/analytics — HR numbers.
- hr/attendance [date, department, status, q] — attendance. hr/leave [q, status] — leave requests to review; decide with PATCH hr/leave as the error describes.
- hr/approvals [status], hr/employee-requests [status, type, mine], hr/onboarding [status], hr/exit [status], hr/documents, hr/assets, hr/training, hr/performance [cycle], hr/payroll [month: YYYY-MM], hr/holidays [year], hr/policies, hr/tasks, hr/shifts.`,
    },

    // ── Finance ──
    {
        ws: "FINANCE", roles: [SA, "FINANCE_ADMIN"], page: "/finance/dashboard", read: ["finance/**"], pages: ["/finance/dashboard", "/finance/invoices"],
        doc: "- finance/dashboard, finance/invoices [q, status, clientId, kind], finance/invoices/{id}, finance/receipts [clientId], finance/expenses [status, mine, team], finance/payables, finance/vendors, finance/billing-queue, finance/clients, finance/contracts, finance/budgets [month], finance/reports [type, month, from, to].",
    },

    // ── Admin console (Super Admin only) ──
    {
        ws: "ADMIN", roles: [SA], read: ["admin/clients", "admin/clients/*", "admin/client-leads"], write: ["POST admin/clients"],
        doc: "- Create client: POST admin/clients {companyName, industry, contactPerson, contactEmail, contactPhone, website?, address?}; companyName, contactPerson and contactEmail are required. When only the name is known, POST admin/clients {names: [\"Orbit Fintech\"], industry?} (contact details are added later). admin/client-leads [q, stage] — sales leads.",
    },
    {
        ws: "ADMIN", roles: [SA], read: ["admin/users", "admin/dashboard", "admin/reports", "admin/audit", "admin/settings", "admin/announcements"], write: ["POST admin/announcements"],
        pages: ["/admin/dashboard", "/admin/team"],
        doc: "- admin/users [q, role, status, department] — staff logins. admin/dashboard [period] — company overview. admin/reports, admin/audit — reports and audit log. admin/settings — company settings. admin/announcements — announcements (POST {title, message} to publish).",
    },
];

type Person = Pick<User, "role" | "workspaceAccess" | "pageAccess">;

function capabilitiesOf(u: Person): Capability[] {
    return CAPABILITIES.filter((c) =>
        canAccessWorkspace(u, c.ws)
        && c.roles.includes(sectionRole(u, c.ws))
        && (!c.page || canOpenPath(u, c.page)));
}

/** "admin/jobs/*" against "admin/jobs/job-12"; "hr/**" against anything under hr/. */
function matches(pattern: string, path: string): boolean {
    const p = pattern.split("/"), s = path.split("/");
    for (let i = 0; i < p.length; i++) {
        if (p[i] === "**") return s.length > i - 1;
        if (i >= s.length || (p[i] !== "*" && p[i] !== s[i])) return false;
    }
    return p.length === s.length;
}

/** Whether the assistant may make this call for this person. `apiPath` is "/api/…". */
export function assistantMayCall(u: Person, method: string, apiPath: string): boolean {
    const path = apiPath.replace(/^\/api\//, "");
    const m = method.toUpperCase();
    return capabilitiesOf(u).some((c) => m === "GET"
        ? (c.read ?? []).some((r) => matches(r, path))
        : (c.write ?? []).some((w) => { const [wm, wp] = w.split(" "); return wm === m && matches(wp, path); }));
}

/** Whether the assistant may open this app page for the person. */
export function assistantMayOpen(u: Person, page: string): boolean {
    const path = page.split("?")[0];
    return canOpenPath(u, path) && capabilitiesOf(u).some((c) => (c.pages ?? []).some((p) => matches(p.replace(/^\//, ""), path.replace(/^\//, ""))));
}

/** The part of the system prompt that tells the assistant what it can do for this person. Stable per person. */
export function catalogFor(u: Person): string {
    const caps = capabilitiesOf(u);
    const pages = [...new Set(caps.flatMap((c) => c.pages ?? []).filter((p) => !p.includes("*") && canOpenPath(u, p)))];
    return `WHAT YOU CAN DO FOR THIS PERSON (their role's work only). CRM API paths are relative to /api; GET query params in brackets; lists are already limited to what they may see.
${caps.map((c) => c.doc).join("\n")}

Pages for open_page: ${pages.join(", ") || "none"}.`;
}
