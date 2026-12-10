// ─── Job locations (shared by server and screens) ─────────────
// A job can be open in several places: different localities of one city, or different cities.
// `locations` holds all of them; the job's location* columns mirror the first one so filters
// and older screens keep working.

import type { JobLocation, JobRequisition } from "@/lib/types";

export const MAX_JOB_LOCATIONS = 25;

/** "Andheri East, Mumbai" for one place. */
export const placeLabel = (l: Partial<JobLocation>) => [l.locality, l.city ?? l.district ?? l.state].filter(Boolean).join(", ");

/** Every place a job is open in (older jobs only have the single location* fields). */
export function jobLocations(j: Partial<JobRequisition>): JobLocation[] {
    if (j.locations?.length) return j.locations;
    if (!j.locationCityId && !j.locationStateCode && !j.locationLocality) return [];
    return [{
        stateCode: j.locationStateCode ?? null, state: j.locationState ?? null,
        districtId: j.locationDistrictId ?? null, district: j.locationDistrict ?? null,
        cityId: j.locationCityId ?? null, city: j.city ?? null,
        locality: j.locationLocality ?? null, pincode: j.locationPincode ?? null, openings: null,
    }];
}

/**
 * Short text for lists: one place → "Andheri East, Mumbai"; one city → "Mumbai (Andheri East, Powai)";
 * several cities → "Madurai, Coimbatore, Tiruppur +2 more".
 */
export function locationsLabel(locs: Partial<JobLocation>[], max = 3): string {
    const list = locs.filter((l) => l.city || l.district || l.state || l.locality);
    if (!list.length) return "";
    if (list.length === 1) return placeLabel(list[0]);
    const cities = [...new Set(list.map((l) => l.city ?? l.district ?? l.state ?? "").filter(Boolean))];
    if (cities.length === 1) {
        const areas = list.map((l) => l.locality).filter(Boolean) as string[];
        const shown = areas.slice(0, max).join(", ") + (areas.length > max ? ` +${areas.length - max} more` : "");
        return areas.length ? `${cities[0]} (${shown})` : cities[0];
    }
    return cities.slice(0, max).join(", ") + (cities.length > max ? ` +${cities.length - max} more` : "");
}

/** True when a job is open in the given city (any of its locations). */
export const jobInCity = (j: Partial<JobRequisition>, cityId: string) => jobLocations(j).some((l) => l.cityId === cityId);
