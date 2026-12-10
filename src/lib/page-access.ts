// ─── Page-level access inside a section ───────────────────────
// The Super Admin can limit a person to some pages of a section (e.g. only Invoices
// in Finance). Each page lists the section APIs it needs (found by scanning what the
// page and its components call); a limited person can open only those pages and
// call only those APIs. Pages and APIs not listed here are personal (own daily
// report, own tasks) and stay open.
//
// When a page starts calling a new /api/<section>/… route, add it to that page's `apis`,
// otherwise people limited to that page get a 403 from it.

import type { Workspace } from "@/lib/types";

export type PageSection = "TA" | "HR" | "FINANCE";

export interface SectionPage {
    /** Page path; also the value saved on the person. Sub-pages (…/[id]) are included. */
    path: string;
    label: string;
    /** Other page paths that come with this one (e.g. the client statement with Client Billing). */
    also?: string[];
    /** Section API resources this page uses: "invoices" = /api/finance/invoices/… */
    apis: string[];
}

export const SECTION_PAGES: Record<PageSection, SectionPage[]> = {
    TA: [
        { path: "/ta/dashboard", label: "Overview", apis: ["dashboard", "applications", "candidates", "follow-ups", "interviews"] },
        { path: "/ta/requisitions", label: "Job Openings", also: ["/ta/openings"], apis: ["applications", "calls", "candidates", "communications", "requisition-options", "share", "templates", "tracker", "gmail-jobs"] },
        { path: "/ta/pipeline", label: "Pipeline", apis: ["applications", "candidates", "communications", "share"] },
        { path: "/ta/candidates", label: "Candidates", apis: ["applications", "calls", "candidates", "communications", "share", "submissions", "templates"] },
        { path: "/ta/calls", label: "Calls", apis: ["applications", "calls", "external-calls", "follow-ups", "phone"] },
        { path: "/ta/interviews", label: "Interviews", apis: ["applications", "communications", "interviews", "share"] },
        { path: "/ta/joinings", label: "Offers & Joinings", apis: ["joinings"] },
        { path: "/ta/referrals", label: "Referrals", apis: ["referrals"] },
        { path: "/ta/clients", label: "My Clients", apis: ["clients", "submissions", "templates"] },
        { path: "/ta/templates", label: "Templates", apis: ["templates"] },
        { path: "/ta/partners", label: "Partners", apis: ["partners"] },
        { path: "/ta/attendance", label: "Attendance & Leave", apis: ["team-attendance"] },
        { path: "/ta/kpis", label: "KPIs", apis: ["kpis"] },
        { path: "/ta/targets", label: "Targets", apis: ["target-tracking", "targets"] },
        { path: "/ta/performance", label: "My Performance", apis: ["my-performance", "targets"] },
        { path: "/ta/approvals", label: "Approvals", apis: [] },
        { path: "/ta/reports", label: "Reports", apis: ["applications"] },
    ],
    HR: [
        { path: "/hr/dashboard", label: "Dashboard", apis: ["dashboard"] },
        { path: "/hr/employees", label: "Employees", apis: ["employees"] },
        { path: "/hr/organization", label: "Organization & Departments", apis: ["employees"] },
        { path: "/hr/requests", label: "Employee Requests", apis: ["employee-requests"] },
        { path: "/hr/onboarding", label: "Onboarding", apis: ["onboarding"] },
        { path: "/hr/lifecycle", label: "Lifecycle (confirmations, promotions)", apis: ["lifecycle", "employees"] },
        { path: "/hr/exit", label: "Exit & F&F", apis: ["exit"] },
        { path: "/hr/attendance", label: "Attendance & Shifts", apis: ["attendance", "shifts"] },
        { path: "/hr/leave", label: "Leave", apis: ["leave", "reference"] },
        { path: "/hr/holidays", label: "Holidays", apis: ["holidays"] },
        { path: "/hr/payroll", label: "Payroll", apis: ["payroll"] },
        { path: "/hr/tax-declarations", label: "Tax Declarations", apis: ["tax-declarations"] },
        { path: "/hr/performance", label: "Performance", apis: ["performance", "reference"] },
        { path: "/hr/documents", label: "Documents", apis: ["documents"] },
        { path: "/hr/assets", label: "Assets", apis: ["assets"] },
        { path: "/hr/training", label: "Training", apis: ["training"] },
        { path: "/hr/benefits", label: "Benefits", apis: ["benefits"] },
        { path: "/hr/approvals", label: "Approvals", apis: ["approvals"] },
        { path: "/hr/reports", label: "Reports & Analytics", apis: ["reports", "analytics"] },
        { path: "/hr/audit-logs", label: "Audit Logs", apis: ["audit"] },
        { path: "/hr/settings", label: "HR Settings", apis: ["reference"] },
    ],
    FINANCE: [
        { path: "/finance/dashboard", label: "Dashboard", apis: ["dashboard"] },
        { path: "/finance/billing", label: "Billing Queue", apis: ["billing-queue", "invoices"] },
        { path: "/finance/invoices", label: "Invoices", apis: ["invoices", "receipts", "clients"] },
        { path: "/finance/receipts", label: "Receipts", apis: ["receipts", "invoices", "clients", "settings"] },
        { path: "/finance/recurring", label: "Recurring", apis: ["recurring", "clients"] },
        { path: "/finance/clients", label: "Client Billing", also: ["/finance/statement"], apis: ["clients", "statement"] },
        { path: "/finance/contracts", label: "Contracts & Timesheets", apis: ["contracts", "clients"] },
        { path: "/finance/payroll", label: "Payroll", apis: ["payroll"] },
        { path: "/finance/vendors", label: "Vendors & Bills", apis: ["vendors"] },
        { path: "/finance/payables", label: "Incentives & Payouts", apis: ["payables"] },
        { path: "/finance/expenses", label: "Expenses", apis: ["expenses", "clients"] },
        { path: "/finance/accounting", label: "Books & Ledger", apis: ["accounting"] },
        { path: "/finance/bank", label: "Bank Reconciliation", apis: ["bank"] },
        { path: "/finance/tax", label: "GST & TDS", apis: ["reports"] },
        { path: "/finance/reports", label: "Reports & Budget", apis: ["reports", "budgets"] },
        { path: "/finance/outbox", label: "Email Outbox", apis: ["outbox"] },
        { path: "/finance/settings", label: "Finance Settings", apis: ["settings"] },
    ],
};

/** Personal pages and APIs that stay open in a section whatever pages are picked. */
const ALWAYS_OPEN: Record<PageSection, { pages: string[]; apis: string[] }> = {
    TA: { pages: ["/ta/daily-report", "/ta/tasks"], apis: ["sidebar-badges"] },
    HR: { pages: ["/hr/daily-report", "/hr/tasks", "/hr/notifications"], apis: ["tasks"] },
    FINANCE: { pages: ["/finance/daily-report"], apis: [] },
};

export const PAGE_SECTIONS: PageSection[] = ["TA", "HR", "FINANCE"];
const SECTION_PREFIX: Record<PageSection, string> = { TA: "/ta", HR: "/hr", FINANCE: "/finance" };

const under = (path: string, base: string) => path === base || path.startsWith(base + "/");

export function sectionOfPage(path: string): PageSection | null {
    return PAGE_SECTIONS.find((s) => under(path, SECTION_PREFIX[s])) ?? null;
}

export function isKnownPage(path: string): boolean {
    const s = sectionOfPage(path);
    return !!s && SECTION_PAGES[s].some((p) => p.path === path);
}

/** The pages picked for one section, or null when the whole section is open. */
export function pickedPages(pageAccess: readonly string[] | null | undefined, section: Workspace): SectionPage[] | null {
    if (!pageAccess?.length || !PAGE_SECTIONS.includes(section as PageSection)) return null;
    const s = section as PageSection;
    const picked = SECTION_PAGES[s].filter((p) => pageAccess.includes(p.path));
    return picked.length ? picked : null;
}

/** Whether a page path is open under the picked pages (true when the section isn't limited). */
export function pagePathAllowed(pageAccess: readonly string[] | null | undefined, pathname: string): boolean {
    const s = sectionOfPage(pathname);
    if (!s) return true;
    const picked = pickedPages(pageAccess, s);
    if (!picked) return true;
    if (ALWAYS_OPEN[s].pages.some((p) => under(pathname, p))) return true;
    return picked.some((p) => under(pathname, p.path) || (p.also ?? []).some((a) => under(pathname, a)));
}

/** Whether a section API path is open under the picked pages (true when the section isn't limited). */
export function apiPathAllowed(pageAccess: readonly string[] | null | undefined, section: Workspace, apiPath: string): boolean {
    const picked = pickedPages(pageAccess, section);
    if (!picked) return true;
    const resource = apiPath.split("/")[3] ?? ""; // /api/<section>/<resource>/…
    const s = section as PageSection;
    return ALWAYS_OPEN[s].apis.includes(resource) || picked.some((p) => p.apis.includes(resource));
}

/** Where a limited person lands in a section: the dashboard if picked, else the first picked page. */
export function sectionLanding(pageAccess: readonly string[] | null | undefined, section: Workspace, fallback: string): string {
    const picked = pickedPages(pageAccess, section);
    if (!picked || picked.some((p) => p.path === fallback)) return fallback;
    return picked[0].path;
}
