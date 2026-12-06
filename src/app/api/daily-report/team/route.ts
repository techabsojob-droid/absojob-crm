import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { bad } from "@/lib/mock/fin/http";
import { istNow } from "@/lib/mock/ess";
import { dailyAuto, latestReport } from "@/lib/mock/daily-report";
import { REPORT_ROLES, checkDay, reportTeam } from "@/lib/mock/report-team";
import { profileFor, reportDayLabel, showsRecruitment } from "@/lib/daily-report";

const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: "Admin", TA_MANAGER: "TA Manager", TA_RECRUITER: "Recruiter", HR_ADMIN: "HR", FINANCE_ADMIN: "Finance", EMPLOYEE: "Employee" };

// GET ?day= : who in the person's team has sent their daily report, with the day's main numbers
export async function GET(request: Request) {
    const auth = await requireRole(...REPORT_ROLES);
    if ("error" in auth) return auth.error;
    const me = auth.user;
    const team = reportTeam(me);
    if (!team.length) return bad("No one reports to you", 403);
    const today = istNow().date;
    const day = checkDay(new URL(request.url).searchParams.get("day"));
    if (!day) return bad("Pick today or a day in the last month");

    const people = team.map((u) => {
        const saved = latestReport(me.orgId, u.id, day);
        const a = saved?.report?.auto ?? dailyAuto(u, day);
        const c = a.counts;
        // A few numbers that matter for this person's role
        const highlights = showsRecruitment(profileFor(u.role), a)
            ? [`${c.calls} calls`, `${c.submitted} CVs shared`, `${c.interviewsScheduled} interviews`]
            : [`${c.tasksDone} tasks done`, `${c.actions} CRM actions`];
        return {
            id: u.id, name: u.name, role: ROLE_LABEL[u.role] ?? u.role,
            sentAt: saved?.createdAt ?? null,
            checkIn: a.attendance?.checkIn ?? null, checkOut: a.attendance?.checkOut ?? null, workedMins: a.attendance?.workedMins ?? 0,
            highlights: highlights.join(" · "),
        };
    }).sort((x, y) => Number(!!x.sentAt) - Number(!!y.sentAt) || x.role.localeCompare(y.role) || x.name.localeCompare(y.name));

    return NextResponse.json({ day, dayLabel: reportDayLabel(day), today, people, sent: people.filter((p) => p.sentAt).length });
}
