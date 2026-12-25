// Words for the city's own complaints (apps/api/src/services/checkList.js and noteReader.js).

export const REASONS = {
  resident: { label: "A resident says it is not fixed", hint: "The helpline asked, and the answer was no.", color: "error" },
  still_to_do: { label: "Work still to do", hint: "The closing note says that the work is not finished.", color: "error" },
  other_agency: { label: "Passed to another agency", hint: "The note says that somebody else has to do it.", color: "warning" },
  high_risk: { label: "Likely to come back", hint: "Problems at such places are often reported again within 90 days.", color: "warning" },
  heavy_rain: { label: "Heavy rain since the complaint", hint: "Rain brings back holes and floods.", color: "info" },
  cannot_act: { label: "Nobody could act", hint: "The place was not found, or something was missing.", color: "default" },
  no_detail: { label: "No detail", hint: "The note does not say what was done.", color: "default" },
  random: { label: "Random check", hint: "One closed complaint in ten, whatever its note says.", color: "default" },
};

export const READINGS = {
  done: "Work done",
  still_to_do: "Work still to do",
  other_agency: "Not our area",
  cannot_act: "Cannot act",
  no_detail: "No useful detail",
};

export const VISIT_RESULTS = {
  damage: { label: "Damage is there", short: "Damage", color: "error", needsPhoto: true },
  no_damage: { label: "No damage", short: "No damage", color: "success", needsPhoto: true },
  cannot_tell: { label: "Cannot tell", short: "Could not tell", color: "default" },
  site_not_found: { label: "Site not found", short: "Site not found", color: "default" },
};

export const number = new Intl.NumberFormat("en-IN");
export const percent = (share) => `${Math.round(share * 100)}%`;
export const count = (n, one, many = `${one}s`) => `${number.format(n)} ${n === 1 ? one : many}`;

export const mapsLink = ({ latitude, longitude, address, ward }) =>
  latitude !== null && latitude !== undefined
    ? `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([address, ward].filter(Boolean).join(", "))}`;
