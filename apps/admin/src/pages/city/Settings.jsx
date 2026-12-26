import React, { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { cityAPI, errorText } from "../../api/api";
import { formatDay, localDate } from "../../categories";
import { READINGS, count, number, percent } from "../../city";
import MarkedNote from "../../components/MarkedNote";

const Section = ({ title, children }) => (
  <Paper component="section" aria-label={title} variant="outlined" sx={{ p: 2.5, borderRadius: "14px" }}>
    <Typography variant="h6" gutterBottom>{title}</Typography>
    <Stack spacing={1.5}>{children}</Stack>
  </Paper>
);

const Rules = ({ isAdmin, refresh }) => {
  const [rules, setRules] = useState(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [answer, setAnswer] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const show = (data) => { setRules(data); setText(data.text); };
  useEffect(() => { cityAPI.rules().then(show).catch((err) => setMessage({ severity: "error", text: errorText(err, "Could not load the rules") })); }, []);
  const changed = rules && text !== rules.text;

  const run = async (work) => {
    try {
      setBusy(true);
      setMessage(null);
      await work();
    } catch (err) {
      setMessage({ severity: "error", text: errorText(err, "This did not work") });
    } finally {
      setBusy(false);
    }
  };
  const save = (value) => run(async () => {
    show(await cityAPI.saveRules(value));
    setMessage({ severity: "success", text: "Saved. All closing notes are being read again; this can take a minute." });
    setTimeout(refresh, 5000);
  });

  return (
    <Section title="How closing notes are read">
      <Typography variant="body2" color="text.secondary">
        Plain rules in English and Kannada, no AI model. Try a note first; the words that decide are marked.
      </Typography>
      <Stack component="form" direction={{ xs: "column", sm: "row" }} spacing={1.5} onSubmit={(e) => { e.preventDefault(); run(async () => setAnswer({ note, ...(await cityAPI.tryNote(note, changed ? text : null)) })); }}>
        <TextField size="small" label="Try a closing note" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 4000 } }} />
        <Button type="submit" variant="outlined" disabled={busy || !note.trim()} sx={{ flexShrink: 0 }}>Read it</Button>
      </Stack>
      {answer && (
        <Alert severity={answer.reading === "done" ? "success" : "warning"} icon={false} role="status">
          <strong>{READINGS[answer.reading]}{answer.agency ? `: ${answer.agency}` : ""}.</strong> <MarkedNote note={answer.note} marks={answer.marks} />
        </Alert>
      )}
      {message && <Alert severity={message.severity}>{message.text}</Alert>}
      <TextField label="Rules" value={text} onChange={(e) => setText(e.target.value)} multiline minRows={8} maxRows={20} fullWidth disabled={!isAdmin || !rules}
        slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: "ui-monospace, monospace", fontSize: 13 } } }}
        helperText={isAdmin ? "One phrase per line under its heading." : "Admins can change them."} />
      {isAdmin && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
          <Button variant="contained" onClick={() => save(text)} disabled={busy || !changed || !text.trim()}>{busy ? <CircularProgress size={20} /> : "Save the rules"}</Button>
          {changed && <Button onClick={() => setText(rules.text)}>Undo my changes</Button>}
          {rules?.own && <Button onClick={() => save("")} disabled={busy}>Back to the first version</Button>}
        </Stack>
      )}
    </Section>
  );
};

const Rain = ({ refresh }) => {
  const [data, setData] = useState(null);
  const [day, setDay] = useState(localDate());
  const [mm, setMm] = useState("");
  const [message, setMessage] = useState(null);
  const load = useCallback(() => cityAPI.rain().then(setData).catch((err) => setMessage({ severity: "error", text: errorText(err, "Could not load the rain") })), []);
  useEffect(() => { load(); }, [load]);
  const add = async (event) => {
    event.preventDefault();
    try {
      const saved = await cityAPI.addRain(day, Number(mm));
      const listed = saved.listed ? ` ${count(saved.listed, "closed complaint")} on the list to check because of heavy rain.` : "";
      setMessage({
        severity: "success",
        text: saved.mm < data.heavy_from_mm ? "Saved. Not enough rain to plan visits." : `Saved. ${saved.planned ? `${count(saved.planned, "visit")} planned to repaired roads and drains.` : "No repair needs another visit because of it."}${listed}`,
      });
      setMm("");
      load();
      refresh();
    } catch (err) {
      setMessage({ severity: "error", text: errorText(err, "Could not save the rain") });
    }
  };
  const places = data?.places || {};
  return (
    <Section title="Rain and places">
      <Typography variant="body2" color="text.secondary">
        After a day with {data?.heavy_from_mm ?? 15} mm or more, a visit is planned to every road and drain repaired in the last year.
        {data?.automatic ? " The rain is read from a weather service every day; what you enter counts more." : ""}
      </Typography>
      <Stack component="form" direction="row" sx={{ flexWrap: "wrap", gap: 1.5 }} onSubmit={add}>
        <TextField size="small" type="date" label="Day" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: localDate() } }} />
        <TextField size="small" type="number" label="Rain in mm" value={mm} onChange={(e) => setMm(e.target.value)} sx={{ width: 130 }} slotProps={{ htmlInput: { min: 0, max: 1000, step: "any" } }} />
        <Button type="submit" variant="contained" disabled={!day || mm === ""}>Save</Button>
      </Stack>
      {message && <Alert severity={message.severity}>{message.text}</Alert>}
      {data?.days.length > 0 && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }} aria-label="Days of rain">
          {data.days.slice(0, 12).map((item) => <Chip key={item.day} size="small" label={`${formatDay(item.day)}: ${Math.round(item.mm)} mm`} color={item.mm >= data.heavy_from_mm ? "info" : "default"} />)}
        </Stack>
      )}
      <Typography variant="body2">
        Known places that make an issue more urgent: {number.format(places.school || 0)} schools, {number.format(places.hospital || 0)} hospitals, {number.format(places.bus_stop || 0)} bus stops. Contractor works: {number.format(data?.works || 0)}. Add more under Files.
      </Typography>
    </Section>
  );
};

const Prediction = ({ isAdmin, refresh }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(() => cityAPI.risk().then((result) => { setData(result); setError(""); }).catch((err) => setError(errorText(err, "Could not load the prediction"))), []);
  useEffect(() => { load(); }, [load]);
  const running = data?.job?.status === "running";
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(load, 3000);
    return () => { clearInterval(timer); refresh(); };
  }, [running, load, refresh]);
  const learn = async () => {
    try {
      await cityAPI.learn();
      setData((current) => ({ ...current, job: { status: "running" } }));
    } catch (err) {
      setError(errorText(err, "Could not start"));
    }
  };
  const model = data?.model;
  const metrics = model?.metrics;
  return (
    <Section title="Which repairs are likely to come back">
      {error && <Alert severity="error">{error}</Alert>}
      {data && !data.available && <Alert severity="info">The helper service is not set up on this server, so repairs are not scored. Everything else works.</Alert>}
      {model?.paused_at && <Alert severity="warning">{model.paused_reason} Since {formatDay(localDate(new Date(model.paused_at)))} the list no longer uses it: decide by hand, or have it learn again.</Alert>}
      {data?.job?.status === "failed" && <Alert severity="warning">It could not learn: {data.job.message}</Alert>}
      {metrics ? (
        <Typography variant="body2">
          Learned on {formatDay(localDate(new Date(model.created_at)))} from {number.format(metrics.learned_from)} repairs, then tested on {number.format(metrics.closures)} newer ones.
          Of the tenth it found most likely, <strong>{percent(metrics.top_10.repeat_rate)}</strong> were reported again within 90 days; of all repairs, {percent(metrics.repeat_rate)}.
        </Typography>
      ) : data && <Typography variant="body2" color="text.secondary">It learns from the city&apos;s own complaints. It needs at least 2,000 closed ones with a position and a closing date, over about two years.</Typography>}
      {isAdmin && data?.available && (
        <Button variant="outlined" onClick={learn} disabled={running} sx={{ alignSelf: "flex-start" }}>
          {running ? <><CircularProgress size={18} sx={{ mr: 1 }} /> Learning, this takes some minutes</> : model ? "Learn again" : "Learn from the records"}
        </Button>
      )}
      {data?.checks.length > 0 && (
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small" aria-label="Monthly check of the prediction">
            <TableHead><TableRow><TableCell>Month</TableCell><TableCell align="right">Repairs</TableCell><TableCell align="right">Came back</TableCell><TableCell align="right">Of the riskiest tenth</TableCell><TableCell>Result</TableCell></TableRow></TableHead>
            <TableBody>
              {data.checks.map((check) => (
                <TableRow key={check.month}>
                  <TableCell>{new Date(check.month).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</TableCell>
                  <TableCell align="right">{number.format(check.closures)}</TableCell>
                  <TableCell align="right">{check.repeat_rate === null ? "—" : percent(check.repeat_rate)}</TableCell>
                  <TableCell align="right">{check.top_rate === null ? "—" : percent(check.top_rate)}</TableCell>
                  <TableCell>{check.ok === null ? "Too few to say" : check.ok ? "Works" : "Switched off"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Section>
  );
};

const Backups = () => {
  const [tests, setTests] = useState(null);
  useEffect(() => { cityAPI.restoreTests().then(setTests).catch(() => setTests([])); }, []);
  if (!tests) return null;
  const [last] = tests;
  return (
    <Section title="Can the backup be restored?">
      {!last ? (
        <Typography variant="body2" color="text.secondary">Not tested yet. The server does it every three months; to do it now, run deploy/restore-test.sh there.</Typography>
      ) : (
        <>
          <Alert severity={last.ok ? "success" : "error"}>{last.ok ? "Yes." : "No."} {last.message}</Alert>
          {tests.map((test) => (
            <Typography variant="body2" key={test.id}>{new Date(test.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}: {test.ok ? "passed" : "failed"}, {test.backup}</Typography>
          ))}
        </>
      )}
    </Section>
  );
};

const Settings = (props) => (
  <Stack spacing={2}>
    <Rules {...props} />
    <Rain {...props} />
    <Prediction {...props} />
    <Backups />
  </Stack>
);

export default Settings;
