import { useEffect, useState } from "react";
import { issuesAPI } from "./api/api";

// Used until the server's list (GET /issues/categories) has loaded.
export const FALLBACK_CATEGORIES = [
  { id: "pothole", label: "Pothole" },
  { id: "road_damage", label: "Road damage" },
  { id: "streetlight", label: "Streetlight" },
  { id: "garbage", label: "Garbage" },
  { id: "water_supply", label: "Water supply" },
  { id: "drainage", label: "Drainage / sewage" },
  { id: "traffic_signal", label: "Traffic signal" },
  { id: "fallen_tree", label: "Fallen tree" },
  { id: "other", label: "Other" },
];

let cached = null;

export const useCategories = () => {
  const [categories, setCategories] = useState(cached || FALLBACK_CATEGORIES);
  useEffect(() => {
    if (cached) return;
    issuesAPI
      .categories()
      .then((list) => {
        if (Array.isArray(list) && list.length) {
          cached = list;
          setCategories(list);
        }
      })
      .catch(() => {});
  }, []);
  return categories;
};

export const categoryLabel = (categories, id) =>
  categories.find((category) => category.id === id)?.label || id || "Other";

export const STATUS_COLORS = { Open: "warning", "In Progress": "info", Resolved: "success" };
export const STATUSES = ["Open", "In Progress", "Resolved"];
// Written like every other label, and like in the app.
export const statusLabel = (status) => (status === "In Progress" ? "In progress" : status);

// Triage priority, lowest to highest (matches the API).
export const PRIORITIES = [
  { id: "low", label: "Low", color: "default" },
  { id: "normal", label: "Normal", color: "primary" },
  { id: "high", label: "High", color: "warning" },
  { id: "urgent", label: "Urgent", color: "error" },
];
export const priorityOf = (id) => PRIORITIES.find((p) => p.id === id) || PRIORITIES[1];

// How far a report's evidence was confirmed. "Verified" is only for photos whose
// own date and GPS were checked, or reports a staff member has looked at.
export const evidenceBadge = (issue) => {
  if (issue.needs_review) return { label: "Needs review", color: "error" };
  if (issue.reviewed_at) return { label: "Reviewed", color: "success" };
  if (!issue.evidence) return { label: "Not recorded", color: "default" };
  if (issue.evidence.location === "photo") return { label: "Verified", color: "success" };
  return { label: "Location unconfirmed", color: "warning" };
};

// review_reasons from the API (apps/api/src/services/evidence.js).
export const REVIEW_REASONS = {
  no_photo: "No photo was attached.",
  remote_photo: "The photo is a web link, so its date and location can't be checked.",
  time_zone_missing: "The photo has no time zone, so its age is only approximate.",
  similar_photo: "The photo is very similar to one in another report.",
  duplicate_check_failed: "The photo could not be compared with other reports.",
  flagged_by_staff: "A staff member asked for another look.",
};

// Calendar date in the browser's time zone, as YYYY-MM-DD.
export const localDate = (date = new Date()) => {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

export const formatDay = (value) => {
  if (!value) return "";
  const [y, m, d] = String(value).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/** Date and time the way they are written in India: 27 Dec 2026, 09:15 am. */
export const formatDateTime = (value) =>
  new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** The number people quote on the phone or in a letter. The search finds it. */
export const referenceOf = (issue) => `CF-${issue.id.slice(0, 8).toUpperCase()}`;

export const currentUser = () => {
  try {
    return JSON.parse(localStorage.getItem("admin_user") || "null");
  } catch {
    return null;
  }
};
