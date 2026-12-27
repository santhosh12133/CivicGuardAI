import React, { useState } from "react";
import { Box } from "@mui/material";
import NoPhotoIcon from "@mui/icons-material/HideImageOutlined";
import { thumbUrl } from "../api/api";

/** The small picture of an issue in a list. */
const IssuePhoto = ({ issue, width, height }) => {
  const [failed, setFailed] = useState(false);
  const shape = { width, height, borderRadius: "8px", flexShrink: 0 };
  return issue.photo_url && !failed ? (
    <Box component="img" src={thumbUrl(issue.photo_url)} loading="lazy" alt="" onError={() => setFailed(true)} sx={{ ...shape, objectFit: "cover", display: "block" }} />
  ) : (
    <Box sx={{ ...shape, bgcolor: "action.hover", color: "text.disabled", display: "flex", alignItems: "center", justifyContent: "center" }}><NoPhotoIcon fontSize="small" /></Box>
  );
};

export default IssuePhoto;
