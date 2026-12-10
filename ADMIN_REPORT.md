# AbsoJob CRM: Super Admin report

What the owner (Super Admin) can see and do in the CRM, and what still needs work.
Checked against the code on branch `feat/ta-recruitment-upgrade`, 19 Nov 2026.

## At a glance

- The Super Admin is the only role that can open **every workspace**: Admin, TA, HR, Finance and the employee Portal. Switch between them from the profile menu, top right.
- The Admin workspace has **25 pages** in 7 groups: Main, Recruitment, Business, Team, Insights, Control and System.
- Recruitment, clients, team, approvals, compliance, data quality and the audit log are **fully working**.
- Settings now **take effect**: security policy, maintenance mode, session sign-out, SLA, commission, GST and stage SLAs. Integrations show their real status. See [Security and settings](#security-and-settings).

## 1. Overview dashboard (`/admin/dashboard`)

The owner's single screen for the whole business:

- **Today strip:** live counts of open requisitions, candidates in pipeline, interviews and pending approvals.
- **All open positions and requisitions:** filter by stage (Pending approval, Approved, Sourcing, Interviewing, Offer).
- **End-to-end recruitment funnel:** conversion from sourcing to interviews, offers and placements.
- **Pipeline aging:** how long candidates have waited for the next action (0–3, 4–7, 8–14, 15–30 and 30+ days).
- **Revenue trend vs collections:** placement fees billed against money received.
- **Receivables aging:** unpaid invoices bucketed by days overdue.
- **Client accounts and revenue health.**
- **Recruiter performance and capacity:** load and output of each recruiter.
- **Sourcing channel performance:** which sources produce joinings and revenue.
- **Compliance and platform health.**

Every number is calculated live from real records. There are no sample or placeholder figures.

## 2. Recruitment

| Page | What the admin can do |
|---|---|
| **Jobs** (`/admin/jobs`) | Create, edit and delete job requisitions for any client. Assign recruiters. Each job's detail page has tabs for Overview, Pipeline, Analytics and SLA, Client context, and Finance and fees. |
| **Pipeline** (`/ta/pipeline`) | Kanban board of every application by stage, across all clients. |
| **Candidates** (`/admin/candidates`) | The full candidate database. Ready-made views: Follow-ups due, Immediate joiners, High priority and Blacklisted. Add candidates, bulk import from CSV, run bulk actions, merge duplicates and find matching jobs. Each profile has experience, skills, interviews, applications, evaluation and compliance, plus notes, communication logs, CV submissions and offers. |
| **Interviews** (`/admin/interviews`) | Every interview round across the company. Schedule new rounds and track outcomes. |
| **Placements** (`/admin/placements`) | Candidates who joined, guarantee periods, billing and replacements. Record a direct placement. |
| **Tasks and follow-ups** (`/admin/tasks`) | Everyone's tasks. Tasks are created automatically for the assigned recruiters when a requisition goes live. |

Only the **Super Admin and the TA Manager** can create a requisition. Recruiters cannot.

## 3. Business

| Page | What the admin can do |
|---|---|
| **Clients** (`/admin/clients`) | Add and manage client companies. Each client page shows open jobs, candidates, interviews, offers, placements, invoices, contracts, contacts, communication logs and internal notes. |
| **Client leads** (`/admin/client-leads`) | Sales pipeline of prospective clients, from first contact to signed contract. |
| **Finance** (`/finance/dashboard`) | Opens the full Finance workspace: invoices, receipts, payables, expenses, vendors, contracts, recurring billing, bank and accounting. |

The **Admin › Finance** page (`/admin/finance`) also has the commission ledger and partner payouts. The admin can approve a payout and mark it paid.

## 4. Team and people

| Page | What the admin can do |
|---|---|
| **Team** (`/admin/team`) | Add team members, set their role and reporting manager (solid and dotted line), and view the org chart. Views: hierarchy, cards and table. |
| **Team member profile** | A 360° record of one person: employment, compensation, documents, attendance and leave, tasks, recruitment activity, billing contribution, performance, role and promotion history, access and security, and audit history. |
| **HRMIS links** | HR dashboard, Employees, Onboarding and HR approvals. These open the HR workspace. |
| **Performance** (`/admin/performance`) | Recruiter scorecards built from actual output: pipeline, interviews, offers and joinings. There are no manual ratings. |
| **Attendance** (`/admin/attendance`) | Today's attendance for everyone, plus the admin's own record for the last 14 days. |

## 5. Insights

- **Reports** (`/admin/reports`):
  - placement trend (last 6 months)
  - recruiter leaderboard
  - candidate source mix
  - client revenue leaderboard
  - referral programme health
- **Announcements** (`/admin/announcements`): send updates to the TA team, partners and employees.

## 6. Control and governance

| Page | What it does |
|---|---|
| **Approvals** (`/admin/approvals`) | One place for high-impact decisions: requisitions, offers, salary exceptions, candidate exceptions, expenses and user access. Approve, reject or request changes. Rejecting or requesting changes needs a comment. Nobody can approve their own request, and an approved requisition goes live automatically. |
| **Compliance** (`/admin/compliance`) | Candidate data-processing consent (DPDP Act), expiring documents and other compliance items, sorted by severity. |
| **Data quality** (`/admin/data-quality`) | Duplicate candidates and clients, missing CVs and incomplete profiles. |
| **Audit log** (`/admin/audit-log`) | A permanent record of sensitive actions: who did what, and when. |

## 7. System

| Page | What it does |
|---|---|
| **Settings** (`/admin/settings`) | Company details (name, GST, PAN, bank), branding, branches, working hours and SLAs, commission rules, pipeline stages, notifications, security policy, and database health. |
| **Integrations** (`/admin/integrations`) | The real status of each outside service: **Live**, **Needs setup** or **Not built yet**. Only email delivery (Resend) is built. |
| **Help** (`/admin/help`) | Usage guide, keyboard shortcuts and the support contact. |

**Search everywhere:** press ⌘K (or Ctrl+K) on any page to search records or jump to a page. The **Create** button in the top bar lists the quick actions allowed for your role.

## Security and settings

These Settings now change how the app behaves.

| Setting | What it does |
|---|---|
| **Maintenance mode** (Settings › Danger zone) | Takes effect at once. Everyone except Super Admins is signed out and sees a maintenance page with your message. Sign-ins, partner sign-ups and all actions are blocked until you turn it off. |
| **Sign out all sessions** (Settings › Danger zone) | Signs out everyone except Super Admins on every device. |
| **Two-step sign-in (MFA)** | "Admins & Managers" covers Super Admin, HR, Finance and TA Managers. They set up an authenticator app (QR code) at their next sign-in, then enter a 6-digit code each time. |
| **Minimum password length** | 8–64 characters, for new and changed passwords. |
| **Session timeout** | Signs a person out after this many minutes without clicking or typing. Background refreshes don't keep a session alive. |
| **Lockout after failed logins** | Locks the account for 15 minutes. Wrong two-step codes count too. 0 turns lockout off. |
| **Default SLA days** | Used for any job without its own target close date. |
| **Standard commission % and commission rules** | Default rate for new clients. Rules for all clients set the fee and guarantee period when a client has no agreed rate. |
| **GST rate and credit days** | Shared with Finance › Settings. Changing either place changes both. |
| **Pipeline stage SLAs** (Settings › Pipeline) | Hours a candidate may stay in each stage. The pipeline flags candidates who go past it. |

From a team member's profile, the Super Admin can now **sign them out everywhere**, **unlock** a locked account, or **reset two-step sign-in** (for a lost phone). A password reset or a suspension also signs the person out.

Still not built: WhatsApp, Naukri, LinkedIn, Google Calendar and Razorpay. The Integrations page says so instead of showing a Connect switch. Email delivery works once `RESEND_API_KEY` and `MAIL_FROM` are set on the server.

**Before you deploy:** the saved MFA policy is "Admins & Managers" and the timeout is 120 minutes. After deploy, admins and managers must set up an authenticator at their next sign-in. To roll this out later, set MFA to "Optional" first.

## Production: action needed

The live site (crm.absojob.com) is showing "This page couldn't load right now" on some pages because the database connection limit is being hit. To fix it:

1. In Vercel, go to Settings › Environment Variables and change the port in `DATABASE_URL` from **5432** to **6543**. Keep the same host.
2. Redeploy.
3. Run `npm run db:push` once, to add the new database columns from the TA Manager release.

## Recommended next steps

1. Fix production first (above).
2. Decide the MFA policy before deploying (see **Before you deploy** above).
3. Set `RESEND_API_KEY` and `MAIL_FROM` in Vercel so emails are actually sent.
4. Build the integrations the business needs first, probably Naukri and WhatsApp.
