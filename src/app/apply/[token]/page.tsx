import { cache } from "react";
import type { Metadata } from "next";
import { Banknote, Briefcase, Clock, GraduationCap, MapPin, Users } from "lucide-react";
import { syncRequest } from "@/lib/db/request";
import { applyClosed, jobByToken, publicJob } from "@/lib/mock/apply-link";
import ApplyForm from "./ApplyForm";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const load = cache(async (token: string) => {
    await syncRequest();
    const job = jobByToken(token);
    // A link that was turned off shows nothing about the job
    return !job || job.applyLinkOff ? null : { job: publicJob(job), closed: applyClosed(job) };
});

const nice = (s: string | null) => (s ? s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : "");

// The title and description are what WhatsApp shows in the link preview
export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const d = await load((await params).token).catch(() => null);
    if (!d) return { title: "Job opening", robots: { index: false } };
    const title = `${d.job.title} — ${d.job.location}`;
    const description = `${d.job.experience} experience${d.job.salaryMaxLpa ? `, ₹${d.job.salaryMinLpa}–${d.job.salaryMaxLpa} LPA` : ""}. Apply in two minutes.`;
    return { title, description, robots: { index: false }, openGraph: { title, description, siteName: d.job.orgName, type: "website" } };
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <main className="min-h-screen bg-neutral-50 flex items-center justify-center p-6">
            <div className="max-w-md text-center space-y-2"><h1 className="text-xl font-semibold text-neutral-900">{title}</h1><p className="text-sm text-neutral-600">{children}</p></div>
        </main>
    );
}

function Block({ title, html, text }: { title: string; html?: string | null; text?: string | null }) {
    if (!html && !text) return null;
    return (
        <section className="space-y-2">
            <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
            {html ? <div className="prose-req text-[15px] leading-relaxed text-neutral-700" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="text-[15px] leading-relaxed text-neutral-700 whitespace-pre-line">{text}</p>}
        </section>
    );
}

export default async function ApplyPage({ params, searchParams }: Props) {
    const { token } = await params;
    const sp = await searchParams;
    let d: Awaited<ReturnType<typeof load>>;
    try { d = await load(token); } catch { return <Notice title="This page is not available right now">Please try again in a few minutes.</Notice>; }
    if (!d) return <Notice title="This job link is not available">It may have been turned off or copied incompletely. Please ask the recruiter for a new link.</Notice>;
    const { job: j, closed } = d;
    const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

    const facts = [
        { icon: MapPin, label: "Location", value: `${j.location}${j.workMode ? ` · ${nice(j.workMode)}` : ""}` },
        { icon: Clock, label: "Experience", value: j.experience },
        ...(j.salaryMaxLpa ? [{ icon: Banknote, label: "Salary", value: `₹${j.salaryMinLpa}–${j.salaryMaxLpa} LPA` }] : []),
        { icon: Briefcase, label: "Job type", value: nice(j.employmentType) },
        ...(j.qualification ? [{ icon: GraduationCap, label: "Qualification", value: j.qualification }] : []),
        { icon: Users, label: "Open positions", value: String(j.openPositions) },
    ];

    return (
        <main className="min-h-screen bg-neutral-50">
            <header className="bg-navy text-white">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-9">
                    <p className="text-sm text-white/75">{j.orgName}</p>
                    <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight mt-2 !text-white">{j.title}</h1>
                    <p className="text-sm text-white/80 mt-1.5">{j.clientName ?? (j.industry ? `Our client in ${j.industry}` : "Our client")}{j.code ? ` · ${j.code}` : ""}</p>
                    {!closed && <a href="#apply" className="lg:hidden mt-5 inline-flex items-center h-11 px-5 rounded-md bg-accent text-white text-sm font-semibold">Apply now</a>}
                </div>
            </header>
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 grid lg:grid-cols-[minmax(0,1fr)_420px] gap-6 lg:gap-10 items-start">
                <div className="space-y-7 min-w-0">
                    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5">
                        {facts.map((f) => (
                            <div key={f.label} className="min-w-0">
                                <dt className="text-xs text-neutral-500 flex items-center gap-1.5"><f.icon size={14} /> {f.label}</dt>
                                <dd className="text-[15px] font-medium text-neutral-900 mt-0.5 break-words">{f.value}</dd>
                            </div>
                        ))}
                    </dl>
                    {j.skills.length > 0 && (
                        <section className="space-y-2">
                            <h2 className="text-base font-semibold text-neutral-900">Skills</h2>
                            <ul className="flex flex-wrap gap-1.5">{j.skills.map((s) => <li key={s} className="px-2.5 py-1 rounded-md bg-white border border-neutral-200 text-[13px] text-neutral-800">{s}</li>)}</ul>
                            {j.preferredSkills.length > 0 && <p className="text-sm text-neutral-600">Good to have: {j.preferredSkills.join(", ")}</p>}
                        </section>
                    )}
                    <Block title="About the role" html={j.descriptionHtml} text={j.description} />
                    <Block title="Responsibilities" html={j.responsibilitiesHtml} text={j.responsibilities} />
                    <Block title="Benefits" text={j.benefits} />
                </div>
                <aside id="apply" className="bg-white rounded-xl border border-neutral-200 p-5 sm:p-6 scroll-mt-4">
                    {closed ? (
                        <div className="space-y-1.5"><h2 className="text-lg font-semibold text-neutral-900">{closed === "PAUSED" ? "Applications are paused" : "Applications are closed"}</h2><p className="text-sm text-neutral-600">{closed === "PAUSED" ? "Please try again in a little while." : "This position is not accepting applications any more."}</p></div>
                    ) : <ApplyForm token={token} by={one(sp.by)} via={one(sp.via)} orgName={j.orgName} />}
                </aside>
            </div>
        </main>
    );
}
