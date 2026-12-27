import React, { useEffect, useMemo, useState } from "react";
import { Box, Button, Card, CardContent, CircularProgress, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import CameraIcon from "@mui/icons-material/PhotoCameraOutlined";
import DoneIcon from "@mui/icons-material/CheckCircle";
import { issuesAPI, errorText } from "../api/api";
import { STATUSES, formatDateTime, statusLabel } from "../categories";
import { STATUS_HEX } from "../theme/theme";

const NEXT_STEP = {
  Open: "Nobody has started on this yet. Choose In progress when a crew is on it.",
  "In Progress": "Work has started. Choose Resolved when it is repaired, and add a photo.",
};
const SAVE = { Open: "Open again", "In Progress": "Mark as in progress", Resolved: "Mark as resolved" };

/**
 * The one thing staff do on every issue: move it on, tell the resident, and show
 * the finished work. Status, message and photo are saved together.
 */
const ProgressCard = ({ issue, categories, onSaved, onError }) => {
  const [status, setStatus] = useState(issue.status);
  const [category, setCategory] = useState(issue.category || "other");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStatus(issue.status);
    setCategory(issue.category || "other");
  }, [issue]);

  const preview = useMemo(() => photo && URL.createObjectURL(photo), [photo]);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  // A photo of the finished work belongs to a finished repair only.
  const finished = status === "Resolved";
  const withPhoto = finished && photo;
  const moved = status !== issue.status;
  const changes = {
    ...((moved || withPhoto) && { status }),
    ...(category !== (issue.category || "other") && { category }),
    ...(note.trim() && { note: note.trim() }),
  };
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    try {
      setSaving(true);
      const saved = withPhoto ? await issuesAPI.uploadImage(issue.id, photo, changes) : await issuesAPI.update(issue.id, changes);
      setNote("");
      setPhoto(null);
      onSaved(saved, "Update saved. The resident can see it in the app.");
    } catch (err) {
      onError(err.response?.data?.errors?.[0]?.msg || errorText(err, "Failed to save the update"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card component="section" aria-label="Progress">
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>Progress</Typography>
        <ToggleButtonGroup exclusive fullWidth value={status} onChange={(_, value) => value && setStatus(value)} aria-label="Status">
          {STATUSES.map((value) => (
            <ToggleButton key={value} value={value} sx={{ py: 1, px: 0.5, gap: 0.75, whiteSpace: "nowrap", "&.Mui-selected, &.Mui-selected:hover": { bgcolor: STATUS_HEX[value], borderColor: STATUS_HEX[value], color: "#fff" } }}>
              {value === "Resolved" && value === status && <DoneIcon sx={{ fontSize: 18 }} />}
              {statusLabel(value)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
          {moved
            ? `Now ${statusLabel(issue.status).toLowerCase()}. The change counts when you save it.`
            : NEXT_STEP[issue.status] || `Repaired${issue.resolved_at ? ` on ${formatDateTime(issue.resolved_at)}` : ""}.`}
        </Typography>

        <Stack spacing={2}>
          {finished && (
            <Box sx={{ border: "1px dashed", borderColor: "divider", borderRadius: "10px", p: 1.5, display: "flex", gap: 1.5, alignItems: "center" }}>
              {preview && <Box component="img" src={preview} alt="Preview" sx={{ width: 88, height: 66, objectFit: "cover", borderRadius: "8px", flexShrink: 0 }} />}
              <Box sx={{ minWidth: 0 }}>
                <Button size="small" variant="outlined" component="label" startIcon={<CameraIcon />}>
                  {photo || issue.resolved_photo_url ? "Choose another photo" : "Add a photo of the repair"}
                  <input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" aria-label="Resolution photo file"
                    onChange={(e) => { if (e.target.files[0]) setPhoto(e.target.files[0]); e.target.value = ""; }} />
                </Button>
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75, overflowWrap: "anywhere" }}>
                  {photo ? photo.name : issue.resolved_photo_url ? "The resident sees the photo of the finished work." : "The resident then sees before and after."}
                </Typography>
              </Box>
            </Box>
          )}
          <TextField
            label="Message to the resident (optional)"
            placeholder="e.g. Crew scheduled for Monday"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            multiline
            minRows={2}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
            helperText={note.length > 800 ? `${note.length} of 1000 characters` : undefined}
            fullWidth
          />
          <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} fullWidth>
            {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.label}</MenuItem>)}
          </TextField>
          <Button variant="contained" size="large" onClick={save} disabled={saving || !dirty}>
            {saving ? <CircularProgress size={22} /> : moved ? SAVE[status] : "Save update"}
          </Button>
        </Stack>
      </CardContent>
    </Card>
  );
};

export default ProgressCard;
