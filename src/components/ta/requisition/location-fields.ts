// ─── Job locations in the forms (no React: also used on the server) ──
// The form keeps the first place in the flat location* fields (as before) and the others in
// `moreLocations`; each place can carry its own openings.

import type { JobLocation } from "@/lib/types";

/** The India location picker's fields for one place. */
export interface LocationValue {
    locationStateCode: string; locationStateName: string;
    locationDistrictId: string; locationDistrictName: string;
    locationCityId: string; locationCityName: string;
    locationLocality: string; locationPincode: string;
}
const EMPTY_LOCATION: LocationValue = {
    locationStateCode: "", locationStateName: "", locationDistrictId: "", locationDistrictName: "",
    locationCityId: "", locationCityName: "", locationLocality: "", locationPincode: "",
};

/** One place in the form: the picker's fields plus openings at that place ("" = not split). */
export type LocationEntry = LocationValue & { openings: string };
export const EMPTY_ENTRY: LocationEntry = { ...EMPTY_LOCATION, openings: "" };

/** Form fields that carry the locations: the first one flat (as before), the rest in `moreLocations`. */
export interface LocationFormFields extends LocationValue { locationOpenings: string; moreLocations: LocationEntry[] }
export const EMPTY_LOCATION_FIELDS: Pick<LocationFormFields, "locationOpenings" | "moreLocations"> = { locationOpenings: "", moreLocations: [] };

const pickLocation = (f: LocationValue): LocationValue => ({
    locationStateCode: f.locationStateCode, locationStateName: f.locationStateName, locationDistrictId: f.locationDistrictId, locationDistrictName: f.locationDistrictName,
    locationCityId: f.locationCityId, locationCityName: f.locationCityName, locationLocality: f.locationLocality, locationPincode: f.locationPincode,
});
export const isBlank = (e: LocationValue) => !e.locationStateCode && !e.locationCityId && !e.locationLocality && !e.locationPincode;

/** All places in a form, first one included. */
export function entriesOf(f: Partial<LocationFormFields>): LocationEntry[] {
    return [{ ...EMPTY_LOCATION, ...pickLocation({ ...EMPTY_LOCATION, ...f } as LocationValue), openings: f.locationOpenings ?? "" }, ...(f.moreLocations ?? [])];
}
/** Writes a list of places back into the form fields. */
export function fieldsOf(entries: LocationEntry[]): Pick<LocationFormFields, keyof LocationFormFields> {
    const [first = EMPTY_ENTRY, ...rest] = entries;
    return { ...pickLocation(first), locationOpenings: first.openings, moreLocations: rest };
}
/** What the server takes: every filled-in place (sent only when there is more than one). */
export function locationsPayload(f: Partial<LocationFormFields>) {
    const list = entriesOf(f).filter((e) => !isBlank(e));
    if (list.length < 2 && !(list[0]?.openings)) return undefined;
    return list.map((e) => ({
        stateCode: e.locationStateCode, districtId: e.locationDistrictId, cityId: e.locationCityId,
        locality: e.locationLocality, pincode: e.locationPincode, openings: e.openings,
    }));
}
/** Form values → request body: the places go as `locations`, not as form-only fields. */
export function withLocations<T extends Partial<LocationFormFields>>(v: T) {
    const { moreLocations: _m, locationOpenings: _o, ...rest } = v;
    void _m; void _o;
    return { ...rest, locations: locationsPayload(v) };
}
/** A saved job's places → form fields. */
export function fieldsFromJob(locs: JobLocation[] | null | undefined): Pick<LocationFormFields, keyof LocationFormFields> | null {
    if (!locs?.length) return null;
    return fieldsOf(locs.map((l) => ({
        locationStateCode: l.stateCode ?? "", locationStateName: l.state ?? "", locationDistrictId: l.districtId ?? "", locationDistrictName: l.district ?? "",
        locationCityId: l.cityId ?? "", locationCityName: l.city ?? "", locationLocality: l.locality ?? "", locationPincode: l.pincode ?? "",
        openings: l.openings ? String(l.openings) : "",
    })));
}
/** "Andheri East, Mumbai" */
export const entryLabel = (e: LocationValue) => [e.locationLocality, e.locationCityName || e.locationDistrictName || e.locationStateName].filter(Boolean).join(", ");

/** Client-side check of the places (the server re-checks): repeats, openings split and PIN format. */
export function checkEntries(entries: LocationEntry[], totalOpenings: string): string | undefined {
    const filled = entries.filter((e) => !isBlank(e));
    const keys = filled.map((e) => `${e.locationCityId || e.locationDistrictId || e.locationStateCode}|${e.locationLocality.toLowerCase()}`);
    const twice = keys.findIndex((k, i) => keys.indexOf(k) !== i);
    if (twice >= 0) return `${entryLabel(filled[twice])} is listed twice`;
    for (const [i, e] of filled.entries()) {
        if (e.openings && !(Number.isInteger(Number(e.openings)) && Number(e.openings) >= 1 && Number(e.openings) <= 500)) return `Location ${i + 1}: openings must be a whole number between 1 and 500`;
        if (e.locationPincode && !/^[1-9]\d{5}$/.test(e.locationPincode)) return `Location ${i + 1}: PIN code must be exactly 6 digits`;
    }
    const split = filled.reduce((t, e) => t + (Number(e.openings) || 0), 0);
    const total = Number(totalOpenings) || 0;
    if (split > 0 && total > 0 && split > total) return `Openings by location add up to ${split}, more than the job's ${total}: raise the total or lower a location`;
    return undefined;
}

