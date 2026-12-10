// ─── Quick Create values (no React: also used on the server) ──

import type { RequisitionFormValues } from "./RequisitionWizard";
import { EMPTY_LOCATION_FIELDS, type LocationFormFields } from "./location-fields";

const EMPTY_LOCATION = {
    locationStateCode: "", locationStateName: "", locationDistrictId: "", locationDistrictName: "",
    locationCityId: "", locationCityName: "", locationLocality: "", locationPincode: "",
};

/** What Quick Create collects; Import from Gmail fills the same shape. */
export type QuickJobValues = LocationFormFields & {
    title: string; clientId: string; openings: string; priority: string; workMode: string;
    experienceMinYears: string; experienceMaxYears: string; salaryAmountMin: string; salaryAmountMax: string;
    skills: string[]; description: string; primaryRecruiterId: string;
};

export const EMPTY_QUICK: QuickJobValues = {
    ...EMPTY_LOCATION, ...EMPTY_LOCATION_FIELDS,
    title: "", clientId: "", openings: "1", priority: "MEDIUM", workMode: "ONSITE",
    experienceMinYears: "", experienceMaxYears: "", salaryAmountMin: "", salaryAmountMax: "",
    skills: [], description: "", primaryRecruiterId: "",
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plainToHtml = (s: string) => s.trim() ? s.trim().split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("") : "";

/** Quick Create values → full requisition form values (for the API and the full form). */
export function quickToForm(q: QuickJobValues): Partial<RequisitionFormValues> {
    const { description, ...rest } = q;
    return {
        ...rest,
        employmentType: "FULL_TIME", requisitionType: "NEW_POSITION", salaryType: "ANNUAL_CTC",
        descriptionHtml: plainToHtml(description),
    };
}

