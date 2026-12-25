import { formatDay, localDate } from "./categories";

// Words for repair checks (apps/api/src/services/repairs.js), shared by the
// list, the issue page and the overview.

export const RESULTS = {
  holding: { label: "The repair is holding", short: "Holding", color: "success", needsPhoto: true },
  failed: { label: "The damage is back", short: "Damage is back", color: "error", needsPhoto: true },
  unclear: { label: "Cannot tell", short: "Could not tell", color: "default" },
  not_found: { label: "Place not found", short: "Place not found", color: "default" },
};

export const checkTitle = ({ kind, reason }) =>
  ({
    day_30: "30-day check",
    day_90: "90-day check",
    liability: "Before the liability ends",
    resident: "A resident says it is not fixed",
    rain: reason || "After heavy rain",
    random: "Random check",
    manual: reason || "Asked for by staff",
  })[kind] || "Check";

const DAY = 24 * 60 * 60 * 1000;
const daysFromToday = (date) => Math.round((Date.parse(date) - Date.parse(localDate())) / DAY);
const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;

export const isDue = (check) => daysFromToday(check.due_on) <= 0;
export const dueText = (check) => {
  const left = daysFromToday(check.due_on);
  if (left < 0) return `Due ${days(-left)} ago`;
  if (left === 0) return "Due today";
  return `Due ${formatDay(check.due_on)}, in ${days(left)}`;
};

export const RESPONSIBLE_TYPES = [
  { id: "contractor", label: "Contractor" },
  { id: "agency", label: "Another agency" },
  { id: "city", label: "The city" },
];

/** Who has to act if the repair fails, in one line. */
export const responsibleText = (responsible) => {
  if (!responsible) return "Not recorded";
  const { type, name, liable, liable_until: until } = responsible;
  if (type === "city") return name || "The city";
  const who = name || (type === "contractor" ? "Contractor (no name)" : "Another agency (no name)");
  if (type !== "contractor") return who;
  if (liable === null) return `${who}, liability date not recorded`;
  return liable ? `${who}, liable until ${formatDay(until)}` : `${who}, liability ended ${formatDay(until)}`;
};

// Lets the number in the menu follow what was just recorded.
export const CHECKS_CHANGED = "civicfix:repair-checks-changed";
export const announceChange = () => window.dispatchEvent(new Event(CHECKS_CHANGED));
