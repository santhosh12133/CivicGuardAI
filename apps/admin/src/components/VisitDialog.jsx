import React, { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
  FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import CameraIcon from "@mui/icons-material/PhotoCameraOutlined";
import PlaceIcon from "@mui/icons-material/MyLocation";
import { errorText } from "../api/api";

const POSITION_ERRORS = {
  1: "The browser may not use your position. Allow it in the browser's site settings, or save without it.",
  2: "Your position could not be found. Try again outside, or save without it.",
  3: "Finding your position took too long. Try again, or save without it.",
};

// crypto.randomUUID needs HTTPS; the portal also runs on plain http in an office.
const newRef = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * What a staff member saw at a place. Used standing in the street, so it fills
 * a phone's screen and the photo button opens the camera.
 *
 * `results` are the answers: { id: { label, needsPhoto } }. `onSave(seen)` sends
 * them; an error it throws is shown and nothing typed is lost.
 */
const VisitDialog = ({ title = "Record a visit", subtitle, results, noteHelp, askPhotoNumber = false, hintFor, onSave, onClose }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const ref = useRef(newRef());
  const [result, setResult] = useState("");
  const [note, setNote] = useState("");
  const [photoNo, setPhotoNo] = useState("");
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

  const missingPhoto = Boolean(results[result]?.needsPhoto && !photo);
  const hint = hintFor?.(result);
  const save = async () => {
    try {
      setSaving(true);
      setError("");
      await onSave({ result, note: note.trim(), photoNo: photoNo.trim(), photo, position, ref: ref.current });
    } catch (err) {
      setError(errorText(err, "Could not save the visit"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={phone} aria-labelledby="visit-title">
      <DialogTitle id="visit-title" sx={{ pb: 0.5 }}>
        {title}
        <Typography variant="body2" color="text.secondary">{subtitle}</Typography>
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <FormControl>
            <FormLabel id="visit-result" sx={{ fontWeight: 600, mb: 0.5 }}>What is there now?</FormLabel>
            <RadioGroup aria-labelledby="visit-result" value={result} onChange={(e) => setResult(e.target.value)}
              sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1 }}>
              {Object.entries(results).map(([id, { label }]) => (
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

          {askPhotoNumber && (
            <TextField label="Photo no. (optional)" placeholder="e.g. P-17" value={photoNo} onChange={(e) => setPhotoNo(e.target.value)} fullWidth
              helperText="If you also took it with another camera." slotProps={{ htmlInput: { maxLength: 40 } }} />
          )}
          <TextField label="Note (optional)" placeholder="e.g. Edges broken, about 40 cm wide" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} fullWidth slotProps={{ htmlInput: { maxLength: 900 } }}
            helperText={typeof noteHelp === "function" ? noteHelp(result) : noteHelp} />
          {hint && <Alert severity="info">{hint}</Alert>}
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

export default VisitDialog;
