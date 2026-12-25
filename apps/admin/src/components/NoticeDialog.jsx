import React, { useEffect, useState } from "react";
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { repairsAPI, errorText } from "../api/api";

const TITLES = { contractor: "Notice to the contractor", agency: "Request to another agency", city: "Work order for the city" };

// Prints only the letter: the browser's print window also saves it as a PDF.
const printLetter = (subject, text) => {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.append(frame);
  const page = frame.contentDocument;
  page.title = subject;
  const heading = page.createElement("h1");
  heading.textContent = subject;
  heading.style.cssText = "font:600 15pt/1.35 Arial,sans-serif;margin:0 0 14pt";
  const body = page.createElement("div");
  body.textContent = text;
  body.style.cssText = "font:11pt/1.5 Arial,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere";
  page.body.append(heading, body);
  frame.contentWindow.addEventListener("afterprint", () => frame.remove());
  frame.contentWindow.focus();
  frame.contentWindow.print();
};

/** A draft for whoever has to act, written from the record. The engineer edits and sends it. */
const NoticeDialog = ({ issueId, onClose, onRecorded }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [draft, setDraft] = useState(null);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    repairsAPI
      .notice(issueId)
      .then((data) => {
        setDraft(data);
        setText(data.body);
      })
      .catch((err) => setError(errorText(err, "Could not write the draft")));
  }, [issueId]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${draft.subject}\n\n${text}`);
      setCopied(true);
    } catch {
      setError("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };
  const record = async () => {
    try {
      setSaving(true);
      await repairsAPI.recordNotice(issueId, { kind: draft.kind, to: draft.to, text: `${draft.subject}\n\n${text}` });
      onRecorded("Recorded as sent. Admins can see the text under Activity.");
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
              <Typography sx={{ fontWeight: 600 }}>{draft.subject}</Typography>
              <TextField label="Text" value={text} onChange={(e) => { setText(e.target.value); setCopied(false); }} multiline minRows={12} maxRows={22} fullWidth
                slotProps={{ htmlInput: { maxLength: 4700 } }} />
              {gaps.length > 0 && <Alert severity="warning">Still to fill in: {gaps.join(" ")}</Alert>}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, flexWrap: "wrap", gap: 1 }}>
        <Button onClick={onClose} sx={{ mr: "auto" }}>Close</Button>
        <Button onClick={() => printLetter(draft.subject, text)} disabled={!draft}>Print or save as PDF</Button>
        <Button variant="outlined" onClick={copy} disabled={!draft}>{copied ? "Copied" : "Copy"}</Button>
        <Button variant="contained" onClick={record} disabled={!draft || saving || !text.trim()}>Record as sent</Button>
      </DialogActions>
    </Dialog>
  );
};

export default NoticeDialog;
