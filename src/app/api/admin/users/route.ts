import { NextResponse } from "next/server";
import { requireRole } from "@/lib/mock/server";
import { users, addAudit, addNotification, jobs, candidates, applications, interviews, placements, tasks } from "@/lib/mock/data";
import { assignableRoles, canManageUser, employeeForUser, ensureEmployeeForUser, issueTempPassword, publicUser, syncUserToEmployee, uniqueUserId } from "@/lib/mock/identity";
import { hashPassword, passwordPolicyError } from "@/lib/password";
import { notifyRoles } from "@/lib/mock/pipeline";
import { revokeUserSessions, securityPolicy } from "@/lib/security";
import { GRANTABLE_WORKSPACES, WORKSPACE_LABEL, workspacesFor, workspacesForUser } from "@/lib/access";
import { isKnownPage, pickedPages, sectionOfPage } from "@/lib/page-access";
import type { User, UserRole, UserStatus, Workspace } from "@/lib/types";

/**
 * Reads the sections the Super Admin picked for a person. Returns null for "what the role opens"
 * (also when the pick matches the role exactly), or an error message.
 */
function parseAccess(raw: unknown, role: UserRole): { value: Workspace[] | null } | { error: string } {
    if (raw === null) return { value: null };
    if (!Array.isArray(raw) || raw.some((w) => !GRANTABLE_WORKSPACES.includes(w as Workspace))) {
        return { error: `Access must be a list of: ${GRANTABLE_WORKSPACES.join(", ")}` };
    }
    const picked = GRANTABLE_WORKSPACES.filter((w) => raw.includes(w));
    const roleDefault = workspacesFor(role).filter((w) => GRANTABLE_WORKSPACES.includes(w));
    const same = picked.length === roleDefault.length && picked.every((w) => roleDefault.includes(w));
    return { value: same ? null : picked };
}

const accessLabel = (u: Pick<User, "role" | "workspaceAccess" | "pageAccess">) =>
    workspacesForUser(u).filter((w) => w !== "PORTAL").map((w) => {
        const pages = pickedPages(u.pageAccess, w);
        return pages ? `${WORKSPACE_LABEL[w]} (only ${pages.map((pg) => pg.label).join(", ")})` : WORKSPACE_LABEL[w];
    }).join(", ") || "My Workspace only";

/**
 * Reads the pages the Super Admin picked. Keeps only pages of sections the person can open;
 * returns null when nothing is left (every page of their sections), or an error message.
 */
function parsePages(raw: unknown, subject: Pick<User, "role" | "workspaceAccess">): { value: string[] | null } | { error: string } {
    if (raw === null) return { value: null };
    if (!Array.isArray(raw) || raw.some((p) => typeof p !== "string" || !isKnownPage(p))) {
        return { error: "Unknown page in page access" };
    }
    return { value: prunePages(raw as string[], subject) };
}

/** Drops picked pages whose section the person can no longer open. */
function prunePages(pages: readonly string[] | null | undefined, subject: Pick<User, "role" | "workspaceAccess">): string[] | null {
    if (!pages?.length || subject.role === "SUPER_ADMIN") return null;
    const open = workspacesForUser(subject);
    const kept = [...new Set(pages)].filter((p) => { const s = sectionOfPage(p); return !!s && open.includes(s); });
    return kept.length ? kept : null;
}

export async function GET(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "HR_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const department = url.searchParams.get("department");
    const role = url.searchParams.get("role");
    const status = url.searchParams.get("status");

    let list = users
        .filter((u) => u.orgId === me.orgId)
        .map((u) => {
            const manager = users.find((x) => x.id === u.reportingTo);
            const directReports = users.filter((x) => x.reportingTo === u.id);
            const assignedJobs = jobs.filter((j) => j.assignedTas.includes(u.id));
            const assignedApps = applications.filter((a) => a.recruiterId === u.id);
            const userPlacements = placements.filter((p) => p.recruiterId === u.id);
            const userTasks = tasks.filter((t) => t.assignedToId === u.id && !t.completed);
            const emp = employeeForUser(u.id);

            return {
                ...publicUser(u),
                workspaces: workspacesForUser(u),
                accessSummary: accessLabel(u),
                employeeId: emp?.employeeId ?? null,
                reportingToName: manager?.name ?? null,
                reportingToRole: manager?.role ?? null,
                secondaryManagerName: null,
                team: u.department ?? emp?.department ?? null,
                directReportsCount: directReports.length,
                directReports: directReports.map((d) => ({ id: d.id, name: d.name, role: d.role })),
                activeJobsCount: assignedJobs.length,
                activeCandidatesCount: assignedApps.length,
                placementsCount: userPlacements.length,
                pendingTasksCount: userTasks.length,
                workMode: emp?.workMode ? `${({ OFFICE: "Office", HYBRID: "Hybrid", REMOTE: "Remote" } as const)[emp.workMode]}${emp.location ? ` (${emp.location})` : ""}` : null,
                employmentType: emp ? emp.employmentType.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : null,
            };
        });

    if (q) {
        list = list.filter(
            (u) =>
                u.name.toLowerCase().includes(q) ||
                u.email.toLowerCase().includes(q) ||
                (u.department ?? "").toLowerCase().includes(q) ||
                (u.designation ?? "").toLowerCase().includes(q) ||
                (u.team ?? "").toLowerCase().includes(q) ||
                (u.reportingToName ?? "").toLowerCase().includes(q)
        );
    }

    if (department && department !== "ALL") list = list.filter((u) => u.department === department);
    if (role && role !== "ALL") list = list.filter((u) => u.role === role);
    if (status && status !== "ALL") list = list.filter((u) => u.status === status);

    return NextResponse.json(list);
}

export async function POST(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "HR_ADMIN");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    const body = await request.json();
    const name = String(body.name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!name || !email || !body.role) {
        return NextResponse.json({ error: "name, email and role are required" }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return NextResponse.json({ error: "Invalid email address" }, { status: 400 });
    }
    if (!assignableRoles(me).includes(body.role)) {
        return NextResponse.json({ error: `You are not allowed to create ${String(body.role).replace(/_/g, " ")} accounts` }, { status: 403 });
    }
    if (users.some((u) => u.email.toLowerCase() === email)) {
        return NextResponse.json({ error: "Email already exists" }, { status: 409 });
    }
    const manager = body.reportingTo ? users.find((u) => u.id === body.reportingTo && u.orgId === me.orgId) : undefined;
    if (body.reportingTo && !manager) {
        return NextResponse.json({ error: "Reporting manager not found" }, { status: 400 });
    }

    let workspaceAccess: Workspace[] | null = null;
    if (body.workspaceAccess !== undefined && body.workspaceAccess !== null) {
        if (me.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Admin can change section access" }, { status: 403 });
        const parsed = parseAccess(body.workspaceAccess, body.role as UserRole);
        if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
        workspaceAccess = body.role === "SUPER_ADMIN" ? null : parsed.value;
    }
    let pageAccess: string[] | null = null;
    if (body.pageAccess !== undefined && body.pageAccess !== null) {
        if (me.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Admin can change page access" }, { status: 403 });
        const parsed = parsePages(body.pageAccess, { role: body.role as UserRole, workspaceAccess });
        if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
        pageAccess = parsed.value;
    }

    const newUser: User = {
        id: uniqueUserId(),
        orgId: me.orgId,
        name,
        email,
        phone: body.phone ?? "",
        role: body.role as UserRole,
        status: "ACTIVE",
        avatarUrl: null,
        department: body.department || null,
        designation: body.designation || null,
        location: body.location || null,
        reportingTo: manager?.id ?? null,
        joinedAt: new Date().toISOString(),
        deactivatedAt: null,
        workspaceAccess,
        pageAccess,
    };
    // Admin may set a password; otherwise a one-time temporary password is issued and shown once
    let tempPassword: string | null = null;
    if (body.password) {
        const err = passwordPolicyError(String(body.password), securityPolicy(me.orgId).minPasswordLength);
        if (err) return NextResponse.json({ error: err }, { status: 400 });
        newUser.passwordHash = hashPassword(String(body.password));
    } else {
        tempPassword = issueTempPassword(newUser);
    }
    users.push(newUser);
    const emp = ensureEmployeeForUser(newUser);

    addAudit({
        orgId: me.orgId,
        actorUserId: me.id,
        actorRole: me.role,
        action: "USER_CREATED",
        entity: "User",
        entityId: newUser.id,
        detail: `${newUser.name} added as ${newUser.role} in ${newUser.department}${emp ? ` (HR record ${emp.employeeId})` : ""}${workspaceAccess || pageAccess ? `; custom access: ${accessLabel(newUser)}` : ""}`,
    });

    notifyRoles(me.orgId, ["HR_ADMIN"], {
        title: "New team member",
        message: `${newUser.name} joined as ${newUser.role.replace(/_/g, " ")}${emp ? ` (${emp.employeeId}). Complete their HR profile.` : ""}`,
        link: emp ? `/hr/employees?id=${emp.id}` : null,
    });

    return NextResponse.json({ ...publicUser(newUser), workspaces: workspacesForUser(newUser), employeeRecordId: emp?.id ?? null, tempPassword }, { status: 201 });
}

export async function PATCH(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "HR_ADMIN");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    const { id, role, status, department, designation, reportingTo, location, phone, resetPassword, resetMfa, unlock, signOut, workspaceAccess, pageAccess, assistantAccess } = await request.json();
    const user = users.find((u) => u.id === id && u.orgId === me.orgId);
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

    if (!canManageUser(me, user)) {
        return NextResponse.json({ error: "You are not allowed to modify this account" }, { status: 403 });
    }

    // Reset: issue a new one-time password (the old one stops working immediately)
    if (resetPassword) {
        if (user.id === me.id) return NextResponse.json({ error: "Use Change password for your own account" }, { status: 400 });
        const tempPassword = issueTempPassword(user);
        addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "PASSWORD_RESET", entity: "User", entityId: user.id, detail: `Temporary password issued for ${user.name}` });
        addNotification({ orgId: me.orgId, userId: user.id, title: "Password reset", message: `${me.name} reset your password. Sign in with the temporary password they share, then change it.`, link: null });
        return NextResponse.json({ success: true, tempPassword, name: user.name, email: user.email });
    }
    // Security actions (Super Admin only): clear two-step sign-in, lift a lockout, sign out everywhere
    if (resetMfa || unlock || signOut) {
        if (me.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Admin can change sign-in security" }, { status: 403 });
        if (user.id === me.id && resetMfa) return NextResponse.json({ error: "You cannot reset your own two-step sign-in" }, { status: 400 });
        const done: string[] = [];
        if (resetMfa) {
            user.mfaEnabled = false; user.mfaSecretEnc = null; user.mfaPendingSecretEnc = null;
            revokeUserSessions(user);
            done.push("two-step sign-in reset (set up again at next sign-in)");
        }
        if (unlock) { user.lockedUntil = null; user.failedLoginAttempts = 0; done.push("account unlocked"); }
        if (signOut && !resetMfa) { revokeUserSessions(user); done.push("signed out of all devices"); }
        addAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: resetMfa ? "MFA_RESET" : unlock ? "ACCOUNT_UNLOCKED" : "SESSIONS_REVOKED", entity: "User", entityId: user.id, detail: `${user.name}: ${done.join("; ")}` });
        return NextResponse.json({ success: true, ...publicUser(user) });
    }
    if (user.id === me.id && ((role && role !== user.role) || (status && status !== user.status))) {
        return NextResponse.json({ error: "You cannot change your own role or status" }, { status: 403 });
    }
    if (role && role !== user.role && !assignableRoles(me).includes(role)) {
        return NextResponse.json({ error: `You are not allowed to assign the ${String(role).replace(/_/g, " ")} role` }, { status: 403 });
    }
    if (status && !["ACTIVE", "INVITED", "SUSPENDED", "EXITED"].includes(status)) {
        return NextResponse.json({ error: `Invalid status: ${status}` }, { status: 400 });
    }
    // AI chatbot on / off for this person (Super Admin only; the Super Admin always keeps it)
    if (assistantAccess !== undefined) {
        if (me.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Admin can turn the chatbot on or off" }, { status: 403 });
        if (typeof assistantAccess !== "boolean") return NextResponse.json({ error: "assistantAccess must be true or false" }, { status: 400 });
        if (user.role === "SUPER_ADMIN") return NextResponse.json({ error: "The Super Admin always has the chatbot" }, { status: 400 });
    }
    if (pageAccess !== undefined && me.role !== "SUPER_ADMIN") {
        return NextResponse.json({ error: "Only the Super Admin can change page access" }, { status: 403 });
    }
    // Section access: Super Admin only, never on their own account or another Super Admin
    let nextAccess: Workspace[] | null | undefined;
    if (workspaceAccess !== undefined) {
        if (me.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Admin can change section access" }, { status: 403 });
        const targetRole = (role || user.role) as UserRole;
        if (targetRole === "SUPER_ADMIN") {
            if (workspaceAccess !== null) return NextResponse.json({ error: "The Super Admin always has every section" }, { status: 400 });
            nextAccess = null;
        } else {
            const parsed = parseAccess(workspaceAccess, targetRole);
            if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
            nextAccess = parsed.value;
        }
    }

    // Hierarchy Validation: Prevent circular reporting
    if (reportingTo) {
        if (reportingTo === id) {
            return NextResponse.json({ error: "An employee cannot report to themselves." }, { status: 400 });
        }
        if (!users.some((u) => u.id === reportingTo && u.orgId === me.orgId)) {
            return NextResponse.json({ error: "Reporting manager not found" }, { status: 400 });
        }
        let currentParent = users.find((u) => u.id === reportingTo);
        while (currentParent && currentParent.reportingTo) {
            if (currentParent.reportingTo === id) {
                return NextResponse.json({ error: "Circular reporting hierarchy detected! Invalid assignment." }, { status: 400 });
            }
            currentParent = users.find((u) => u.id === currentParent!.reportingTo);
        }
    }

    const changes: string[] = [];
    let action = "USER_UPDATED";

    if (role && role !== user.role) {
        changes.push(`role ${user.role} → ${role}`);
        user.role = role as UserRole;
        action = "USER_ROLE_CHANGED";
        // A new role starts from its own sections unless new access was sent with it
        if (nextAccess === undefined && user.workspaceAccess) nextAccess = null;
    }
    // Pages picked inside sections: what was sent, else what was there (a new role starts with every page)
    const roleChanged = changes.some((c) => c.startsWith("role "));
    const accessBefore = accessLabel(user);
    const subject = { role: user.role, workspaceAccess: nextAccess !== undefined ? nextAccess : user.workspaceAccess ?? null };
    let nextPages: string[] | null;
    if (pageAccess !== undefined) {
        const parsed = parsePages(pageAccess, subject);
        if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
        nextPages = parsed.value;
    } else {
        nextPages = roleChanged ? null : prunePages(user.pageAccess, subject);
    }
    const sectionsChanged = nextAccess !== undefined && JSON.stringify(nextAccess) !== JSON.stringify(user.workspaceAccess ?? null);
    const pagesChanged = JSON.stringify(nextPages) !== JSON.stringify(user.pageAccess ?? null);
    if (sectionsChanged || pagesChanged) {
        if (sectionsChanged) user.workspaceAccess = nextAccess;
        user.pageAccess = nextPages;
        const after = accessLabel(user);
        if (after !== accessBefore || !roleChanged) {
            changes.push(`access → ${after}${user.workspaceAccess || user.pageAccess ? " (custom)" : " (role default)"}`);
        }
        if (action === "USER_UPDATED") action = "USER_ACCESS_CHANGED";
    }
    if (status && status !== user.status) {
        changes.push(`status ${user.status} → ${status}`);
        user.status = status as UserStatus;
        action = status === "SUSPENDED" ? "USER_SUSPENDED" : status === "EXITED" ? "USER_EXITED" : "USER_REACTIVATED";
        user.deactivatedAt = status === "EXITED" || status === "SUSPENDED" ? new Date().toISOString() : null;
        if (status !== "ACTIVE") revokeUserSessions(user);
    }
    if (department !== undefined && department !== user.department) { changes.push(`department → ${department}`); user.department = department; }
    if (designation !== undefined && designation !== user.designation) { changes.push(`designation → ${designation}`); user.designation = designation; }
    if (reportingTo !== undefined && (reportingTo || null) !== user.reportingTo) { changes.push(`reports to → ${reportingTo || "none"}`); user.reportingTo = reportingTo || null; }
    if (typeof assistantAccess === "boolean" && assistantAccess !== (user.assistantAccess !== false)) {
        changes.push(`chatbot ${assistantAccess ? "turned on" : "turned off"}`);
        user.assistantAccess = assistantAccess ? null : false;
        if (action === "USER_UPDATED") action = "USER_ACCESS_CHANGED";
    }
    if (location !== undefined) user.location = location;
    if (phone !== undefined) user.phone = phone;

    // Keep the HR record in step (creates it if the role now needs one)
    ensureEmployeeForUser(user);
    syncUserToEmployee(user);

    addAudit({
        orgId: me.orgId,
        actorUserId: me.id,
        actorRole: me.role,
        action,
        entity: "User",
        entityId: user.id,
        detail: `${user.name}: ${changes.join("; ") || "profile updated"}`,
    });

    if (action === "USER_ROLE_CHANGED") {
        addNotification({
            orgId: me.orgId, userId: user.id,
            title: "Your access changed",
            message: `Your role is now ${user.role.replace(/_/g, " ")}. Sign in again to see your new workspace.`,
            link: null,
        });
    } else if (action === "USER_ACCESS_CHANGED") {
        addNotification({
            orgId: me.orgId, userId: user.id,
            title: "Your access changed",
            message: `You can now open: ${accessLabel(user)}. Refresh the page to see it.`,
            link: null,
        });
    }

    return NextResponse.json({ ...publicUser(user), workspaces: workspacesForUser(user), accessSummary: accessLabel(user) });
}
