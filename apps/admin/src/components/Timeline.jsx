import React from "react";
import { Box, Link, Typography } from "@mui/material";
import { formatDateTime, statusLabel } from "../categories";
import { STATUS_HEX } from "../theme/theme";

const describeUpdate = (update) => {
  if (update.from_status === null && update.to_status === "Open") return "Reported";
  if (update.to_status) return `${statusLabel(update.from_status) || "?"} → ${statusLabel(update.to_status)}`;
  if (update.photo_url && !update.note) return "Photo added";
  return "Note";
};

const authorText = (author) => {
  if (!author) return "Removed account";
  const role = { citizen: "Resident", staff: "Staff", admin: "Admin" }[author.role] || author.role;
  return author.name ? `${author.name} (${role})` : role;
};

/** Everything that happened to an issue, as the resident sees it in the app. */
const Timeline = ({ updates }) => (
  <Box component="ol" sx={{ listStyle: "none", p: 0, m: 0 }} aria-label="Timeline">
    {updates.map((update, index) => (
      <Box component="li" key={update.id} sx={{ position: "relative", pl: 3.5, pb: index === updates.length - 1 ? 0 : 2.5 }}>
        {index < updates.length - 1 && <Box aria-hidden sx={{ position: "absolute", left: 5, top: 14, bottom: -6, width: 2, bgcolor: "divider" }} />}
        <Box aria-hidden sx={{ position: "absolute", left: 0, top: 5, width: 12, height: 12, borderRadius: "50%", bgcolor: STATUS_HEX[update.to_status] || "text.disabled" }} />
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{describeUpdate(update)}</Typography>
        {update.note && <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{update.note}</Typography>}
        {update.photo_url && (
          <Link href={update.photo_url} target="_blank" rel="noreferrer" aria-label="Open the photo of this update" sx={{ display: "inline-block" }}>
            <Box component="img" src={update.photo_url} alt="Update photo" sx={{ mt: 1, width: 160, aspectRatio: "4 / 3", objectFit: "cover", borderRadius: "8px", display: "block" }} />
          </Link>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>
          {formatDateTime(update.created_at)} · {authorText(update.author)}
        </Typography>
      </Box>
    ))}
  </Box>
);

export default Timeline;
