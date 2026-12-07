import { NextResponse } from "next/server";
import { defaultCommissionRate, defaultCreditDays } from "@/lib/org-settings";
import { requireRole } from "@/lib/mock/server";
import { jobs, applications, clients, users, nextIds, clientCommunications } from "@/lib/mock/data";
import { creditStatusOf } from "@/lib/mock/finance";
import { OPEN_JOB_STATUSES } from "@/lib/requisition-options";
import { getClientsFromDb, createClientInDb, logAudit } from "@/lib/supabase/db";
import type { Client, ClientStatus } from "@/lib/types";
import { accessibleClientIds, mappedClientIds, validTaManagerIds } from "@/lib/mock/pipeline";

export async function GET(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER", "TA_RECRUITER");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    // Super Admin: every client; TA Manager / recruiter: only clients they work with
    const visible = accessibleClientIds(me);
    const dbClients = (await getClientsFromDb(me.orgId)).filter((c) => visible.has(c.id));

    // Recruiters don't manage clients: names only, for filters and pickers
    if (me.role === "TA_RECRUITER") {
        return NextResponse.json(dbClients.map((c) => ({ id: c.id, companyName: c.companyName })));
    }

    let list = dbClients.map((c) => {
        const clientJobs = jobs.filter((j) => j.clientId === c.id);
        const clientApps = applications.filter((a) => clientJobs.some((j) => j.id === a.jobId));
        const activeJobsCount = clientJobs.filter((j) => (OPEN_JOB_STATUSES as readonly string[]).includes(j.status)).length;
        const totalOpenings = clientJobs.reduce((acc, j) => acc + (j.openings || 1), 0);
        const placementsCount = clientApps.filter((a) => a.stage === "JOINED").length;
        const pipelineCount = clientApps.filter((a) => !["JOINED", "REJECTED", "BACKED_OUT", "NOT_INTERESTED", "WITHDRAWN"].includes(a.stage)).length;

        // Health check: Needs attention if active job with 0 candidates in pipeline, or status paused
        let healthState: "HEALTHY" | "NEEDS_ATTENTION" | "INACTIVE" = "HEALTHY";
        let healthReason = "Account active with steady operational velocity";

        if (c.status === "PAUSED" || c.status === "CHURNED") {
            healthState = "INACTIVE";
            healthReason = "Client account paused/inactive";
        } else if (activeJobsCount > 0 && pipelineCount === 0) {
            healthState = "NEEDS_ATTENTION";
            healthReason = "Active requisitions have zero candidates in screening";
        } else if (c.status === "ONBOARDING") {
            healthState = "NEEDS_ATTENTION";
            healthReason = "Service agreement pending contract signature";
        }

        // Balance due on the Finance workspace's open invoices (INR, incl. GST)
        const outstandingAmount = creditStatusOf(c.orgId, c.id).outstanding;

        // Most recent real activity on the account
        const lastActivityAt = [
            c.updatedAt, c.createdAt,
            ...clientJobs.map((j) => j.updatedAt),
            ...clientApps.map((a) => a.updatedAt),
            ...clientCommunications.filter((m) => m.clientId === c.id).map((m) => m.createdAt),
        ].filter(Boolean).sort().at(-1) ?? null;

        return {
            ...c,
            accountManagerName: users.find((u) => u.id === c.accountManagerId)?.name ?? null,
            taManagerIds: c.taManagerIds ?? [],
            taManagerNames: (c.taManagerIds ?? []).map((id) => users.find((u) => u.id === id)?.name).filter(Boolean),
            openJobs: activeJobsCount,
            totalJobs: clientJobs.length,
            totalOpenings,
            placements: placementsCount,
            inPipeline: pipelineCount,
            lastActivityAt,
            healthState,
            healthReason,
            outstandingAmount,
            paymentStatus: outstandingAmount > 0 ? "PAYMENT_DUE" : "SETTLED",
        };
    });

    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const statusFilter = url.searchParams.get("status");
    const industryFilter = url.searchParams.get("industry");

    if (q) {
        list = list.filter((c) =>
            c.companyName.toLowerCase().includes(q) ||
            c.contactPerson.toLowerCase().includes(q) ||
            c.contactEmail.toLowerCase().includes(q) ||
            c.industry.toLowerCase().includes(q) ||
            (c.accountManagerName ?? "").toLowerCase().includes(q) ||
            (c.address ?? "").toLowerCase().includes(q)
        );
    }

    if (statusFilter && statusFilter !== "ALL") {
        list = list.filter((c) => c.status === statusFilter);
    }

    if (industryFilter && industryFilter !== "ALL") {
        list = list.filter((c) => c.industry === industryFilter);
    }

    return NextResponse.json(list);
}

export async function POST(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    const body = await request.json();

    // { names: [...], industry } : many clients at once by name only; contact and commercial details are filled in later
    if (Array.isArray(body.names)) {
        const have = new Set(clients.filter((c) => c.orgId === me.orgId).map((c) => c.companyName.trim().toLowerCase()));
        const names = [...new Set(body.names.map((n: unknown) => String(n ?? "").replace(/^\s*\d+[.)]\s*/, "").replace(/\s+/g, " ").trim().slice(0, 160)).filter(Boolean))] as string[];
        if (!names.length) return NextResponse.json({ error: "Type at least one client name" }, { status: 400 });
        if (names.length > 200) return NextResponse.json({ error: "Add at most 200 clients at once" }, { status: 400 });
        const added: string[] = []; const skipped: string[] = [];
        for (const name of names) {
            if (have.has(name.toLowerCase())) { skipped.push(name); continue; }
            have.add(name.toLowerCase());
            const now = new Date().toISOString();
            const saved = await createClientInDb({
                id: nextIds.client(), orgId: me.orgId, companyName: name, industry: String(body.industry || "Other").slice(0, 60), website: null,
                contactPerson: "", contactEmail: "", contactPhone: "", address: null, status: "ONBOARDING", agreementUrl: null,
                commissionRate: defaultCommissionRate(me.orgId), creditDays: defaultCreditDays(me.orgId), accountManagerId: me.id,
                taManagerIds: me.role === "SUPER_ADMIN" ? [] : [me.id], estimatedValue: "", notes: null, createdAt: now, updatedAt: now,
            });
            added.push(saved.companyName);
            await logAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "CLIENT_CREATED", entity: "Client", entityId: saved.id, detail: `Added ${saved.companyName} (details to be filled in)` });
        }
        return NextResponse.json({ added, skipped }, { status: 201 });
    }

    if (!body.companyName || !body.contactPerson || !body.contactEmail) {
        return NextResponse.json({ error: "companyName, contactPerson, contactEmail required" }, { status: 400 });
    }

    const client: Client = {
        id: nextIds.client(),
        orgId: me.orgId,
        companyName: body.companyName,
        industry: body.industry ?? "Other",
        website: body.website ?? null,
        contactPerson: body.contactPerson,
        contactEmail: body.contactEmail,
        contactPhone: body.contactPhone ?? "",
        address: body.address ?? null,
        status: (body.status as ClientStatus) ?? "ONBOARDING",
        agreementUrl: null,
        commissionRate: Number(body.commissionRate) || defaultCommissionRate(me.orgId),
        creditDays: Number(body.creditDays) || defaultCreditDays(me.orgId),
        accountManagerId: body.accountManagerId || me.id,
        // A TA Manager who onboards a client is mapped to it; Super Admin can map TA Managers directly
        taManagerIds: me.role === "SUPER_ADMIN"
            ? validTaManagerIds(me.orgId, body.taManagerIds).ok
            : (body.accountManagerId && body.accountManagerId !== me.id ? [me.id] : []),
        estimatedValue: body.estimatedValue ?? "₹25L",
        notes: body.notes ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };

    const saved = await createClientInDb(client);

    await logAudit({
        orgId: me.orgId,
        actorUserId: me.id,
        actorRole: me.role,
        action: "CLIENT_CREATED",
        entity: "Client",
        entityId: saved.id,
        detail: `Onboarded ${saved.companyName}`,
    });

    return NextResponse.json(saved, { status: 201 });
}

export async function PATCH(request: Request) {
    const auth = await requireRole("SUPER_ADMIN", "TA_MANAGER");
    if ("error" in auth) return auth.error;
    const me = auth.user;

    const { id, status, commissionRate, creditDays, accountManagerId, taManagerIds, notes, address, contactPerson, contactEmail, contactPhone } = await request.json();
    const dbClients = await getClientsFromDb(me.orgId);
    const client = dbClients.find((c) => c.id === id);
    if (!client || !mappedClientIds(me).has(client.id)) return NextResponse.json({ error: "Client not found" }, { status: 404 });
    // Client ↔ TA Manager mapping controls access, so only Super Admin changes it
    if ((accountManagerId !== undefined || taManagerIds !== undefined) && me.role !== "SUPER_ADMIN") {
        return NextResponse.json({ error: "Only Super Admin can change who is assigned to a client" }, { status: 403 });
    }
    if (taManagerIds !== undefined) {
        const v = validTaManagerIds(me.orgId, taManagerIds);
        if (v.invalid.length) return NextResponse.json({ error: `Not an active TA Manager: ${v.invalid.join(", ")}` }, { status: 400 });
        const before = (client.taManagerIds ?? []).join(", ") || "none";
        client.taManagerIds = v.ok;
        await logAudit({ orgId: me.orgId, actorUserId: me.id, actorRole: me.role, action: "CLIENT_TA_MANAGERS_CHANGED", entity: "Client", entityId: client.id, detail: `${client.companyName}: TA Managers ${before} → ${v.ok.join(", ") || "none"}` });
    }

    if (status) client.status = status as ClientStatus;
    if (commissionRate !== undefined) client.commissionRate = Number(commissionRate);
    if (creditDays !== undefined) client.creditDays = Number(creditDays);
    if (accountManagerId !== undefined) client.accountManagerId = accountManagerId;
    if (notes !== undefined) client.notes = notes;
    if (address !== undefined) client.address = address;
    if (contactPerson !== undefined) client.contactPerson = contactPerson;
    if (contactEmail !== undefined) client.contactEmail = contactEmail;
    if (contactPhone !== undefined) client.contactPhone = contactPhone;
    client.updatedAt = new Date().toISOString();

    if (status) {
        await logAudit({
            orgId: me.orgId,
            actorUserId: me.id,
            actorRole: me.role,
            action: "CLIENT_STATUS_CHANGED",
            entity: "Client",
            entityId: client.id,
            detail: `${client.companyName} status → ${status}`,
        });
    }

    return NextResponse.json(client);
}
