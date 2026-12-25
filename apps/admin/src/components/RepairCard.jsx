import React, { useEffect, useState } from "react";
import { Alert, Autocomplete, Box, Button, Card, CardContent, Chip, CircularProgress, Divider, Link, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { issuesAPI, repairsAPI, errorText } from "../api/api";
import { formatDay, localDate } from "../categories";
import { RESPONSIBLE_TYPES, RESULTS, announceChange, checkTitle, dueText, isDue, responsibleText } from "../repairs";
import RecordVisitDialog from "./RecordVisitDialog";
import NoticeDialog from "./NoticeDialog";
import PhotoComparison from "./PhotoComparison";

const ResponsibleForm = ({ issue, onSaved, onError }) => {
  const [parties, setParties] = useState([]);
  const [type, setType] = useState(issue.responsible_type || "");
  const [name, setName] = useState(issue.responsible_name || "");
  const [until, setUntil] = useState(issue.liable_until || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    repairsAPI.parties().then(setParties).catch(() => {});
  }, []);
  useEffect(() => {
    setType(issue.responsible_type || "");
    setName(issue.responsible_name || "");
    setUntil(issue.liable_until || "");
  }, [issue]);

  const changes = {
    ...(type !== (issue.responsible_type || "") && { responsible_type: type || null }),
    ...(name.trim() !== (issue.responsible_name || "") && { responsible_name: name.trim() || null }),
    ...(until !== (issue.liable_until || "") && { liable_until: until || null }),
  };
  const save = async () => {
    try {
      setSaving(true);
      onSaved(await issuesAPI.update(issue.id, changes), "Saved who is responsible.");
      announceChange();
    } catch (err) {
      onError(errorText(err, "Could not save who is responsible"));
    } finally {
      setSaving(false);
    }
  };

  // Who made the road here, from the city's file of works.
  const works = (issue.works || []).filter((work) => work.contractor !== name || (work.liable_until || "") !== until);
  return (
    <Stack spacing={2}>
      {works.map((work) => (
        <Alert key={work.id} severity="info" icon={false}
          action={<Button size="small" onClick={() => { setType("contractor"); setName(work.contractor); setUntil(work.liable_until || ""); }}>Use</Button>}>
          <strong>{work.contractor}</strong> finished work {work.distance_m === null ? "with this job code" : `${work.distance_m} m from here`} on {formatDay(work.completed_on)}
          {work.liable_until ? `, ${work.liable ? "liable until" : "liability ended"} ${formatDay(work.liable_until)}` : ""} (job {work.job_code}).
        </Alert>
      ))}
      <TextField select label="Who must act if it fails" value={type} onChange={(e) => setType(e.target.value)} fullWidth>
        <MenuItem value="">Not recorded</MenuItem>
        {RESPONSIBLE_TYPES.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
      </TextField>
      {type && type !== "city" && (
        <Autocomplete
          freeSolo
          options={parties.filter((party) => party.type === type).map((party) => party.name)}
          inputValue={name}
          onInputChange={(_, value) => setName(value)}
          renderInput={(params) => <TextField {...params} label={type === "contractor" ? "Contractor's name" : "Agency's name"} />}
        />
      )}
      {type === "contractor" && (
        <TextField label="Liable until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} fullWidth
          helperText="The end of the defect liability period in the contract. A visit is planned a month before."
          slotProps={{ inputLabel: { shrink: true } }} />
      )}
      <Button variant="contained" onClick={save} disabled={saving || !Object.keys(changes).length}>
        {saving ? <CircularProgress size={20} /> : "Save who is responsible"}
      </Button>
    </Stack>
  );
};

const PlanVisit = ({ issue, onSaved, onError }) => {
  const [open, setOpen] = useState(false);
  const [dueOn, setDueOn] = useState(localDate());
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  if (!open) return <Button size="small" onClick={() => setOpen(true)} sx={{ alignSelf: "flex-start" }}>Plan another visit</Button>;
  const save = async () => {
    try {
      setSaving(true);
      onSaved(await repairsAPI.plan(issue.id, { due_on: dueOn, reason: reason.trim() || null }), "Visit planned.");
      announceChange();
      setOpen(false);
      setReason("");
    } catch (err) {
      onError(errorText(err, "Could not plan the visit"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <TextField size="small" label="Visit on" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" label="Why" placeholder="e.g. Heavy rain" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
      </Stack>
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="contained" onClick={save} disabled={saving || !dueOn}>Plan visit</Button>
        <Button size="small" onClick={() => setOpen(false)}>Cancel</Button>
      </Stack>
    </Stack>
  );
};

/** What happens after "Resolved": visits, what residents say, and who has to act if it fails. Not shown to citizens. */
const RepairCard = ({ issue, onSaved, onError }) => {
  const [visiting, setVisiting] = useState(null);
  const [writing, setWriting] = useState(false);
  const checks = issue.repair_checks || [];
  const waiting = checks.filter((check) => !check.result);
  const done = checks.filter((check) => check.result);
  const answers = issue.repair_answers || { fixed: 0, not_fixed: 0 };
  const earlier = issue.earlier_repairs || [];
  const resolved = issue.status === "Resolved";

  return (
    <Card component="section" aria-label="Repair">
      <CardContent>
        <Typography variant="h6" gutterBottom>Repair</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {resolved
            ? `Repaired ${formatDay(localDate(new Date(issue.resolved_at)))}. The issue opens again if a visit finds the damage back.`
            : "After it is resolved, visits are planned for 30 and 90 days later."}
        </Typography>
        <Stack spacing={2}>
          {resolved && issue.risk !== null && issue.risk !== undefined && (
            <Alert severity={issue.risk >= 0.5 ? "warning" : "info"}>
              About {Math.round(issue.risk * 100)} in 100 such repairs are reported again within 90 days.
              {issue.risk_reasons?.length > 0 && ` ${issue.risk_reasons.join(". ")}.`}
            </Alert>
          )}
          {earlier.length > 0 && (
            <Alert severity="warning" icon={false}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>This spot was repaired before</Typography>
              {earlier.map((repair) => (
                <Typography variant="body2" key={repair.id}>
                  <Link component={RouterLink} to={`/issue/${repair.id}`} color="inherit">{repair.title}</Link>
                  {`, ${repair.days_before} ${repair.days_before === 1 ? "day" : "days"} before this report. ${responsibleText(repair.responsible)}.`}
                </Typography>
              ))}
            </Alert>
          )}

          {waiting.length > 0 && (
            <Stack component="ul" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Planned visits">
              {waiting.map((check) => (
                <Stack component="li" key={check.id} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{checkTitle(check)}</Typography>
                    <Typography variant="caption" color={isDue(check) ? "error" : "text.secondary"}>{dueText(check)}</Typography>
                  </Box>
                  <Button size="small" variant={isDue(check) ? "contained" : "outlined"} onClick={() => setVisiting(check)} sx={{ flexShrink: 0 }}>Record visit</Button>
                </Stack>
              ))}
            </Stack>
          )}
          {resolved && <PlanVisit issue={issue} onSaved={onSaved} onError={onError} />}

          {answers.fixed + answers.not_fixed > 0 && (
            <Typography variant="body2">
              Is it really fixed? Residents say: <strong>{answers.fixed} yes</strong>, <strong>{answers.not_fixed} no</strong>.
            </Typography>
          )}

          {done.length > 0 && (
            <Stack component="ul" spacing={1.25} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Visits made">
              {done.map((check) => (
                <Stack component="li" key={check.id} direction="row" spacing={1.5}>
                  {check.photo_url && (
                    <Link href={check.photo_url} target="_blank" rel="noreferrer" sx={{ flexShrink: 0 }}>
                      <Box component="img" src={`${check.photo_url}?size=thumb`} alt="Photo of the visit" sx={{ width: 64, height: 64, objectFit: "cover", borderRadius: 1.5, display: "block" }} />
                    </Link>
                  )}
                  <Box sx={{ minWidth: 0 }}>
                    <Chip size="small" label={RESULTS[check.result]?.short || check.result} color={RESULTS[check.result]?.color} variant="outlined" />
                    {check.note && <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>{check.note}</Typography>}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {[checkTitle(check), formatDay(localDate(new Date(check.checked_at))), check.checked_by?.name || "Removed account",
                        check.distance_m === null ? "position not recorded" : `${check.distance_m} m from the spot`].join(" · ")}
                    </Typography>
                    {check.comparison && check.photo_url && <PhotoComparison comparison={check.comparison} newer={check.photo_url} />}
                  </Box>
                </Stack>
              ))}
            </Stack>
          )}

          <Divider />
          <ResponsibleForm issue={issue} onSaved={onSaved} onError={onError} />
          {!resolved && <Button variant="outlined" onClick={() => setWriting(true)}>Draft a notice or work order</Button>}
        </Stack>
      </CardContent>
      {visiting && (
        <RecordVisitDialog check={visiting} issue={issue} onClose={() => setVisiting(null)}
          onSaved={(updated, message) => { setVisiting(null); onSaved(updated, message); }} />
      )}
      {writing && (
        <NoticeDialog issueId={issue.id} onClose={() => setWriting(false)}
          onRecorded={(message) => { setWriting(false); onSaved(issue, message); }} />
      )}
    </Card>
  );
};

export default RepairCard;
