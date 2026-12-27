import React, { useEffect, useState } from "react";
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Paper, Skeleton, Stack, TextField, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import TrialIcon from "@mui/icons-material/BalanceOutlined";
import EmptyState from "../components/EmptyState";
import { cityAPI, errorText, issuesAPI, trialsAPI } from "../api/api";
import { currentUser, formatDay, localDate, useCategories } from "../categories";

const Number_ = ({ label, value, onChange, min, max, helperText }) => (
  <TextField type="number" size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} helperText={helperText} fullWidth slotProps={{ htmlInput: { min, max } }} />
);

const StartDialog = ({ onClose }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const categories = useCategories();
  const [wards, setWards] = useState([]);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState({ name: "", wards: [], category: "", starts_on: localDate(), working_days: "10", ranked_sites: "30", random_sites: "30", second_sites: "12", engineer_id: "", second_engineer_id: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (name) => (value) => setForm((current) => ({ ...current, [name]: value }));
  useEffect(() => {
    cityAPI.summary().then((data) => setWards(data.wards)).catch(() => {});
    issuesAPI.assignees().then(setPeople).catch(() => {});
  }, []);
  const start = async () => {
    try {
      setBusy(true);
      const trial = await trialsAPI.start({
        name: form.name.trim(), wards: form.wards, category: form.category || null, starts_on: form.starts_on,
        working_days: Number(form.working_days), ranked_sites: Number(form.ranked_sites), random_sites: Number(form.random_sites), second_sites: Number(form.second_sites),
        engineer_id: form.engineer_id || null, second_engineer_id: form.second_engineer_id || null,
      });
      navigate(`/trials/${trial.id}`);
    } catch (err) {
      setError(errorText(err, "Could not start the trial"));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="start-title">
      <DialogTitle id="start-title">Start a ward trial</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            CivicFix draws the places: some from the top of its list, some by chance, all closed at least 90 days ago. They are mixed and sealed. Nobody is told which is which until the trial is finished.
          </Typography>
          <TextField label="Name" placeholder="e.g. Bellandur, January 2027" value={form.name} onChange={(e) => set("name")(e.target.value)} fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <Autocomplete multiple options={wards} value={form.wards} onChange={(_, value) => set("wards")(value)} renderInput={(params) => <TextField {...params} label="Wards" helperText="Empty: all wards" />} />
          <TextField select label="Kind" value={form.category} onChange={(e) => set("category")(e.target.value)} fullWidth>
            <MenuItem value="">Roads, drains and streetlights</MenuItem>
            {categories.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
          </TextField>
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
            <Number_ label="From the list" value={form.ranked_sites} onChange={set("ranked_sites")} min={1} max={300} />
            <Number_ label="By chance" value={form.random_sites} onChange={set("random_sites")} min={1} max={300} />
            <Number_ label="Visited twice" value={form.second_sites} onChange={set("second_sites")} min={0} max={100} />
            <Number_ label="Working days" value={form.working_days} onChange={set("working_days")} min={1} max={60} />
          </Box>
          <TextField label="Starts on" type="date" value={form.starts_on} onChange={(e) => set("starts_on")(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField select label="Engineer" value={form.engineer_id} onChange={(e) => set("engineer_id")(e.target.value)} helperText="Visits all places. Nobody chosen: any staff member can.">
            <MenuItem value="">Any staff member</MenuItem>
            {people.map((person) => <MenuItem key={person.id} value={person.id}>{person.name}</MenuItem>)}
          </TextField>
          <TextField select label="Second engineer" value={form.second_engineer_id} onChange={(e) => set("second_engineer_id")(e.target.value)} helperText="Repeats some visits without seeing the first answer.">
            <MenuItem value="">Nobody</MenuItem>
            {people.filter((person) => person.id !== form.engineer_id).map((person) => <MenuItem key={person.id} value={person.id}>{person.name}</MenuItem>)}
          </TextField>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={start} disabled={busy || form.name.trim().length < 3}>{busy ? <CircularProgress size={20} /> : "Draw the places and start"}</Button>
      </DialogActions>
    </Dialog>
  );
};

/** Fair trials in a ward: does the list find more failed repairs than chance? */
const Trials = () => {
  const [trials, setTrials] = useState(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const isAdmin = currentUser()?.role === "admin";
  useEffect(() => { trialsAPI.list().then(setTrials).catch((err) => setError(errorText(err, "Could not load the trials"))); }, []);
  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={1.5} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h4" component="h1">Ward trials</Typography>
          <Typography color="text.secondary">A fair test on the street: places from CivicFix&apos;s list against places picked by chance.</Typography>
        </Box>
        {isAdmin && <Button variant="contained" onClick={() => setStarting(true)} sx={{ flexShrink: 0 }}>Start a trial</Button>}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!trials && !error && <Skeleton variant="rounded" height={120} />}
      {trials?.length === 0 && (
        <EmptyState icon={TrialIcon} title="No trial yet" steps={[
          { title: "Draw the places", text: "Some from the top of CivicFix's list, some by chance. They are mixed and sealed." },
          { title: "Visit them", text: "The engineer isn't told which is which, and records what is there." },
          { title: "Open the seal", text: "The report says whether the list found more failed repairs than chance." },
        ]}>
          {isAdmin ? "A trial shows whether CivicFix points at the right places. It needs the city's file of complaints first (City records)." : "A trial shows whether CivicFix points at the right places. An admin starts it."}
        </EmptyState>
      )}
      <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Trials">
        {trials?.map((trial) => (
          <Paper component="li" key={trial.id} variant="outlined" sx={{ p: 2, borderRadius: "14px" }}>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, alignItems: "center" }}>
              <Link component={RouterLink} to={`/trials/${trial.id}`} sx={{ fontWeight: 600 }}>{trial.name}</Link>
              <Chip size="small" label={trial.status === "finished" ? "Finished" : "Running"} color={trial.status === "finished" ? "success" : "info"} />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              From {formatDay(trial.starts_on)}, {trial.working_days} working days, {trial.ranked_sites + trial.random_sites} places in {trial.wards.length ? trial.wards.join(", ") : "all wards"}
            </Typography>
          </Paper>
        ))}
      </Stack>
      {starting && <StartDialog onClose={() => setStarting(false)} />}
    </Box>
  );
};

export default Trials;
