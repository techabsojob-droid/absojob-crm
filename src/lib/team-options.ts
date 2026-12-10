// ─── Ready-made choices for staff forms (Team, HR employees) ──
// The forms also offer every value already in use, and "Others" to type a new one.

export const STAFF_DEPARTMENTS = [
    "Talent Acquisition", "Human Resources", "Leadership", "Operations", "Finance", "Field", "Sales", "Marketing", "Engineering",
] as const;

/** Designations per department; the person's department is listed first in the dropdown. */
export const DESIGNATIONS_BY_DEPARTMENT: Record<string, readonly string[]> = {
    "Talent Acquisition": [
        "Recruitment Intern", "Recruiter", "Recruiter / Talent Partner", "Senior Recruiter", "Sourcing Specialist",
        "Recruitment Coordinator", "Team Lead - Recruitment", "TA Manager", "Head of Talent Acquisition",
    ],
    "Human Resources": [
        "HR Intern", "HR Executive", "Senior HR Executive", "HR Generalist", "Payroll Executive", "HR Lead / People Ops", "HR Manager",
    ],
    Leadership: ["Founder & CEO", "Co-Founder", "Director", "COO", "CTO", "Vice President", "General Manager"],
    Operations: ["Ops Executive", "MIS Executive", "Admin Executive", "Office Manager", "Operations Manager"],
    Finance: ["Accounts Intern", "Accounts Associate", "Accountant", "Senior Accountant", "Finance Manager"],
    Field: ["Talent Partner", "Field Executive", "Field Sales Executive"],
    Sales: ["Business Development Executive", "Sales Executive", "Key Account Manager", "Sales Manager"],
    Marketing: ["Marketing Executive", "Digital Marketing Executive", "Content Writer", "Marketing Manager"],
    Engineering: ["Software Engineer", "Senior Developer", "Designer", "Product Manager", "Engineering Manager"],
};

export const STAFF_LOCATIONS = [
    "Mumbai", "Navi Mumbai", "Thane", "Pune", "Delhi", "Gurugram", "Noida", "Bengaluru", "Hyderabad", "Chennai",
    "Kolkata", "Ahmedabad", "Jaipur", "Lucknow", "Indore", "Chandigarh", "Remote",
] as const;

/** Distinct non-empty values, in first-seen order. */
export function uniqueValues(...lists: readonly (readonly (string | null | undefined)[])[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const list of lists) {
        for (const raw of list) {
            const v = (raw ?? "").trim();
            if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); }
        }
    }
    return out;
}

/**
 * Designation choices grouped by department, the given department first.
 * `inUse` adds designations already on people's records (under "Already in use").
 */
export function designationGroups(department: string | null | undefined, inUse: readonly (string | null | undefined)[] = []): { label: string; options: string[] }[] {
    const order = uniqueValues(department ? [department] : [], Object.keys(DESIGNATIONS_BY_DEPARTMENT));
    const groups = order
        .filter((d) => DESIGNATIONS_BY_DEPARTMENT[d])
        .map((d) => ({ label: d, options: [...DESIGNATIONS_BY_DEPARTMENT[d]] }));
    const known = new Set(groups.flatMap((g) => g.options.map((o) => o.toLowerCase())));
    const extra = uniqueValues(inUse).filter((v) => !known.has(v.toLowerCase())).sort();
    return extra.length ? [...groups, { label: "Already in use", options: extra }] : groups;
}
