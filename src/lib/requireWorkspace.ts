import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/mock/server";
import { canAccessWorkspace, userHome, type Workspace } from "@/lib/access";
import { maintenanceBlocks } from "@/lib/security";

/** Server-side guard for workspace layouts (defence in depth behind the proxy). */
export async function requireWorkspace(ws: Workspace) {
    const user = await getSessionUser();
    if (!user || user.status !== "ACTIVE") redirect("/login");
    if (maintenanceBlocks(user)) redirect("/maintenance");
    if (!canAccessWorkspace(user, ws)) redirect(userHome(user));
    return user;
}
