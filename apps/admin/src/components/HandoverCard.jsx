import React, { useState } from "react";
import { Autocomplete, Box, Button, Card, CardContent, CircularProgress, Stack, TextField, Typography } from "@mui/material";
import CameraIcon from "@mui/icons-material/PhotoCameraOutlined";
import { errorText, handoverAPI, recordHandoverAPI, repairsAPI } from "../api/api";
import { formatDay, localDate } from "../categories";

const AGENCIES = ["BDA", "BWSSB", "Major roads wing", "BESCOM", "Panchayat or town", "Highway or metro", "Storm drain wing"];

/**
 * Passing an issue, or a complaint from the city's files, to the agency that has
 * to repair it, and their answer.
 */
const HandoverCard = ({ issue, record, onSaved, onError }) => {
  const { id, handovers } = record || issue;
  const handoverApi = record ? recordHandoverAPI : handoverAPI;
  const over = record ? Boolean(record.issue_id) : issue.status === "Resolved";
  const what = record ? "complaint" : "issue";
  const all = handovers || [];
  const open = all.find((item) => !item.outcome);
  const past = all.filter((item) => item.outcome);
  const [mode, setMode] = useState(""); // send, number, confirm or back
  const [agencies, setAgencies] = useState(AGENCIES);
  const [agency, setAgency] = useState("");
  const [reference, setReference] = useState("");
  const [sentOn, setSentOn] = useState(localDate());
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);

  const start = (next) => {
    setMode(next);
    setNote("");
    setPhoto(null);
    setReference(open?.reference || "");
    if (next === "send") {
      setAgency((record ? record.agency : issue.responsible?.type === "agency" && issue.responsible.name) || "");
      repairsAPI.parties()
        .then((parties) => setAgencies([...new Set([...AGENCIES, ...parties.filter((party) => party.type === "agency").map((party) => party.name)])]))
        .catch(() => {});
    }
  };
  const run = async (work, message) => {
    try {
      setBusy(true);
      onSaved(await work(), message);
      setMode("");
    } catch (err) {
      onError(errorText(err, "Could not save this"));
    } finally {
      setBusy(false);
    }
  };
  const buttons = (label, action, disabled = false) => (
    <Stack direction="row" spacing={1}>
      <Button variant="contained" size="small" onClick={action} disabled={busy || disabled}>{busy ? <CircularProgress size={18} /> : label}</Button>
      <Button size="small" onClick={() => setMode("")} disabled={busy}>Cancel</Button>
    </Stack>
  );
  if (over && !all.length) return null;

  return (
    <Card component="section" aria-label="Another agency" variant={record ? "outlined" : "elevation"}>
      <CardContent>
        <Typography variant="h6" gutterBottom>Another agency</Typography>
        <Stack spacing={1.5}>
          {open ? (
            <Box>
              <Typography sx={{ fontWeight: 600 }}>With {open.agency} since {formatDay(open.sent_on)}</Typography>
              <Typography variant="body2">{open.reference ? `Their number: ${open.reference}` : "Their number is not known yet."}</Typography>
              {open.note && <Typography variant="body2" color="text.secondary">{open.note}</Typography>}
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>The {what} stays open until they confirm the repair with a photo.</Typography>
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {over && past[0]?.outcome === "confirmed" ? "Repaired by another agency." : over ? "Passed on before." : "If somebody else has to repair this, pass it on here. It then stays open until they confirm the repair with a photo."}
            </Typography>
          )}

          {!mode && open && (
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
              <Button size="small" variant="contained" onClick={() => start("confirm")}>They repaired it</Button>
              <Button size="small" variant="outlined" onClick={() => start("number")}>{open.reference ? "Change their number" : "Add their number"}</Button>
              <Button size="small" onClick={() => start("back")}>They sent it back</Button>
            </Stack>
          )}
          {!mode && !open && !over && record?.handed_over !== "confirmed" && <Button variant="outlined" onClick={() => start("send")}>Pass to another agency</Button>}

          {mode === "send" && (
            <>
              <Autocomplete freeSolo options={agencies} inputValue={agency} onInputChange={(_, value) => setAgency(value)}
                renderInput={(params) => <TextField {...params} label="Agency" size="small" autoFocus />} />
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField size="small" label="Their number (if known)" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
                <TextField size="small" label="Sent on" type="date" value={sentOn} onChange={(e) => setSentOn(e.target.value)} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: localDate() } }} />
              </Stack>
              <TextField size="small" label="Note for staff (optional)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
              {buttons("Pass on", () => run(() => handoverApi.send(id, { agency: agency.trim(), reference: reference.trim() || null, sent_on: sentOn || null, note: note.trim() || null }), `Passed to ${agency.trim()}.${record ? "" : " Citizens can see it in the timeline."}`), agency.trim().length < 2)}
            </>
          )}
          {mode === "number" && (
            <>
              <TextField size="small" label="Their number" value={reference} onChange={(e) => setReference(e.target.value)} autoFocus slotProps={{ htmlInput: { maxLength: 80 } }} />
              {buttons("Save", () => run(() => handoverApi.update(id, { reference: reference.trim() || null }), "Saved their number."))}
            </>
          )}
          {mode === "confirm" && (
            <>
              <Button variant="outlined" component="label" startIcon={<CameraIcon />}>
                {photo ? photo.name : "Photo of the finished repair"}
                <input type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label="Photo of the finished repair" onChange={(e) => e.target.files[0] && setPhoto(e.target.files[0])} />
              </Button>
              <TextField size="small" label={record?.latitude === null ? "Note (optional)" : "Note (citizens see it)"} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
              {record?.latitude === null && <Typography variant="body2" color="text.secondary">The file has no position for this place, so no visits can be planned.</Typography>}
              {buttons(record ? "Save their repair" : "Resolve the issue", () => run(() => handoverApi.confirm(id, { photo, note: note.trim() }),
                record?.latitude === null ? "Saved." : `${record ? "Saved" : "Resolved"}. Visits are planned to see whether the repair holds.`), !photo)}
            </>
          )}
          {mode === "back" && (
            <>
              <TextField size="small" label={record ? "What they said" : "What they said (citizens see it)"} value={note} onChange={(e) => setNote(e.target.value)} autoFocus slotProps={{ htmlInput: { maxLength: 500 } }} />
              {buttons("Take it back", () => run(() => handoverApi.giveBack(id, note.trim()), `The ${what} is with the city again.`))}
            </>
          )}

          {past.map((item) => (
            <Typography key={item.id} variant="body2" color="text.secondary">
              {item.agency}: {item.outcome === "confirmed" ? "confirmed the repair" : "sent it back"} on {formatDay(localDate(new Date(item.closed_at)))}
              {item.reference ? ` (${item.reference})` : ""}{item.outcome_note ? `. ${item.outcome_note}` : ""}
            </Typography>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
};

export default HandoverCard;
