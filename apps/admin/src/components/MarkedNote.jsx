import React from "react";
import { Box } from "@mui/material";

/** A closing note with the words that decided marked. `marks` are [start, end) places in it. */
const MarkedNote = ({ note, marks = [] }) => {
  const pieces = [];
  let at = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (start < at) continue;
    pieces.push(note.slice(at, start), <Box component="mark" key={start} sx={{ bgcolor: "warning.light", color: "#1f1300", borderRadius: 0.5, px: 0.4 }}>{note.slice(start, end)}</Box>);
    at = end;
  }
  pieces.push(note.slice(at));
  return <Box component="span" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{pieces}</Box>;
};

export default MarkedNote;
