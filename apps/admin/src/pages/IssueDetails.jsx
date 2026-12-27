import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Box,
  Typography,
  Card,
  CardContent,
  TextField,
  Button,
  MenuItem,
  CircularProgress,
  Alert,
  Chip,
  CardMedia,
  Stack,
  Link,
} from "@mui/material";
import BackIcon from "@mui/icons-material/ArrowBack";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import { issuesAPI, errorText } from "../api/api";
import { useCategories, categoryLabel, PRIORITIES, priorityOf, formatDay, formatDateTime, currentUser, evidenceBadge, referenceOf } from "../categories";
import IssueMap from "../components/IssueMap";
import StatusChip from "../components/StatusChip";
import ProgressCard from "../components/ProgressCard";
import Timeline from "../components/Timeline";
import EvidenceCard from "../components/EvidenceCard";
import RepairCard from "../components/RepairCard";
import HandoverCard from "../components/HandoverCard";

const Field = ({ label, children }) => (
  <Box sx={{ mb: 2.5 }}>
    <Typography variant="subtitle2" color="text.secondary" gutterBottom>
      {label}
    </Typography>
    {children}
  </Box>
);

/** The problem, and next to it the finished work. */
const Photos = ({ issue }) => {
  const photos = [
    issue.photo_url && { url: issue.photo_url, alt: "Issue", label: "As reported", on: issue.created_at },
    issue.resolved_photo_url && { url: issue.resolved_photo_url, alt: "Resolved", label: "After the repair", on: issue.resolved_at },
  ].filter(Boolean);
  if (!photos.length) return null;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: photos.length > 1 ? "1fr 1fr" : "1fr" }, gap: 1.5, mb: 2.5 }}>
      {photos.map((photo) => (
        <Box component="figure" key={photo.alt} sx={{ m: 0 }}>
          <Link href={photo.url} target="_blank" rel="noreferrer" aria-label={`${photo.label}: open the photo`}>
            <CardMedia component="img" image={photo.url} alt={photo.alt} sx={{ width: "100%", ...(photos.length > 1 ? { aspectRatio: "4 / 3" } : { height: { xs: 260, md: 380 } }), borderRadius: "10px", objectFit: "contain", bgcolor: "action.hover" }} />
          </Link>
          <Typography component="figcaption" variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            <Box component="span" sx={{ fontWeight: 600, color: "text.primary" }}>{photo.label}</Box>{photo.on ? `, ${formatDateTime(photo.on)}` : ""}
          </Typography>
        </Box>
      ))}
    </Box>
  );
};

// Internal triage: who handles the issue, how urgent it is, and by when. Not shown to citizens.
const TriageCard = ({ issue, onSaved, onError }) => {
  const [assignees, setAssignees] = useState([]);
  const [assignedTo, setAssignedTo] = useState(issue.assignee?.id || "");
  const [priority, setPriority] = useState(issue.priority || "normal");
  const [dueDate, setDueDate] = useState(issue.due_date || "");
  const [saving, setSaving] = useState(false);
  const myId = currentUser()?.id;

  useEffect(() => {
    issuesAPI.assignees().then(setAssignees).catch(() => {});
  }, []);
  useEffect(() => {
    setAssignedTo(issue.assignee?.id || "");
    setPriority(issue.priority || "normal");
    setDueDate(issue.due_date || "");
  }, [issue]);

  const changes = {
    ...(assignedTo !== (issue.assignee?.id || "") && { assigned_to: assignedTo || null }),
    ...(priority !== (issue.priority || "normal") && { priority }),
    ...(dueDate !== (issue.due_date || "") && { due_date: dueDate || null }),
  };
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    try {
      setSaving(true);
      onSaved(await issuesAPI.update(issue.id, changes), "Assignment saved.");
    } catch (err) {
      onError(err.response?.data?.message || err.message || "Failed to save the assignment");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2">Assignment and priority</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Only staff see this.</Typography>
        <Stack spacing={2}>
          {issue.urgency_reasons?.length > 0 && (
            <Alert severity={issue.urgency >= 60 ? "error" : issue.urgency >= 35 ? "warning" : "info"} icon={false}
              action={issue.suggested_priority !== priority && <Button size="small" color="inherit" onClick={() => setPriority(issue.suggested_priority)}>Use</Button>}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>Suggested: {priorityOf(issue.suggested_priority).label} ({issue.urgency} of 100)</Typography>
              <Box component="ul" sx={{ m: 0, pl: 2.25 }}>
                {issue.urgency_reasons.map((reason) => <Typography component="li" variant="body2" key={reason.text}>{reason.text}</Typography>)}
              </Box>
            </Alert>
          )}
          <TextField select label="Assigned to" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} fullWidth>
            <MenuItem value="">Unassigned</MenuItem>
            {assignees.map((a) => (
              <MenuItem key={a.id} value={a.id}>{a.id === myId ? `${a.name} (me)` : a.name}</MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} fullWidth>
              {PRIORITIES.map((p) => <MenuItem key={p.id} value={p.id}>{p.label}</MenuItem>)}
            </TextField>
            <TextField
              label="Due date"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
          <Stack direction="row" spacing={1}>
            {assignedTo !== myId && (
              <Button variant="outlined" onClick={() => setAssignedTo(myId)} disabled={!myId}>Assign to me</Button>
            )}
            <Button variant="contained" onClick={save} disabled={saving || !dirty} sx={{ flexGrow: 1 }}>
              {saving ? <CircularProgress size={20} /> : "Save assignment"}
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
};

const IssueDetails = ({ id }) => {
  const navigate = useNavigate();
  const categories = useCategories();
  const [issue, setIssue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const showSaved = (data, message) => {
    setIssue(data);
    setError("");
    setSaved(message);
  };
  const showError = (message) => {
    setSaved("");
    setError(message);
  };

  const fetchIssue = async () => {
    try {
      setLoading(true);
      setIssue(await issuesAPI.getById(id));
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to fetch issue");
    } finally {
      setLoading(false);
    }
  };

  // fetchIssue only uses state setters.
  useEffect(() => {
    fetchIssue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Only admins may delete issues (the API returns 403 for staff).
  const isAdmin = currentUser()?.role === "admin";
  const handleDelete = async () => {
    if (!window.confirm(`Delete "${issue.title}" with its photos and history? This can't be undone.`)) return;
    try {
      setDeleting(true);
      await issuesAPI.delete(id);
      navigate("/issues", { replace: true });
    } catch (err) {
      showError(errorText(err, "Failed to delete the issue"));
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!issue) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error">{error || "Issue not found"}</Alert>
        <Button startIcon={<BackIcon />} onClick={() => navigate("/issues")} sx={{ mt: 2 }}>
          Back to issues
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Button size="small" startIcon={<BackIcon />} onClick={() => navigate("/issues")} sx={{ ml: -0.75, mb: 1 }}>
        Back to issues
      </Button>
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="h4" component="h1" sx={{ fontSize: { xs: 24, md: 30 }, overflowWrap: "anywhere" }}>{issue.title}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          <Box component="span" sx={{ fontWeight: 600, color: "text.primary" }} data-testid="reference">{referenceOf(issue)}</Box>
          {" · "}Reported {formatDateTime(issue.created_at)}
        </Typography>
        <Stack direction="row" sx={{ mt: 1.5, flexWrap: "wrap", gap: 1 }}>
          <StatusChip status={issue.status} size="medium" />
          {issue.is_overdue && <Chip label={issue.due_date ? `Overdue (due ${formatDay(issue.due_date)})` : "Overdue"} color="error" />}
          {["high", "urgent"].includes(issue.priority) && <Chip label={`${priorityOf(issue.priority).label} priority`} color={priorityOf(issue.priority).color} />}
          <Chip label={categoryLabel(categories, issue.category)} variant="outlined" />
          <Chip label={evidenceBadge(issue).label} color={evidenceBadge(issue).color} variant={issue.needs_review ? "filled" : "outlined"} />
          {issue.support_count > 0 && <Chip label={issue.support_count === 1 ? "1 more person sees this" : `${issue.support_count} more people see this`} variant="outlined" />}
        </Stack>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {saved && <Alert severity="success" sx={{ mb: 2 }}>{saved}</Alert>}

      {issue.needs_review && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <strong>Check the evidence before acting.</strong> The Evidence card says what could not be confirmed.
        </Alert>
      )}

      {/* On a phone the actions come before the history. */}
      <Box sx={{ display: "grid", gap: 2, alignItems: "start", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(340px, 400px)" }, gridTemplateRows: { md: "auto 1fr" }, gridTemplateAreas: { xs: '"report" "actions" "history"', md: '"report actions" "history actions"' } }}>
        <Card sx={{ gridArea: "report" }}>
          <CardContent>
            <Photos issue={issue} />

            <Field label="Description">
              <Typography variant="body1" sx={{ whiteSpace: "pre-wrap" }}>{issue.description}</Typography>
            </Field>

            <Field label="Reported by">
              {issue.reporter ? (
                <Typography variant="body1">
                  {issue.reporter.name} · {issue.reporter.email ? <Link href={`mailto:${issue.reporter.email}`}>{issue.reporter.email}</Link> : "signed in by phone"}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {/* Opened from a visit to one of the city's closed complaints. */}
                  {["staff", "admin"].includes(issue.updates?.[0]?.author?.role) ? `Staff, after a visit: ${issue.updates[0].author.name}` : "Unknown (older report or removed account)"}
                </Typography>
              )}
            </Field>

            <Field label="Place">
              {issue.address && <Typography variant="body1" sx={{ mb: 1 }}>{issue.address}</Typography>}
              <IssueMap issues={[issue]} categories={categories} height={260} />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {issue.latitude}, {issue.longitude} ·{" "}
                <Link href={`https://www.google.com/maps/search/?api=1&query=${issue.latitude},${issue.longitude}`} target="_blank" rel="noreferrer">
                  Open in Google Maps
                </Link>
              </Typography>
            </Field>
          </CardContent>
        </Card>

        <Stack spacing={2} sx={{ gridArea: "actions" }}>
          {/* Doubtful evidence is looked at before anybody is sent out. */}
          {issue.needs_review && <EvidenceCard issue={issue} onSaved={showSaved} onError={showError} />}
          <ProgressCard issue={issue} categories={categories} onSaved={showSaved} onError={showError} />
          <TriageCard issue={issue} onSaved={showSaved} onError={showError} />
          <RepairCard issue={issue} onSaved={showSaved} onError={showError} />
          <HandoverCard issue={issue} onSaved={showSaved} onError={showError} />
          {!issue.needs_review && <EvidenceCard issue={issue} onSaved={showSaved} onError={showError} />}
          {isAdmin && (
            <Button color="error" startIcon={<DeleteIcon />} onClick={handleDelete} disabled={deleting} sx={{ alignSelf: "flex-start" }}>
              Delete this issue
            </Button>
          )}
        </Stack>

        <Card sx={{ gridArea: "history" }}>
          <CardContent>
            <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>Timeline</Typography>
            {issue.updates?.length ? <Timeline updates={issue.updates} /> : <Typography variant="body2" color="text.secondary">No updates yet.</Typography>}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
};

// Keyed by id: opening a possible duplicate starts fresh, so a note or photo
// prepared for one issue can't be saved to another.
const IssueDetailsPage = () => {
  const { id } = useParams();
  return <IssueDetails key={id} id={id} />;
};

export default IssueDetailsPage;
