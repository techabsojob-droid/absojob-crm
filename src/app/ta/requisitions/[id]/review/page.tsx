"use client";

import { use } from "react";
import DraftReview from "@/components/ta/requisition/DraftReview";

export default function ReviewDraftPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    return <DraftReview key={id} jobId={id} />;
}
