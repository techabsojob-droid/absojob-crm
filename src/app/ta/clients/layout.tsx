import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/requireWorkspace";

// Client management belongs to TA Managers: recruiters are sent back to their overview
export default async function Layout({ children }: { children: React.ReactNode }) {
    const user = await requireWorkspace("TA");
    if (user.role === "TA_RECRUITER") redirect("/ta/dashboard");
    return <>{children}</>;
}
