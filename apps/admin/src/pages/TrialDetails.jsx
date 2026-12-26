import React, { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, Link, Paper, Stack,
  Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from "@mui/material";
import BackIcon from "@mui/icons-material/ArrowBack";
import { Link as RouterLink, useParams } from "react-router-dom";
import { errorText, thumbUrl, trialsAPI } from "../api/api";
import { categoryLabel, currentUser, formatDay, localDate, useCategories } from "../categories";
import { VISIT_RESULTS, count, mapsLink } from "../city";
import { saveFile } from "../files";
import VisitDialog from "../components/VisitDialog";

const day = (time) => formatDay(localDate(new Date(time)));
const LISTS = { ranked: "CivicFix's list", random: "By chance" };
// Only the report goes on paper: page 1 to sign, then the list of places.
const PRINT = `@media print {
  @page { size: A4; margin: 13mm; }
  body * { visibility: hidden; }
  #trial-report, #trial-report * { visibility: visible; }
  #trial-report { position: absolute; inset: 0 0 auto 0; border: 0; padding: 0; color: #000; background: #fff; }
  #trial-report .MuiTypography-root, #trial-report .MuiAlert-root { font-size: 10pt; line-height: 1.35; }
  #trial-report .MuiTypography-h5 { font-size: 15pt; }
  #trial-report .MuiTypography-h6 { font-size: 11.5pt; }
  #trial-report .MuiAlert-root { padding: 0 8px; margin: 6px 0; }
  #trial-report .MuiTable-root { margin-bottom: 8px; }
  #trial-report .MuiTableCell-root { padding: 2px 6px 2px 0; font-size: 9.5pt; line-height: 1.3; color: #000; }
  #trial-report .places .MuiTableCell-root { font-size: 8.5pt; }
  #trial-report tr { break-inside: avoid; }
  main, body, #root, #root > div { overflow: visible !important; height: auto !important; }
  .no-print { display: none !important; }
}`;

const SiteRow = ({ site, categories, running, onVisit }) => (
  <Paper component="li" variant="outlined" sx={{ p: 2, borderRadius: "14px" }} aria-label={`Place ${site.number}`}>
    <Stack direction="row" spacing={2} justifyContent="space-between">
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 0.5 }}>
          <Chip size="small" label={`Place ${site.number}`} />
          <Chip size="small" variant="outlined" label={categoryLabel(categories, site.category)} />
          {site.visit && <Chip size="small" label={VISIT_RESULTS[site.visit.result].short} color={VISIT_RESULTS[site.visit.result].color} />}
          {!site.visit && site.visited && <Chip size="small" label="Visited" />}
          {site.list && <Chip size="small" variant="outlined" color="primary" label={LISTS[site.list]} />}
        </Stack>
        <Typography sx={{ overflowWrap: "anywhere" }}>{[site.address, site.ward].filter(Boolean).join(", ") || `${site.latitude}, ${site.longitude}`}</Typography>
        <Typography variant="body2" color="text.secondary">
          Complaint {site.ref}{site.closed_on ? `, closed ${formatDay(site.closed_on)}` : `, reported ${formatDay(site.filed_on)}`}
          {site.visit ? `. ${day(site.visit.visited_at)}, ${site.visit.visited_by?.name || "removed account"}${site.visit.distance_m !== null ? `, ${site.visit.distance_m} m from the place` : ""}` : ""}
        </Typography>
        {site.visit?.note && <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{site.visit.note}</Typography>}
        {site.second_visit && <Typography variant="body2">Second engineer: {VISIT_RESULTS[site.second_visit.result].label}</Typography>}
        <Stack direction="row" sx={{ mt: 1, flexWrap: "wrap", gap: 1 }}>
          {running && !site.visited && <Button size="small" variant="contained" onClick={() => onVisit(site)}>Record visit</Button>}
          <Button size="small" component="a" href={mapsLink(site)} target="_blank" rel="noreferrer">{site.latitude === null ? "Search on the map" : "Directions"}</Button>
          {site.issue_id && <Button size="small" component={RouterLink} to={`/issue/${site.issue_id}`}>Open issue</Button>}
        </Stack>
      </Box>
      {site.visit?.photo_url && (
        <Link href={site.visit.photo_url} target="_blank" rel="noreferrer" sx={{ flexShrink: 0 }}>
          <Box component="img" src={thumbUrl(site.visit.photo_url)} alt={`Photo of place ${site.number}`} loading="lazy" sx={{ width: 84, height: 84, objectFit: "cover", borderRadius: 2, display: "block" }} />
        </Link>
      )}
    </Stack>
  </Paper>
);

const Log = ({ trial, running, onDay, onFault, onFix }) => {
  const [form, setForm] = useState({ day: localDate(), used: true, note: "" });
  const [fault, setFault] = useState({ day: localDate(), what: "", day_lost: false });
  const [fixing, setFixing] = useState({});
  const limits = { min: trial.starts_on, max: localDate() };
  return (
    <Stack spacing={2}>
      <Paper variant="outlined" component="section" aria-label="Daily log" sx={{ p: 2, borderRadius: "14px" }}>
        <Typography variant="h6">Daily log</Typography>
        <Typography variant="body2" color="text.secondary">A day with a visit is entered by itself.</Typography>
        {running && (
          <Stack component="form" direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ my: 1.5 }} onSubmit={(e) => { e.preventDefault(); onDay(form).then((ok) => ok && setForm({ ...form, note: "" })); }}>
            <TextField size="small" type="date" label="Day" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: limits }} />
            <FormControlLabel control={<Checkbox checked={form.used} onChange={(e) => setForm({ ...form, used: e.target.checked })} />} label="CivicFix was used" sx={{ flexShrink: 0 }} />
            <TextField size="small" label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
            <Button type="submit" variant="outlined">Save</Button>
          </Stack>
        )}
        {trial.days.map((entry) => <Typography variant="body2" key={entry.day}>{formatDay(entry.day)}: {entry.used ? "used" : "not used"}{entry.note ? `. ${entry.note}` : ""}</Typography>)}
        {!trial.days.length && <Typography variant="body2">No day yet.</Typography>}
      </Paper>
      <Paper variant="outlined" component="section" aria-label="Faults" sx={{ p: 2, borderRadius: "14px" }}>
        <Typography variant="h6">Faults</Typography>
        <Typography variant="body2" color="text.secondary">Write down everything that did not work, also small things. A trial that hides faults proves nothing.</Typography>
        {running && (
          <Stack component="form" spacing={1.5} sx={{ my: 1.5 }} onSubmit={(e) => { e.preventDefault(); onFault(fault).then((ok) => ok && setFault({ ...fault, what: "", day_lost: false })); }}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField size="small" type="date" label="Day" value={fault.day} onChange={(e) => setFault({ ...fault, day: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: limits }} />
              <TextField size="small" label="What happened" value={fault.what} onChange={(e) => setFault({ ...fault, what: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
            </Stack>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: "wrap" }}>
              <FormControlLabel control={<Checkbox checked={fault.day_lost} onChange={(e) => setFault({ ...fault, day_lost: e.target.checked })} />} label="A working day was lost" />
              <Button type="submit" variant="outlined" disabled={fault.what.trim().length < 3}>Add fault</Button>
            </Stack>
          </Stack>
        )}
        {trial.faults.map((entry) => (
          <Box key={entry.id} sx={{ mb: 1 }}>
            <Typography variant="body2">{formatDay(entry.day)}: {entry.what}{entry.day_lost ? " (a working day was lost)" : ""}. {entry.fixed ? `Solved: ${entry.fixed}` : "Not solved yet."}</Typography>
            {running && !entry.fixed && (
              <Stack component="form" direction="row" spacing={1} sx={{ mt: 0.5 }} onSubmit={(e) => { e.preventDefault(); onFix(entry, fixing[entry.id]); }}>
                <TextField size="small" label="How it was solved" value={fixing[entry.id] || ""} onChange={(e) => setFixing({ ...fixing, [entry.id]: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
                <Button type="submit" size="small" disabled={!(fixing[entry.id] || "").trim()}>Save</Button>
              </Stack>
            )}
          </Box>
        ))}
        {!trial.faults.length && <Typography variant="body2">No fault written down.</Typography>}
      </Paper>
    </Stack>
  );
};

/** The report to print and sign. Everything in it can be checked in the lists. */
const Report = ({ trial, categories }) => {
  const { outcome } = trial;
  const { ranked, random, more_per_100: more, by_chance: chance } = outcome.lists;
  return (
    <Paper id="trial-report" variant="outlined" sx={{ p: { xs: 2, md: 4 }, borderRadius: "14px" }}>
      <style>{PRINT}</style>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
        <Box>
          <Typography variant="h5" component="h2">Report: {trial.name}</Typography>
          <Typography color="text.secondary">
            {formatDay(trial.starts_on)} to {day(trial.finished_at)}, {trial.wards.length ? trial.wards.join(", ") : "all wards"}, {trial.category ? categoryLabel(categories, trial.category).toLowerCase() : "roads, drains and streetlights"}
          </Typography>
        </Box>
        <Button className="no-print" variant="outlined" onClick={() => window.print()} sx={{ flexShrink: 0 }}>Print or save as PDF</Button>
      </Stack>

      <Alert severity={outcome.passed ? "success" : "warning"} sx={{ my: 2 }}>{outcome.passed ? "All pass marks were reached." : "Not all pass marks were reached."}</Alert>
      {trial.finish_reason && <Typography sx={{ mb: 2 }}>Ended early: {trial.finish_reason}</Typography>}

      <Typography variant="h6">Pass marks</Typography>
      <Table size="small" aria-label="Pass marks" sx={{ mb: 3 }}>
        <TableHead><TableRow><TableCell>What</TableCell><TableCell align="right">Needed</TableCell><TableCell align="right">Reached</TableCell><TableCell>Result</TableCell></TableRow></TableHead>
        <TableBody>
          {outcome.marks.map((mark) => (
            <TableRow key={mark.id}>
              <TableCell>{mark.text}</TableCell>
              <TableCell align="right">{mark.most ? "none" : `${mark.needed}${mark.of !== null ? ` of ${mark.of}` : ""}`}</TableCell>
              <TableCell align="right">{mark.reached}</TableCell>
              <TableCell sx={{ fontWeight: 700 }}>{mark.passed ? "Passed" : "Not passed"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Typography variant="h6">Failed repairs found</Typography>
      <Table size="small" aria-label="Failed repairs found" sx={{ mb: 1 }}>
        <TableHead><TableRow><TableCell>Places</TableCell><TableCell align="right">Judged</TableCell><TableCell align="right">Damage found</TableCell><TableCell align="right">Per 100 visits</TableCell></TableRow></TableHead>
        <TableBody>
          {[["ranked", ranked], ["random", random]].map(([id, list]) => (
            <TableRow key={id}><TableCell>{LISTS[id]}</TableCell><TableCell align="right">{list.judged}</TableCell><TableCell align="right">{list.failed}</TableCell><TableCell align="right">{list.per_100 ?? "—"}</TableCell></TableRow>
          ))}
        </TableBody>
      </Table>
      <Typography sx={{ mb: 3 }}>
        {more === null ? "The lists can't be compared: one of them has no judged place." : more > 0
          ? `CivicFix's list found ${more} more failed repairs per 100 visits than chance. ${chance < 0.05 ? `Luck alone gives such a difference in only ${chance < 0.01 ? "less than 1" : Math.round(chance * 100)} of 100 trials.` : `Luck alone gives such a difference in about ${Math.round(chance * 100)} of 100 trials, so this trial is too small to prove it.`}`
          : "CivicFix's list did not find more failed repairs than chance."}
      </Typography>

      <Typography variant="h6">Visits</Typography>
      <Typography>{outcome.visited} of {outcome.sites} places visited: {Object.entries(outcome.results).map(([id, n]) => `${VISIT_RESULTS[id].label.toLowerCase()} ${n}`).join(", ")}.</Typography>
      <Typography sx={{ mb: 2 }}>Second engineer: {outcome.second.visited} of {outcome.second.planned} places repeated, {outcome.second.agree} of {outcome.second.judged} with the same answer.</Typography>

      <Typography variant="h6">Days and faults</Typography>
      <Typography>{trial.days.length ? trial.days.map((entry) => `${formatDay(entry.day)}${entry.used ? "" : " (not used)"}`).join(", ") : "No day logged"}.</Typography>
      {trial.faults.length ? trial.faults.map((fault) => <Typography key={fault.id}>{formatDay(fault.day)}: {fault.what}{fault.day_lost ? " (day lost)" : ""}. {fault.fixed ? `Solved: ${fault.fixed}` : "Not solved."}</Typography>) : <Typography>No fault written down.</Typography>}

      <Typography variant="h6" sx={{ mt: 2 }}>The seal</Typography>
      <Typography variant="body2">
        Both lists were fixed on {day(trial.created_at)}. This sum (SHA-256) of the sealed list was shown from that day on. Work it out again from the sealed list to see that nothing was changed.
      </Typography>
      <Typography component="code" sx={{ display: "block", fontFamily: "ui-monospace, monospace", fontSize: 13, overflowWrap: "anywhere", my: 1 }}>{trial.seal}</Typography>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 3, mt: 6 }}>
        {[["Engineer", trial.engineer?.name], ["Second engineer", trial.second_engineer?.name], ["For the office", null]].map(([role, name]) => (
          <Box key={role} sx={{ borderTop: 1, pt: 0.5 }}>
            <Typography variant="body2">{role}{name ? `: ${name}` : ""}</Typography>
            <Typography variant="caption">Signature and date</Typography>
          </Box>
        ))}
      </Box>

      <Typography variant="h6" sx={{ mt: 5, breakBefore: "page" }}>All places</Typography>
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small" aria-label="All places" className="places">
          <TableHead><TableRow><TableCell>#</TableCell><TableCell>Complaint</TableCell><TableCell>Place</TableCell><TableCell>From</TableCell><TableCell>Found</TableCell><TableCell>On</TableCell><TableCell>Second</TableCell><TableCell>Proof</TableCell></TableRow></TableHead>
          <TableBody>
            {trial.sites.map((site) => (
              <TableRow key={site.number}>
                <TableCell>{site.number}</TableCell>
                <TableCell>{site.ref}</TableCell>
                <TableCell>{[site.address, site.ward].filter(Boolean).join(", ")}</TableCell>
                <TableCell>{LISTS[site.list]}</TableCell>
                <TableCell>{site.visit ? VISIT_RESULTS[site.visit.result].short : "Not visited"}</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>{site.visit ? day(site.visit.visited_at) : "—"}</TableCell>
                <TableCell>{site.second_visit ? VISIT_RESULTS[site.second_visit.result].short : "—"}</TableCell>
                <TableCell>{site.visit ? [site.visit.photo_url ? "photo" : null, site.visit.photo_no, site.visit.latitude !== null ? "position" : null].filter(Boolean).join(", ") || "neither" : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Paper>
  );
};

const FinishDialog = ({ open: left, onClose, onFinish }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="finish-title">
      <DialogTitle id="finish-title">Finish the trial?</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>This opens the seal and shows which places came from which list. Nothing can be added or changed afterwards.</Typography>
          {left > 0 && (
            <>
              <Alert severity="warning">{count(left, "place has", "places have")} not been visited.</Alert>
              <TextField label="Why does it end early?" value={reason} onChange={(e) => setReason(e.target.value)} helperText="It is printed in the report." slotProps={{ htmlInput: { maxLength: 500 } }} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose}>Not yet</Button>
        <Button variant="contained" disabled={busy || (left > 0 && !reason.trim())} onClick={async () => { setBusy(true); if (!(await onFinish(reason.trim()))) setBusy(false); }}>Finish and open the seal</Button>
      </DialogActions>
    </Dialog>
  );
};

const TrialDetails = () => {
  const { id } = useParams();
  const categories = useCategories();
  const [trial, setTrial] = useState(null);
  const [tab, setTab] = useState(null);
  const [visiting, setVisiting] = useState(null);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const isAdmin = currentUser()?.role === "admin";

  useEffect(() => {
    trialsAPI.get(id).then(setTrial).catch((err) => setError(errorText(err, "Could not open this trial")));
  }, [id]);
  /** Runs a change; true when it worked. */
  const change = useCallback(async (work, message) => {
    try {
      setTrial(await work());
      setError("");
      setSaved(message);
      return true;
    } catch (err) {
      setSaved("");
      setError(errorText(err, "Could not save this"));
      return false;
    }
  }, []);

  const running = trial?.status === "running";
  const shown = tab || (running ? "places" : "report");
  const isSecond = trial?.second_engineer?.id === currentUser()?.id;
  const done = trial ? trial.sites.filter((site) => site.visited).length : 0;
  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Button component={RouterLink} to="/trials" startIcon={<BackIcon />} sx={{ mb: 1 }}>All trials</Button>
      {!trial && !error && <Stack alignItems="center" sx={{ mt: 4 }}><CircularProgress /></Stack>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {saved && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved("")}>{saved}</Alert>}
      {trial && (
        <>
          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" spacing={1.5}>
            <Box>
              <Typography variant="h4" component="h1">{trial.name}</Typography>
              <Typography color="text.secondary">
                From {formatDay(trial.starts_on)}, {trial.working_days} working days. Engineer: {trial.engineer?.name || "any staff member"}. Second engineer: {trial.second_engineer?.name || "nobody"}.
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
              {running && isAdmin && <Button variant="outlined" onClick={() => setFinishing(true)}>Finish the trial</Button>}
              {!running && <Button onClick={() => saveFile(trial.sealed, "sealed-list.txt")}>Download the sealed list</Button>}
            </Stack>
          </Stack>
          {running && (
            <Paper variant="outlined" sx={{ p: 2, borderRadius: "14px", my: 2 }}>
              <Typography sx={{ fontWeight: 600 }}>{isSecond ? `${done} of ${trial.sites.length} of your places visited` : `${trial.progress.visited} of ${trial.progress.sites} places visited`}</Typography>
              <LinearProgress variant="determinate" value={isSecond ? (100 * done) / Math.max(1, trial.sites.length) : (100 * trial.progress.visited) / trial.progress.sites} sx={{ my: 1, height: 8, borderRadius: 4 }} aria-label="Places visited" />
              <Typography variant="body2" color="text.secondary">
                {trial.progress.second_visited} of {trial.progress.second_planned} repeated by the second engineer. Which places come from CivicFix&apos;s list is sealed until the trial is finished.
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>Seal: {trial.seal}</Typography>
            </Paper>
          )}
          <Tabs value={shown} onChange={(_, value) => setTab(value)} sx={{ my: 2, borderBottom: 1, borderColor: "divider" }}>
            {!running && <Tab value="report" label="Report" />}
            <Tab value="places" label={isSecond && running ? "Your places" : "Places"} />
            <Tab value="log" label="Days and faults" />
          </Tabs>
          {shown === "report" && <Report trial={trial} categories={categories} />}
          {shown === "places" && (
            <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Places">
              {[...trial.sites].sort((a, b) => a.visited - b.visited || a.number - b.number).map((site) => <SiteRow key={site.number} site={site} categories={categories} running={running} onVisit={setVisiting} />)}
            </Stack>
          )}
          {shown === "log" && (
            <Log trial={trial} running={running}
              onDay={(entry) => change(() => trialsAPI.day(id, { ...entry, note: entry.note.trim() || null }), "Day saved.")}
              onFault={(fault) => change(() => trialsAPI.fault(id, { ...fault, what: fault.what.trim() }), "Fault written down.")}
              onFix={(fault, fixed) => change(() => trialsAPI.fixFault(id, fault.id, { fixed: fixed.trim(), day_lost: fault.day_lost }), "Saved.")} />
          )}
        </>
      )}
      {visiting && (
        <VisitDialog
          title={`Visit to place ${visiting.number}`} subtitle={[categoryLabel(categories, visiting.category), visiting.address].filter(Boolean).join(" · ")}
          results={VISIT_RESULTS} askPhotoNumber noteHelp="Write only what you see."
          hintFor={(result) => result && "Use your position and add a photo: only then the visit counts as clear."}
          onClose={() => setVisiting(null)}
          onSave={async (seen) => { setTrial(await trialsAPI.visit(id, visiting.number, seen)); setVisiting(null); setSaved(`Visit to place ${visiting.number} recorded.`); setError(""); }}
        />
      )}
      {finishing && (
        <FinishDialog open={trial.progress.sites - trial.progress.visited} onClose={() => setFinishing(false)}
          onFinish={async (reason) => { const ok = await change(() => trialsAPI.finish(id, reason), "The trial is finished and the seal is open."); if (ok) { setTab("report"); } setFinishing(false); return ok; }} />
      )}
    </Box>
  );
};

export default TrialDetails;
