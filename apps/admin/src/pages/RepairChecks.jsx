import React, { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Chip, Link, MenuItem, Paper, Skeleton, Stack, Tab, TablePagination, Tabs, TextField, Typography,
} from "@mui/material";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { repairsAPI, errorText, thumbUrl } from "../api/api";
import { categoryLabel, formatDay, localDate, useCategories } from "../categories";
import { RESULTS, checkTitle, dueText, isDue, responsibleText } from "../repairs";
import ChecksIcon from "@mui/icons-material/FactCheckOutlined";
import EmptyState from "../components/EmptyState";
import RecordVisitDialog from "../components/RecordVisitDialog";

const TABS = [
  { id: "due", label: "Due", empty: "No visits are due. New ones appear 30 and 90 days after a repair." },
  { id: "upcoming", label: "Upcoming", empty: "Nothing planned. Visits are planned when an issue is resolved." },
  { id: "done", label: "Done", empty: "No visits recorded yet." },
];

const Photo = ({ url, alt }) =>
  url ? (
    <Box component="img" src={thumbUrl(url)} alt={alt} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
      sx={{ width: { xs: 84, sm: 112 }, height: { xs: 84, sm: 112 }, objectFit: "cover", borderRadius: 2, flexShrink: 0, bgcolor: "action.hover" }} />
  ) : null;

const CheckRow = ({ check, categories, onVisit }) => {
  const { issue } = check;
  const photo = check.photo_url || issue.resolved_photo_url || issue.photo_url;
  const reports = check.earlier_reports;
  return (
    <Paper component="li" variant="outlined" sx={{ p: 2, borderRadius: "14px" }} aria-label={issue.title}>
      <Stack direction="row" spacing={2}>
        <Photo url={photo} alt={check.photo_url ? "Photo of the visit" : "Photo of the place"} />
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 0.75 }}>
            {check.result ? (
              <Chip size="small" label={RESULTS[check.result]?.short || check.result} color={RESULTS[check.result]?.color} />
            ) : (
              <Chip size="small" label={checkTitle(check)} color={check.kind === "resident" ? "error" : isDue(check) ? "warning" : "default"} />
            )}
            <Chip size="small" variant="outlined" label={categoryLabel(categories, issue.category)} />
          </Stack>
          <Link component={RouterLink} to={`/issue/${issue.id}`} sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{issue.title}</Link>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{issue.address}</Typography>
          <Typography variant="body2" sx={{ mt: 0.75 }}>
            {check.result
              ? `${checkTitle(check)}, visited ${formatDay(localDate(new Date(check.checked_at)))} by ${check.checked_by?.name || "a removed account"}`
              : `${dueText(check)}. Repaired ${formatDay(localDate(new Date(issue.resolved_at)))}.`}
          </Typography>
          {check.note && <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{check.note}</Typography>}
          <Typography variant="body2" color="text.secondary">
            {[reports > 0 && `${reports} earlier ${reports === 1 ? "report" : "reports"} at this spot in the year before`,
              issue.responsible && `Responsible: ${responsibleText(issue.responsible)}`].filter(Boolean).join(". ")}
          </Typography>
          {!check.result && (
            <Stack direction="row" sx={{ mt: 1.5, flexWrap: "wrap", gap: 1 }}>
              <Button size="small" variant="contained" onClick={() => onVisit(check)}>Record visit</Button>
              <Button size="small" component="a" target="_blank" rel="noreferrer"
                href={`https://www.google.com/maps/dir/?api=1&destination=${issue.latitude},${issue.longitude}`}>
                Directions
              </Button>
            </Stack>
          )}
        </Box>
      </Stack>
    </Paper>
  );
};

/** "Did the repair hold?": where to look again, why, and what was found. */
const RepairChecks = () => {
  const categories = useCategories();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.id === params.get("tab")) || TABS[0];
  const category = params.get("category") || "";
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [visiting, setVisiting] = useState(null);

  const setParam = (name, value) => {
    setPage(0);
    setData(null);
    setSaved("");
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    }, { replace: true });
  };

  const load = useCallback(async (signal) => {
    try {
      const result = await repairsAPI.list(
        { state: tab.id, limit: pageSize, offset: page * pageSize, ...(category && { category }) },
        { signal }
      );
      setData(result);
      setError("");
    } catch (err) {
      if (!signal?.aborted) setError(errorText(err, "Could not load the repair checks"));
    }
  }, [tab.id, category, page, pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography variant="h4" component="h1">Repair checks</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Did the repair hold? Each one is looked at again after 30 and 90 days. If the damage is back, the issue opens again.
      </Typography>

      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} sx={{ mb: 2, gap: 1.5 }}>
        <Tabs value={tab.id} onChange={(_, value) => setParam("tab", value === "due" ? "" : value)} aria-label="Repair checks">
          {TABS.map((item) => <Tab key={item.id} value={item.id} label={item.label} />)}
        </Tabs>
        <TextField select size="small" label="Category" value={category} onChange={(e) => setParam("category", e.target.value)} sx={{ minWidth: 200 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">All categories</MenuItem>
          {categories.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
        </TextField>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {saved && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved("")}>{saved}</Alert>}

      <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gridTemplateColumns: { xs: "1fr", lg: "1fr 1fr" }, gap: 1.5 }}>
        {!data && !error && [0, 1, 2].map((key) => <Skeleton key={key} component="li" variant="rounded" height={144} sx={{ borderRadius: "14px" }} />)}
        {data?.checks.map((check) => <CheckRow key={check.id} check={check} categories={categories} onVisit={setVisiting} />)}
      </Box>
      {data?.total === 0 && (
        <EmptyState icon={ChecksIcon} title={category ? "Nothing here in this category" : "Nothing here"}>{category ? "Other categories may have some." : tab.empty}</EmptyState>
      )}
      {data?.total > 0 && (
        <TablePagination component="div" count={data.total} page={page} rowsPerPage={pageSize} rowsPerPageOptions={[20, 50, 100]}
          onPageChange={(_, next) => setPage(next)} onRowsPerPageChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} />
      )}

      {visiting && (
        <RecordVisitDialog check={visiting} issue={visiting.issue} onClose={() => setVisiting(null)}
          onSaved={(_, message) => {
            setVisiting(null);
            setSaved(message);
            // The last one of a page: show the page before it.
            if (data.checks.length === 1 && page > 0) setPage(page - 1);
            else load();
          }} />
      )}
    </Box>
  );
};

export default RepairChecks;
