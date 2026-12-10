// ─── Reading one job email into job(s) (server only) ──
// Shared by Create Job › Import from Gmail and the assistant. With an OpenAI key the AI reads
// the email (cached per email, so opening it again costs no tokens); the rule-based parser
// fills gaps and is used alone when there is no key or the AI call fails.

import type { User } from "@/lib/types";
import type { PersonalSender } from "@/lib/mailer";
import { geoFindCityLoose } from "@/lib/geo/india";
import { aiConfigured } from "@/lib/ai/openai";
import { cacheGet, cacheSet } from "@/lib/assistant/cache";
import { readJobEmail } from "./imap";
import { parseJobEmail } from "./parse";
import { importedJobs, matchableClients, partKey } from "./server";
import { extractJobWithAi, type AiJobEmail, type ExtraJobValues } from "./ai-extract";

/** How long an email's AI reading is kept (opening it again costs no AI tokens). */
const AI_CACHE_SECONDS = 7 * 24 * 3600;

export type EmailJobs = Awaited<ReturnType<typeof readEmailJobs>>;

/** One email read into its job(s), each marked with the job already created from it. */
export async function readEmailJobs(me: User, sender: PersonalSender, uid: number) {
    const mail = await readJobEmail(sender, uid);
    const input = { subject: mail.subject, fromName: mail.fromName, fromAddress: mail.fromAddress, text: mail.text, attachmentText: mail.attachmentText };
    const clients = matchableClients(me);
    const parsed = parseJobEmail(input, { clients, findCity: geoFindCityLoose });

    let ai: AiJobEmail | null = null;
    let aiError: string | null = null;
    if (aiConfigured()) {
        const key = `gmail-job-v4:${me.orgId}:${me.id}:${mail.messageId}`;
        ai = await cacheGet<AiJobEmail>(key);
        if (!ai?.jobs?.length) {
            try {
                ai = await extractJobWithAi(input, { clients, findCity: geoFindCityLoose });
                await cacheSet(key, `gmail:${me.id}`, ai, AI_CACHE_SECONDS);
            } catch (e) {
                ai = null;
                console.error("[gmail-jobs] AI reading failed, using the rule-based parser:", (e as Error).message);
                aiError = "AI reading failed for this email, so only the basic reader was used. Check the details carefully.";
            }
        }
    }

    // One job per vacancy in the email. With a single job, the rule-based reader fills what
    // the AI left empty (never the description: the AI writes a clean one).
    const done = importedJobs(me.orgId);
    const many = (ai?.jobs.length ?? 1) > 1;
    const jobs = (ai ? ai.jobs : [{ values: parsed.values, extra: {} as ExtraJobValues, found: parsed.found }]).map((j, i) => {
        let values = j.values;
        let found = j.found;
        if (ai && !many) {
            const fill = Object.fromEntries(Object.entries(parsed.values).filter(([k, v]) => k !== "description" && v !== "" && v !== undefined && (j.values as Record<string, unknown>)[k] === undefined));
            if (j.values.locationCityId) for (const k of Object.keys(fill)) if (k.startsWith("location")) delete fill[k];
            values = { ...fill, ...j.values };
            found = [...new Set([...j.found, ...parsed.found.filter((f) => f !== "Urgent" && f !== "Job description")])];
        }
        const part = many ? `#${i + 1}` : null;
        const partLabel = many ? [values.title, values.locationCityName, j.extra.clientRequisitionId ? `ID ${j.extra.clientRequisitionId}` : ""].filter(Boolean).join(" · ") : null;
        return { values, extra: j.extra, found, part, partLabel, importedJob: (part ? done.get(partKey(mail.messageId, part)) : done.get(mail.messageId)) ?? null };
    });
    const clientId = ai?.clientId ?? parsed.values.clientId ?? null;
    const clientMatchedBy = ai?.clientId ? (parsed.values.clientId === ai.clientId ? parsed.clientMatchedBy : "AI") : parsed.clientMatchedBy;

    return {
        jobs,
        // The first job, for callers that read one
        values: { ...jobs[0].values, ...(clientId ? { clientId } : {}) },
        extra: jobs[0].extra,
        found: jobs[0].found,
        clientMatchedBy,
        clientNameMentioned: ai?.clientNameMentioned ?? null,
        readBy: ai ? "ai" : "rules",
        aiError,
        attachmentNames: mail.attachmentNames,
        importedJob: jobs[0].importedJob,
        sourceEmail: {
            messageId: mail.messageId,
            subject: mail.subject,
            from: mail.fromName ? `${mail.fromName} <${mail.fromAddress}>` : mail.fromAddress,
            receivedAt: mail.date,
        },
    };
}
