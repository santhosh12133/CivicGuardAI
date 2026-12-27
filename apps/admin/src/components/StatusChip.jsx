import React from "react";
import { Chip } from "@mui/material";
import { STATUS_COLORS, statusLabel } from "../categories";

const Dot = () => <span style={{ width: 8, height: 8, borderRadius: "50%", background: "currentColor", marginLeft: 8, flexShrink: 0 }} />;

/** Where an issue stands, in the same words and colours as in the app. */
const StatusChip = ({ status, size = "small", sx }) => (
  <Chip size={size} icon={<Dot />} label={statusLabel(status)} color={STATUS_COLORS[status] || "default"} sx={sx} />
);

export default StatusChip;
