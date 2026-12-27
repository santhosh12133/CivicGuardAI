import React, { useEffect, useState } from "react";
import { Box, Chip, Tooltip, Typography } from "@mui/material";
import { adminAuth } from "../api/api";

// Asked once per visit: the answer only changes when somebody runs demo-data.
let asked = null;

/** Says that the server is filled with invented reports (apps/api/scripts/demo-data.js). */
const DemoNotice = ({ label = false }) => {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    asked = asked || adminAuth.providers().catch(() => { asked = null; return {}; });
    asked.then((server) => setDemo(Boolean(server.demo)));
  }, []);
  if (!demo) return null;
  if (label) {
    return (
      <Tooltip title="The reports, people and pictures here are samples.">
        <Chip role="note" size="small" color="warning" label={<><Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Demonstration</Box><Box component="span" sx={{ display: { sm: "none" } }}>Demo</Box></>} sx={{ flexShrink: 0 }} />
      </Tooltip>
    );
  }
  return (
    <Box role="note" sx={{ px: 2, py: 0.75, textAlign: "center", bgcolor: "#0f172a", color: "#ffffff" }}>
      <Typography variant="body2" sx={{ fontWeight: 500 }}>Demonstration with sample reports and people</Typography>
    </Box>
  );
};

export default DemoNotice;
