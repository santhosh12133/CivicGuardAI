import React from "react";
import { Box, Paper, Typography } from "@mui/material";

/** A page or list with nothing in it yet: what belongs here, and how to begin. */
const EmptyState = ({ icon: Icon, title, children, steps, action }) => (
  <Paper variant="outlined" sx={{ px: 3, py: { xs: 4, md: 6 }, borderRadius: "14px", textAlign: "center" }}>
    {Icon && (
      <Box sx={{ width: 56, height: 56, mx: "auto", mb: 2, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "action.hover", color: "text.secondary" }}>
        <Icon />
      </Box>
    )}
    <Typography variant="h6" component="p">{title}</Typography>
    {children && <Typography color="text.secondary" sx={{ maxWidth: 520, mx: "auto", mt: 0.5 }}>{children}</Typography>}
    {steps && (
      <Box component="ol" sx={{ listStyle: "none", p: 0, m: 0, mt: 3, mx: "auto", maxWidth: 820, display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: `repeat(${steps.length}, 1fr)` }, textAlign: "left" }}>
        {steps.map((step, index) => (
          <Box component="li" key={step.title} sx={{ display: "flex", gap: 1.5 }}>
            <Box aria-hidden sx={{ width: 28, height: 28, flexShrink: 0, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "text.primary", color: "background.paper", fontWeight: 700, fontSize: 14 }}>{index + 1}</Box>
            <Box>
              <Typography sx={{ fontWeight: 600 }}>{step.title}</Typography>
              <Typography variant="body2" color="text.secondary">{step.text}</Typography>
            </Box>
          </Box>
        ))}
      </Box>
    )}
    {action && <Box sx={{ mt: 3 }}>{action}</Box>}
  </Paper>
);

export default EmptyState;
