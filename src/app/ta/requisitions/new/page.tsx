"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import RequisitionWizard, { type RequisitionFormValues } from "@/components/ta/requisition/RequisitionWizard";
import QuickJobForm from "@/components/ta/requisition/QuickJobForm";
import EmailJobPreview from "@/components/ta/requisition/EmailJobPreview";
import type { ImportedEmail } from "@/components/ta/requisition/GmailImportDialog";
import { useAuth } from "@/lib/auth";
import { canCreateRequisition } from "@/lib/access";

function NewRequisition() {
    const { user, loading } = useAuth();
    const params = useSearchParams();
    // ?from=<jobId> starts a copy of an existing requisition; ?full=1 opens the full form
    const from = params.get("from") ?? undefined;
    // Quick Create by default; "Full form" switches over with what was typed.
    // A job email picked in Gmail is shown as a full preview first; "Edit" opens it in the full form.
    const [full, setFull] = useState<{ initial?: Partial<RequisitionFormValues>; sourceEmail?: ImportedEmail["sourceEmail"] } | null>(params.get("full") ? {} : null);
    const [fromEmail, setFromEmail] = useState<ImportedEmail | null>(null);
    const top = () => window.scrollTo({ top: 0 });
    if (loading || !user) return null;
    if (!canCreateRequisition(user.role)) {
        return (
            <div className="max-w-lg mx-auto mt-16 bg-white rounded-2xl border border-neutral-200/80 p-8 text-center space-y-3">
                <ShieldAlert size={28} className="mx-auto text-amber-500" />
                <h1 className="text-lg font-bold text-neutral-900">Requisitions are raised by your TA Manager</h1>
                <p className="text-sm text-neutral-500">Ask your TA Manager to create the requisition. Ones assigned to you appear in Job Openings.</p>
                <Link href="/ta/requisitions" className="inline-flex h-9 px-4 items-center rounded-xl bg-primary text-white text-sm font-semibold">Go to Job Openings</Link>
            </div>
        );
    }
    if (from) return <RequisitionWizard key={from} duplicateOf={from} />;
    if (full) return <RequisitionWizard key="full" initial={full.initial} sourceEmail={full.sourceEmail} />;
    if (fromEmail) {
        return (
            <EmailJobPreview
                key={fromEmail.sourceEmail.messageId}
                imported={fromEmail}
                onBack={() => { setFromEmail(null); top(); }}
                onEdit={(initial, sourceEmail) => { setFull({ initial, sourceEmail }); setFromEmail(null); top(); }}
            />
        );
    }
    return <QuickJobForm openGmail={!!params.get("gmail")} onFullForm={(initial) => { setFull({ initial }); top(); }} onFromEmail={(r) => { setFromEmail(r); top(); }} />;
}

/** A new "?gmail=…" (the "Create job" button on a new-email toast) starts over with the Gmail list open. */
function Keyed() {
    const params = useSearchParams();
    return <NewRequisition key={params.get("gmail") ?? ""} />;
}

export default function NewRequisitionPage() {
    return <Suspense fallback={null}><Keyed /></Suspense>;
}
