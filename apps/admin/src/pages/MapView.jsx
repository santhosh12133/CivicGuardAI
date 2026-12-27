import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  CircularProgress,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useNavigate } from "react-router-dom";
import { issuesAPI, errorText } from "../api/api";
import IssueMap from "../components/IssueMap";
import { useCategories, statusLabel, STATUSES } from "../categories";
import { STATUS_HEX } from "../theme/theme";

const Legend = () => (
  <Stack direction="row" spacing={2} sx={{ flexWrap: "wrap", gap: 1 }} aria-label="Legend">
    {STATUSES.map((status) => (
      <Stack key={status} direction="row" spacing={0.75} alignItems="center">
        <Box sx={{ width: 12, height: 12, borderRadius: "50%", bgcolor: STATUS_HEX[status], border: "2px solid #fff", boxShadow: 1 }} />
        <Typography variant="caption">{statusLabel(status)}</Typography>
      </Stack>
    ))}
    <Stack direction="row" spacing={0.75} alignItems="center">
      <Box sx={{ width: 14, height: 14, borderRadius: "50%", border: 3, borderColor: "error.main" }} />
      <Typography variant="caption">Urgent</Typography>
    </Stack>
  </Stack>
);

const MapView = () => {
  const navigate = useNavigate();
  const categories = useCategories();
  const [issues, setIssues] = useState(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("unresolved");
  const [category, setCategory] = useState("");

  useEffect(() => {
    issuesAPI
      .map()
      .then((result) => {
        setIssues(result.issues);
        setTotal(result.total);
      })
      .catch((err) => setError(errorText(err, "Failed to load issues")));
  }, []);

  const shown = useMemo(
    () =>
      (issues || []).filter((issue) => {
        if (status === "unresolved" && issue.status === "Resolved") return false;
        if (STATUSES.includes(status) && issue.status !== status) return false;
        if (category && issue.category !== category) return false;
        return true;
      }),
    [issues, status, category]
  );

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" alignItems={{ md: "center" }} sx={{ mb: 2, gap: 2 }}>
        <Box>
          <Typography variant="h4" component="h1">Map</Typography>
          <Typography variant="body2" color="text.secondary" data-testid="map-count">
            {issues ? `Showing ${shown.length} of ${total} issues${total > issues.length ? ` (the map has the newest ${issues.length})` : ""}` : "Loading issues…"}
          </Typography>
        </Box>
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1.5, maxWidth: "100%" }} alignItems="center">
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => v && setStatus(v)} aria-label="Status" sx={{ bgcolor: "background.paper", maxWidth: "100%", overflowX: "auto" }}>
            <ToggleButton value="unresolved">Unresolved</ToggleButton>
            {STATUSES.map((s) => <ToggleButton key={s} value={s} sx={{ whiteSpace: "nowrap" }}>{statusLabel(s)}</ToggleButton>)}
            <ToggleButton value="all">All</ToggleButton>
          </ToggleButtonGroup>
          <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170, flexGrow: { xs: 1, md: 0 }, "& .MuiInputBase-root": { bgcolor: "background.paper" } }}>
            <MenuItem value="">All categories</MenuItem>
            {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.label}</MenuItem>)}
          </TextField>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!issues && !error ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}><CircularProgress /></Box>
      ) : (
        <>
          <IssueMap
            issues={shown}
            categories={categories}
            height="calc(100vh - 250px)"
            onOpen={(id) => navigate(`/issue/${id}`)}
          />
          <Box sx={{ mt: 1.5 }}><Legend /></Box>
        </>
      )}
    </Box>
  );
};

export default MapView;
