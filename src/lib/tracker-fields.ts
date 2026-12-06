// ─── Candidate tracker: the columns a recruiter can tick before sending ──
// Shared by the tracker dialog (checkboxes) and the server (builds the file / message).

export type TrackerFieldKey =
    | "name" | "phone" | "email" | "location" | "company" | "designation" | "totalExp" | "relevantExp"
    | "currentCtc" | "expectedCtc" | "notice" | "skills" | "education"
    | "stage" | "updated" | "interviews" | "nextInterview" | "feedback" | "lastCall" | "remarks" | "reason"
    | "joining" | "recruiter" | "source" | "added";

export interface TrackerField { key: TrackerFieldKey; label: string; group: string; on: boolean }

export const TRACKER_FIELDS: TrackerField[] = [
    { key: "name", label: "Candidate name", group: "Candidate", on: true },
    { key: "phone", label: "Phone", group: "Candidate", on: false },
    { key: "email", label: "Email", group: "Candidate", on: false },
    { key: "location", label: "Current location", group: "Candidate", on: true },
    { key: "company", label: "Current company", group: "Candidate", on: true },
    { key: "designation", label: "Designation", group: "Candidate", on: false },
    { key: "education", label: "Education", group: "Candidate", on: false },
    { key: "skills", label: "Skills", group: "Candidate", on: false },
    { key: "totalExp", label: "Total experience", group: "Experience & salary", on: true },
    { key: "relevantExp", label: "Relevant experience", group: "Experience & salary", on: false },
    { key: "currentCtc", label: "Current CTC", group: "Experience & salary", on: true },
    { key: "expectedCtc", label: "Expected CTC", group: "Experience & salary", on: true },
    { key: "notice", label: "Notice period", group: "Experience & salary", on: true },
    { key: "stage", label: "Current status", group: "What happened", on: true },
    { key: "updated", label: "Status date", group: "What happened", on: false },
    { key: "interviews", label: "Interview rounds & results", group: "What happened", on: true },
    { key: "nextInterview", label: "Next interview", group: "What happened", on: true },
    { key: "feedback", label: "Interview feedback", group: "What happened", on: false },
    { key: "lastCall", label: "Last call result", group: "What happened", on: false },
    { key: "remarks", label: "Recruiter remarks", group: "What happened", on: true },
    { key: "reason", label: "Reject / hold reason", group: "What happened", on: true },
    { key: "joining", label: "Joining date", group: "What happened", on: true },
    { key: "recruiter", label: "Recruiter", group: "Internal", on: false },
    { key: "source", label: "Source", group: "Internal", on: false },
    { key: "added", label: "Date added", group: "Internal", on: false },
];

export const TRACKER_FIELD_KEYS = new Set<string>(TRACKER_FIELDS.map((f) => f.key));
export const TRACKER_DEFAULT_FIELDS = TRACKER_FIELDS.filter((f) => f.on).map((f) => f.key);

/** Stages that mean the candidate is out of the running: not ticked by default. */
export const TRACKER_CLOSED_STAGES = ["REJECTED", "BACKED_OUT", "BLACKLISTED", "NOT_INTERESTED", "WITHDRAWN"];
/** Not shown to a client yet: still being sourced or screened by us. */
export const TRACKER_EARLY_STAGES = ["SOURCED", "CONTACTED", "SCREENING"];

export const TRACKER_MAX_CANDIDATES = 300;

// ─── Message templates for sending a tracker ──
// {{tracker}} marks where the candidate table (email) or the candidate list (WhatsApp) goes;
// without it the tracker comes after the message.

export interface TrackerTemplate { id: string; name: string; channel: "EMAIL" | "WHATSAPP"; subject: string | null; body: string; builtIn?: boolean }

export const TRACKER_PLACEHOLDERS = ["contactPerson", "clientName", "jobTitle", "candidateCount", "cvCount", "date", "recruiterName", "companyName", "tracker"];

export const TRACKER_TEMPLATES: TrackerTemplate[] = [
    {
        id: "bt-cv", name: "Tracker with CVs", channel: "EMAIL", builtIn: true,
        subject: "Candidate tracker: {{jobTitle}} | {{date}}",
        body: "Hi {{contactPerson}},\n\nPFA the tracker for {{jobTitle}} with {{candidateCount}} profiles. Their CVs are attached.\n\n{{tracker}}\n\nPlease review and share your feedback and interview slots for the shortlisted candidates.\n\nRegards,\n{{recruiterName}}\n{{companyName}}",
    },
    {
        id: "bt-status", name: "Daily status update", channel: "EMAIL", builtIn: true,
        subject: "Status update: {{jobTitle}} | {{date}}",
        body: "Hi {{contactPerson}},\n\nPlease find today's status update for {{jobTitle}} below ({{candidateCount}} candidates).\n\n{{tracker}}\n\nKindly confirm the pending interview slots and share feedback on the profiles that are awaiting your review.\n\nRegards,\n{{recruiterName}}\n{{companyName}}",
    },
    {
        id: "bt-feedback", name: "Feedback reminder", channel: "EMAIL", builtIn: true,
        subject: "Gentle reminder: feedback on {{jobTitle}} profiles",
        body: "Hi {{contactPerson}},\n\nThis is a gentle reminder for your feedback on the profiles below for {{jobTitle}}. The candidates are waiting to hear from us and some have other offers in hand.\n\n{{tracker}}\n\nIt would help if you could share feedback by tomorrow.\n\nRegards,\n{{recruiterName}}\n{{companyName}}",
    },
    {
        id: "bt-wa-tracker", name: "Tracker (WhatsApp)", channel: "WHATSAPP", builtIn: true, subject: null,
        body: "Hi {{contactPerson}}, sharing the tracker for *{{jobTitle}}* ({{candidateCount}} profiles).\n\n{{tracker}}\n\nPlease share your feedback and interview slots.\n– {{recruiterName}}, {{companyName}}",
    },
    {
        id: "bt-wa-feedback", name: "Feedback reminder (WhatsApp)", channel: "WHATSAPP", builtIn: true, subject: null,
        body: "Hi {{contactPerson}}, gentle reminder for feedback on these *{{jobTitle}}* profiles:\n\n{{tracker}}\n\n– {{recruiterName}}",
    },
];

/** Fills {{placeholders}}; unknown ones and {{tracker}} are left as they are. */
export function fillTrackerTemplate(text: string, vars: Record<string, string | number | null | undefined>) {
    return text.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k === "tracker" || vars[k] == null || vars[k] === "" ? m : String(vars[k])));
}
