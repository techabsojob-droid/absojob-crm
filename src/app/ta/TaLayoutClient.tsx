"use client";

import type { NavGroup } from "@/components/shared/Sidebar";
import AppShell from "@/components/shared/AppShell";
import {
    LayoutDashboard, Briefcase, GitBranch, Users, CalendarClock, CheckSquare,
    BarChart3, UserPlus, ShieldCheck, Building2, CalendarCheck, Target, MessageSquareText, Handshake, PhoneCall,
    FilePlus2, Clock, Gauge, Crosshair, ClipboardCheck
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import GmailJobWatcher from "@/components/ta/GmailJobWatcher";
import { kpiSection } from "@/lib/access";

const MANAGER_ONLY = new Set(["/ta/approvals", "/ta/reports", "/ta/partners", "/ta/requisitions/new", "/ta/clients"]);

const TA_NAV_GROUPS: NavGroup[] = [
    {
        groupTitle: "WORKSPACE",
        items: [
            { label: "Overview", icon: LayoutDashboard, href: "/ta/dashboard", tooltipHint: "TA Command Center" },
            { label: "Tasks", icon: CheckSquare, href: "/ta/tasks", badgeKey: "tasks", badgeTone: "red", tooltipHint: "Tasks due today or overdue" },
            { label: "Daily Report", icon: ClipboardCheck, href: "/ta/daily-report", tooltipHint: "Send your end-of-day report; managers see the team's here" },
        ],
    },
    {
        groupTitle: "RECRUITMENT",
        items: [
            { label: "Create Job", icon: FilePlus2, href: "/ta/requisitions/new", badgeKey: "newJobEmails", badgeTone: "blue", tooltipHint: "Quick one-page job creation (full form available). The number = new job emails in your Gmail" },
            { label: "Job Openings", icon: Briefcase, href: "/ta/requisitions", badgeKey: "requisitions", badgeTone: "amber", tooltipHint: "Every opening you can work on — filter by industry, client, location, experience, status and more" },
            { label: "Pipeline", icon: GitBranch, href: "/ta/pipeline", badgeKey: "pipeline", badgeTone: "neutral", tooltipHint: "Candidates requiring next action" },
            { label: "Candidates", icon: Users, href: "/ta/candidates", badgeKey: "candidates", badgeTone: "emerald", tooltipHint: "Total talent pool" },
            { label: "Calls", icon: PhoneCall, href: "/ta/calls", tooltipHint: "Log calls with feedback and review call history" },
            { label: "Interviews", icon: CalendarClock, href: "/ta/interviews", badgeKey: "interviews", badgeTone: "blue", tooltipHint: "Interviews scheduled today" },
            { label: "Offers & Joinings", icon: CalendarCheck, href: "/ta/joinings", tooltipHint: "Offers out, joining dates and dropout risk" },
            { label: "Referrals", icon: UserPlus, href: "/ta/referrals", tooltipHint: "Agent & employee referrals to review" },
        ],
    },
    {
        groupTitle: "CLIENTS & PARTNERS",
        items: [
            { label: "My Clients", icon: Building2, href: "/ta/clients", tooltipHint: "Client contacts, CV feedback and communication log" },
            { label: "Templates", icon: MessageSquareText, href: "/ta/templates", tooltipHint: "Email / WhatsApp message templates" },
            { label: "Partners", icon: Handshake, href: "/ta/partners", tooltipHint: "External recruiters — KYC and performance" },
        ],
    },
    {
        groupTitle: "TEAM",
        items: [
            { label: "Attendance & Leave", icon: Clock, href: "/ta/attendance", tooltipHint: "Check in / out, apply leave, team attendance and approvals" },
            { label: "KPIs", icon: Gauge, href: "/ta/kpis", tooltipHint: "KPIs: daily, weekly, monthly" }, // renamed per role below
            { label: "Targets", icon: Crosshair, href: "/ta/targets", tooltipHint: "Monthly targets, achievement % and shortfall" },
        ],
    },
    {
        groupTitle: "INSIGHTS",
        items: [
            { label: "My Performance", icon: Target, href: "/ta/performance", tooltipHint: "Targets vs actuals, funnel and incentives" },
            { label: "Approvals", icon: ShieldCheck, href: "/ta/approvals", badgeKey: "approvals", badgeTone: "amber", tooltipHint: "Requisition requests awaiting your decision" },
            { label: "Reports", icon: BarChart3, href: "/ta/reports", tooltipHint: "Recruitment analytics & funnel reports" },
        ],
    },
];

export default function TaLayoutClient({ children }: { children: React.ReactNode }) {
    const { user } = useAuth();
    // Recruiters don't approve requisitions or manage clients; hide manager-only entries for them
    // The KPI entry is named for what this person sees (their own, their team's or everyone's)
    // In TA the person works as their TA role (Recruiter when the Super Admin granted them TA)
    const taRole = user?.sectionRoles?.TA ?? user?.role;
    const kpi = kpiSection(taRole);
    const groups = TA_NAV_GROUPS.map((g) => ({
        ...g,
        // Only message templates are left in this group for recruiters
        groupTitle: taRole === "TA_RECRUITER" && g.groupTitle === "CLIENTS & PARTNERS" ? "COMMUNICATION" : g.groupTitle,
        items: g.items
            .filter((i) => taRole !== "TA_RECRUITER" || !MANAGER_ONLY.has(i.href))
            .map((i) => (i.href === "/ta/kpis" ? { ...i, label: kpi.title, tooltipHint: kpi.hint } : i)),
    }));
    // Managers with Gmail connected get new job emails counted on "Create Job" (no AI used)
    const watchesGmail = taRole === "TA_MANAGER" || taRole === "SUPER_ADMIN";
    return <AppShell groups={groups}>{watchesGmail && <GmailJobWatcher />}{children}</AppShell>;
}
