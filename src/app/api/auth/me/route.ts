import { NextResponse } from "next/server"
import { getSessionUser } from "@/lib/mock/server"
import { assistantAllowed, sectionHomes, sectionRoles, userHome, workspacesForUser } from "@/lib/access"

export async function GET() {
    const user = await getSessionUser()
    if (!user) {
        return NextResponse.json({ user: null })
    }
    return NextResponse.json({
        user: {
            id: user.id,
            orgId: user.orgId,
            email: user.email,
            name: user.name,
            role: user.role,
            avatar: user.avatarUrl,
            // Sections this person can open (role + any change by the Super Admin)
            workspaces: workspacesForUser(user),
            sectionRoles: sectionRoles(user),
            home: userHome(user),
            // Pages picked inside limited sections, and where each section opens for them
            pageAccess: user.role === "SUPER_ADMIN" ? null : user.pageAccess ?? null,
            sectionHomes: sectionHomes(user),
            // AI chatbot on for this person (the Super Admin can turn it off)
            assistant: assistantAllowed(user),
        }
    })
}
