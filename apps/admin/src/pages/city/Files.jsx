import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Chip, LinearProgress, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import UploadIcon from "@mui/icons-material/CloudUpload";
import { cityAPI, errorText } from "../../api/api";
import { count, number } from "../../city";
import { saveFile } from "../../files";

const KINDS = [
  { id: "complaints", label: "Complaints", needs: "Columns: complaint number, category, date, status, and a ward, address or position. Better with a closing date, a closing note and a position." },
  { id: "works", label: "Contractor works", needs: "Columns: job code, contractor, date of completion. Better with a position and the end of the liability (or the years)." },
  { id: "answers", label: "Residents' answers from the helpline", needs: "Columns: complaint number, is it fixed (yes or no), date of the call. The helpline asks; CivicFix never learns who answered." },
  { id: "school", kind: "places", label: "Schools", needs: "Columns: name, latitude, longitude." },
  { id: "hospital", kind: "places", label: "Hospitals", needs: "Columns: name, latitude, longitude." },
  { id: "bus_stop", kind: "places", label: "Bus stops", needs: "Columns: name, latitude, longitude." },
  { id: "rain", label: "Rain", needs: "Columns: date, rain in mm." },
];
const NAMES = { complaints: "Complaints", works: "Contractor works", answers: "Residents' answers", places: "Places", rain: "Rain" };
const STATUS = { waiting: { label: "Waiting" }, running: { label: "Reading", color: "info" }, done: { label: "Done", color: "success" }, failed: { label: "Not read", color: "error" }, removed: { label: "Taken back" } };
const CAN_GO = ["complaints", "works", "places"];

const ImportRow = ({ job, isAdmin, onRemoved }) => {
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    try {
      setBusy(true);
      const { removed, kept } = await cityAPI.removeImport(job.id);
      onRemoved(`${count(removed, "row")} of ${job.filename} removed.${kept ? ` ${count(kept, "row")} stay, because somebody has worked on them.` : ""}`);
    } catch (err) {
      setProblem(errorText(err, "Could not take the file back"));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  const download = async () => {
    try {
      saveFile(await cityAPI.refusedRows(job.id), `refused-rows-${job.filename.replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "-")}.csv`);
    } catch (err) {
      setProblem(errorText(err, "Could not download the rows"));
    }
  };
  const facts = [
    job.added > 0 && `${number.format(job.added)} new`, job.updated > 0 && `${number.format(job.updated)} changed`, job.unchanged > 0 && `${number.format(job.unchanged)} as before`,
    job.skipped > 0 && `${number.format(job.skipped)} about other things`, job.refused > 0 && `${number.format(job.refused)} refused`,
  ].filter(Boolean);
  return (
    <Paper component="li" variant="outlined" sx={{ p: 2, borderRadius: "14px" }} aria-label={job.filename}>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, alignItems: "center" }}>
        <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{job.filename}</Typography>
        <Chip size="small" variant="outlined" label={NAMES[job.kind]} />
        <Chip size="small" label={STATUS[job.status].label} color={STATUS[job.status].color} />
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {new Date(job.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}{job.creator ? ` by ${job.creator.name}` : ""}. {count(job.rows_read, "row")} read{facts.length ? `: ${facts.join(", ")}` : ""}.
      </Typography>
      {job.status === "running" && <LinearProgress sx={{ mt: 1, borderRadius: 1 }} />}
      {job.error && <Alert severity="error" sx={{ mt: 1 }}>{job.error}</Alert>}
      {job.refused > 0 && (
        <Box sx={{ mt: 1 }}>
          {Object.entries(job.refused_reasons).sort((a, b) => b[1] - a[1]).map(([reason, n]) => <Typography variant="body2" key={reason}>{reason}: {number.format(n)}</Typography>)}
          {job.has_refused_rows && <Button size="small" onClick={download}>Download the refused rows</Button>}
        </Box>
      )}
      {job.columns_ignored.length > 0 && <Typography variant="caption" color="text.secondary" component="p">Columns not read: {job.columns_ignored.join(", ")}</Typography>}
      {isAdmin && ["done", "failed"].includes(job.status) && job.added + job.updated > 0 && CAN_GO.includes(job.kind) && !asking && <Button size="small" color="error" onClick={() => setAsking(true)}>Take this file back</Button>}
      {asking && (
        <Alert severity="warning" sx={{ mt: 1 }} action={<Button color="inherit" size="small" onClick={() => setAsking(false)} disabled={busy}>Keep it</Button>}>
          Its rows are deleted, also those an earlier file had before. What somebody has visited, decided or passed on stays.{" "}
          <Button color="error" size="small" onClick={remove} disabled={busy}>{busy ? "Deleting" : "Delete the rows"}</Button>
        </Alert>
      )}
      {problem && <Alert severity="error" sx={{ mt: 1 }}>{problem}</Alert>}
    </Paper>
  );
};

/** Files from the city. Wrong rows are refused and listed; names and phone numbers are not kept. */
const Files = ({ isAdmin, refresh }) => {
  const [chosen, setChosen] = useState("complaints");
  const [jobs, setJobs] = useState(null);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const input = useRef(null);
  const kind = KINDS.find((item) => item.id === chosen);

  const load = useCallback(() => cityAPI.imports().then(setJobs).catch((err) => setError(errorText(err, "Could not load the files"))), []);
  useEffect(() => { load(); }, [load]);
  const busy = jobs?.some((job) => ["waiting", "running"].includes(job.status));
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(load, 2000);
    return () => { clearInterval(timer); refresh(); };
  }, [busy, load, refresh]);

  const upload = async (file) => {
    try {
      setSent(0);
      setError("");
      setDone("");
      await cityAPI.upload({ kind: kind.kind || kind.id, placeKind: kind.kind ? kind.id : null, file, onProgress: setSent });
      await load();
    } catch (err) {
      setError(errorText(err, "Could not send the file"));
    } finally {
      setSent(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <Stack spacing={2}>
      {isAdmin ? (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: "14px" }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
            <TextField select size="small" label="What is in the file" value={chosen} onChange={(e) => setChosen(e.target.value)} sx={{ minWidth: 200 }}>
              {KINDS.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
            </TextField>
            <Button variant="contained" component="label" startIcon={<UploadIcon />} disabled={sent !== null}>
              {sent === null ? "Choose a CSV file" : `Sending ${Math.round(sent * 100)}%`}
              <input ref={input} type="file" hidden accept=".csv,.gz,.txt,text/csv" aria-label="City file" onChange={(e) => e.target.files[0] && upload(e.target.files[0])} />
            </Button>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>{kind.needs}</Typography>
          <Typography variant="body2" color="text.secondary">The first line must name the columns. Rows with a wrong date or place are refused and listed. Names, phone numbers and other columns are not kept.</Typography>
        </Paper>
      ) : <Alert severity="info">Admins add the city&apos;s files here.</Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {done && <Alert severity="success">{done}</Alert>}
      {jobs?.length === 0 && <Typography color="text.secondary">No files yet.</Typography>}
      <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Files">
        {jobs?.map((job) => <ImportRow key={job.id} job={job} isAdmin={isAdmin} onRemoved={(message) => { setDone(message); load(); refresh(); }} />)}
      </Stack>
    </Stack>
  );
};

export default Files;
