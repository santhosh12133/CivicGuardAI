import React, { useEffect, useState } from "react";
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { repairsAPI, errorText } from "../api/api";
import { printLetter } from "../files";

export const LanguageSwitch = ({ value, onChange }) => (
  <ToggleButtonGroup size="small" exclusive value={value} onChange={(_, next) => next && onChange(next)} aria-label="Language of the draft">
    <ToggleButton value="en">English</ToggleButton>
    <ToggleButton value="kn" lang="kn">ಕನ್ನಡ</ToggleButton>
  </ToggleButtonGroup>
);

const TITLES = { contractor: "Notice to the contractor", agency: "Request to another agency", city: "Work order for the city" };

/** A draft for whoever has to act, written from the record. The engineer edits and sends it. */
const NoticeDialog = ({ issueId, onClose, onRecorded }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [draft, setDraft] = useState(null);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [lang, setLang] = useState("en");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  useEffect(() => {
    repairsAPI
      .notice(issueId, lang)
      .then((data) => {
        setDraft(data);
        setText(data.body);
      })
      .catch((err) => setError(errorText(err, "Could not write the draft")));
  }, [issueId, lang]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${draft.subject}\n\n${text}`);
      setCopied(true);
    } catch {
      setError("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };
  const record = async (decision) => {
    try {
      setSaving(true);
      await repairsAPI.recordNotice(issueId, { kind: draft.kind, to: draft.to, text: `${draft.subject}\n\n${text}`, decision, reason: reason.trim() || null });
      onRecorded(decision === "rejected" ? "Recorded as rejected, with your reason." : "Recorded as sent. Admins can see the text under Activity.");
    } catch (err) {
      setError(errorText(err, "Could not record it"));
      setSaving(false);
    }
  };
  // [placeholders] the record could not fill in.
  const gaps = [...new Set(text.match(/\[[^\]\n]{3,}\]/g) || [])];

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" fullScreen={phone} aria-labelledby="notice-title">
      <DialogTitle id="notice-title">{draft ? TITLES[draft.kind] : "Draft notice"}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!draft && !error && <CircularProgress sx={{ alignSelf: "center", my: 4 }} />}
          {draft && (
            <>
              <Typography variant="body2" color="text.secondary">
                Written from the record. Check the facts and the contract, change what you need, then send it yourself: CivicFix sends nothing.
              </Typography>
              <LanguageSwitch value={lang} onChange={setLang} />
              {lang === "kn" && <Alert severity="info">Please have the Kannada text read by someone who writes it well before you send it the first time.</Alert>}
              <Typography sx={{ fontWeight: 600 }}>{draft.subject}</Typography>
              <TextField label="Text" value={text} onChange={(e) => { setText(e.target.value); setCopied(false); }} multiline minRows={12} maxRows={22} fullWidth
                slotProps={{ htmlInput: { maxLength: 4700 } }} />
              {rejecting && (
                <TextField label="Why is this draft rejected?" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus fullWidth
                  helperText="Recorded for admins under Activity." slotProps={{ htmlInput: { maxLength: 500 } }} />
              )}
              {gaps.length > 0 && <Alert severity="warning">Still to fill in: {gaps.join(" ")}</Alert>}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, flexWrap: "wrap", gap: 1 }}>
        <Button onClick={onClose} sx={{ mr: "auto" }}>Close</Button>
        {rejecting ? (
          <>
            <Button onClick={() => setRejecting(false)}>Back</Button>
            <Button variant="contained" color="error" onClick={() => record("rejected")} disabled={saving || !reason.trim()}>Reject the draft</Button>
          </>
        ) : (
          <>
            <Button color="error" onClick={() => setRejecting(true)} disabled={!draft}>Reject</Button>
            <Button onClick={() => printLetter(draft.subject, text)} disabled={!draft}>Print or save as PDF</Button>
            <Button variant="outlined" onClick={copy} disabled={!draft}>{copied ? "Copied" : "Copy"}</Button>
            <Button variant="contained" onClick={() => record("approved")} disabled={!draft || saving || !text.trim()}>Record as sent</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default NoticeDialog;
