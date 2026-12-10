import { cookies, headers } from "next/headers";
import type { User, UserRole } from "@/lib/types";
import { actingRoles, PATH_HEADER } from "@/lib/access";
import { SESSION_COOKIE, users } from "./data";
import { readSession } from "@/lib/session";
import { maintenanceBlocks, sessionProblem } from "@/lib/security";
import { dbErrorResponse, syncRequest } from "@/lib/db/request";
// Imported for its bootstrap side effect: links every staff login to an Employee record
import "./identity";

/** The signed-in user, or null if signed out, expired, signed out by an admin or not ACTIVE. */
export async function getSessionUser(): Promise<User | null> {
    // Read the cookie before touching the database: this marks the page dynamic,
    // so `next build` never needs DATABASE_URL while prerendering
    const store = await cookies();
    const session = await readSession(store.get(SESSION_COOKIE)?.value);
    if (!session) return null;
    await syncRequest();
    const user = users.find((u) => u.id === session.userId);
    if (!user || sessionProblem(user, session)) return null;
    return user;
}

/** Throws a 401/403 Response if not permitted; returns user otherwise. */
export async function requireRole(...allowed: User["role"][]): Promise<{ user: User } | { error: Response }> {
    let user: User | null;
    try {
        user = await getSessionUser();
    } catch (e) {
        return { error: dbErrorResponse(e) };
    }
    if (!user || user.status !== "ACTIVE") {
        return { error: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) };
    }
    if (maintenanceBlocks(user)) {
        return { error: new Response(JSON.stringify({ error: "The CRM is in maintenance mode. Please try again later.", code: "MAINTENANCE" }), { status: 503, headers: { "content-type": "application/json" } }) };
    }
    // Per-person access: a section the Super Admin switched off is closed, and in a section
    // granted on top of the role the person works as that section's role
    const path = (await headers()).get(PATH_HEADER) ?? "";
    const roles = actingRoles(user, path);
    if (roles.length === 0) {
        return { error: new Response(JSON.stringify({ error: "You don't have access to this section or page. Ask the Super Admin." }), { status: 403, headers: { "content-type": "application/json" } }) };
    }
    const role = allowed.length > 0 ? roles.find((r) => allowed.includes(r)) : roles[0];
    if (!role) {
        return { error: new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }) };
    }
    return { user: role === user.role ? user : actingAs(user, role) };
}

/** The same user record, read with another role (writes still go to the record itself). */
function actingAs(user: User, role: UserRole): User {
    return new Proxy(user, { get: (target, key, receiver) => (key === "role" ? role : Reflect.get(target, key, receiver)) });
}
