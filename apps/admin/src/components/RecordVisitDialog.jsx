import React, { useEffect, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
  FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import CameraIcon from "@mui/icons-material/PhotoCameraOutlined";
import PlaceIcon from "@mui/icons-material/MyLocation";
import { repairsAPI, errorText } from "../api/api";
import { RESULTS, announceChange, checkTitle } from "../repairs";

const POSITION_ERRORS = {
  1: "The browser may not use your position. Allow it in the browser's site settings, or save without it.",
  2: "Your position could not be found. Try again outside, or save without it.",
  3: "Finding your position took too long. Try again, or save without it.",
};

/**
 * What a staff member saw at a repaired place. Used standing in the street, so
 * it fills a phone's screen and the photo button opens the camera.
 */
const RecordVisitDialog = ({ check, issue, onClose, onSaved }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [result, setResult] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState("");
  const [position, setPosition] = useState(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!photo) return undefined;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const locate = () => {
    if (!navigator.geolocation) return setError("This browser can't give a position. You can save without it.");
    setLocating(true);
    setError("");
    return navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPosition({ latitude: coords.latitude, longitude: coords.longitude, accuracy: Math.round(coords.accuracy) });
        setLocating(false);
      },
      ({ code }) => {
        setError(POSITION_ERRORS[code] || POSITION_ERRORS[2]);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 20_000 }
    );
  };

  const missingPhoto = Boolean(RESULTS[result]?.needsPhoto && !photo);
  const save = async () => {
    try {
      setSaving(true);
      setError("");
      const updated = await repairsAPI.record(check.id, { result, note: note.trim(), photo, position });
      announceChange();
      onSaved(updated, result === "failed" ? "The damage is back: the issue is open again." : "Visit recorded.");
    } catch (err) {
      setError(errorText(err, "Could not save the visit"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="visit-title">
      <DialogTitle id="visit-title" sx={{ pb: 0.5 }}>
        Record a visit
        <Typography variant="body2" color="text.secondary">{issue.title} · {checkTitle(check)}</Typography>
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <FormControl>
            <FormLabel id="visit-result" sx={{ fontWeight: 600, mb: 0.5 }}>What is there now?</FormLabel>
            <RadioGroup aria-labelledby="visit-result" value={result} onChange={(e) => setResult(e.target.value)}
              sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1 }}>
              {Object.entries(RESULTS).map(([id, { label }]) => (
                <FormControlLabel key={id} value={id} control={<Radio />} label={label}
                  sx={{ m: 0, pr: 1.5, border: 1, borderRadius: 2, borderColor: result === id ? "primary.main" : "divider" }} />
              ))}
            </RadioGroup>
          </FormControl>

          <Box>
            <Button variant="outlined" component="label" startIcon={<CameraIcon />} fullWidth={phone}>
              {photo ? "Take another photo" : "Add a photo"}
              <input type="file" hidden accept="image/jpeg,image/png,image/webp" capture="environment" aria-label="Photo of the visit"
                onChange={(e) => e.target.files[0] && setPhoto(e.target.files[0])} />
            </Button>
            {missingPhoto && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>A photo of the place as it is now is needed for this answer.</Typography>}
            {photo && preview && <Box component="img" src={preview} alt="Photo of the visit" sx={{ display: "block", mt: 1.5, width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 2, bgcolor: "action.hover" }} />}
          </Box>

          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: "wrap", gap: 1 }}>
            <Button variant="outlined" startIcon={locating ? <CircularProgress size={16} /> : <PlaceIcon />} onClick={locate} disabled={locating} fullWidth={phone}>
              Use my position
            </Button>
            <Typography variant="body2" color="text.secondary" role="status">
              {position ? `Position found, accurate to ${position.accuracy} m` : "Shows that you were there"}
            </Typography>
          </Stack>

          <TextField label="Note (optional)" placeholder="e.g. Edges broken, about 40 cm wide" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} fullWidth slotProps={{ htmlInput: { maxLength: 900 } }}
            helperText={RESULTS[result]?.needsPhoto ? "Citizens see the answer, the note and the photo." : "Only staff see this."} />
          {result === "failed" && <Alert severity="info">Saving opens the issue again and tells the people who follow it.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !result || missingPhoto}>
          {saving ? <CircularProgress size={20} /> : "Save visit"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default RecordVisitDialog;
