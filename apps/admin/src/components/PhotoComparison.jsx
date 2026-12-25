import React from "react";
import { Alert, Box, Typography } from "@mui/material";

const Side = ({ url, label, boxes = [] }) => (
  <Box sx={{ minWidth: 0 }}>
    <Box sx={{ position: "relative", lineHeight: 0, borderRadius: 1.5, overflow: "hidden" }}>
      <Box component="img" src={url} alt={label} loading="lazy" sx={{ width: "100%", display: "block" }} />
      {boxes.map(([x, y, w, h]) => (
        <Box key={`${x} ${y}`} data-change sx={{ position: "absolute", left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, border: "3px solid #dc2626", borderRadius: 1, boxShadow: "0 0 0 1px #fff" }} />
      ))}
    </Box>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
  </Box>
);

/** Two photos of one place side by side, with what has changed marked on the new one. */
const PhotoComparison = ({ comparison, newer }) => {
  const { same_place: same, changes, older, changed_share: share } = comparison;
  return (
    <Box sx={{ mt: 1 }}>
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
        <Side url={older} label="Before" />
        <Side url={newer} label={same && changes.length ? "Now, changes marked" : "Now"} boxes={same ? changes : []} />
      </Box>
      <Alert severity={same && changes.length ? "warning" : "info"} sx={{ mt: 1 }}>
        {!same
          ? "The two photos could not be matched. Please compare them yourself, or have the place visited."
          : changes.length
            ? `Same spot. The ground has changed in ${Math.max(1, Math.round(share * 100))}% of the photo. This is a hint: a shadow or a parked bike can cause it too.`
            : "Same spot. No change was found, but the comparison can miss damage: look at both photos yourself."}
      </Alert>
    </Box>
  );
};

export default PhotoComparison;
