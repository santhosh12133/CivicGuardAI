import React, { useEffect, useState } from "react";
import {
  Alert, Box, Link, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TablePagination, TableRow, TextField, Typography,
} from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import ActivityIcon from "@mui/icons-material/HistoryOutlined";
import EmptyState from "../components/EmptyState";
import { auditAPI, issuesAPI, errorText } from "../api/api";
import { formatDay, priorityOf } from "../categories";
import { VISIT_RESULTS } from "../city";
import { RESPONSIBLE_TYPES, RESULTS, checkTitle } from "../repairs";

const ACTIONS = {
  "staff.created": "Added a staff account",
  "staff.role_changed": "Changed a role",
  "staff.password_reset": "Reset a password",
  "account.deleted": "Account deleted by its owner",
  "issue.triaged": "Changed internal details",
  "issue.reviewed": "Reviewed evidence",
  "issue.deleted": "Deleted an issue",
  "issues.exported": "Exported issues",
  "repair.checked": "Checked a repair",
  "repair.check_planned": "Planned a repair check",
  "notice.sent": "Sent a notice",
  "notice.rejected": "Rejected a draft notice",
  "handover.sent": "Passed to another agency",
  "handover.updated": "Changed a hand-over",
  "handover.confirmed": "Agency confirmed a repair",
  "handover.returned": "Agency sent it back",
  "city.file_read": "Read a city file",
  "city.file_removed": "Took back a city file",
  "city.exported": "Downloaded the list to check",
  "data.handed_out": "Copied all records in open formats",
  "city.draft_approved": "Approved a message",
  "city.draft_rejected": "Rejected a message",
  "city.visited": "Visited a closed complaint",
  "settings.note_rules": "Changed the note rules",
  "settings.rain": "Entered rain",
  "risk.learned": "Had the prediction learn",
  "trial.started": "Started a ward trial",
  "trial.finished": "Finished a ward trial",
};

const describe = ({ action, details }, people) => {
  if (!details) return "";
  const person = (id) => (id ? people[id] || "someone no longer on the staff" : "nobody");
  if (action === "staff.created") return `As ${details.role}`;
  if (action === "staff.role_changed") return `From ${details.from} to ${details.to}`;
  if (action === "issue.reviewed") return details.needs_review ? "Sent back for review" : "Marked as reviewed";
  if (action === "issue.deleted") return `It was ${details.status}`;
  if (action === "issues.exported") return `${details.rows} ${details.rows === 1 ? "issue" : "issues"}`;
  if (action === "repair.checked") return `${RESULTS[details.result]?.short || details.result} (${checkTitle(details)})`;
  if (action === "repair.check_planned") return `For ${formatDay(details.due_on)}${details.reason ? `: ${details.reason}` : ""}`;
  if (action === "notice.sent") return `To ${details.to}`;
  if (action === "notice.rejected" || action === "city.draft_rejected") return details.reason;
  if (action.startsWith("handover.")) return [details.agency, details.reference, details.note].filter(Boolean).join(", ");
  if (action === "city.file_removed") return `${details.removed} rows removed, ${details.kept} kept`;
  if (action === "city.exported") return `${details.rows} ${details.rows === 1 ? "complaint" : "complaints"}`;
  if (action === "data.handed_out") return `${details.photos} photos and all tables`;
  if (action === "city.file_read") return details.kind[0].toUpperCase() + details.kind.slice(1);
  if (action === "city.draft_approved") return details.text;
  if (action === "city.visited") return details.trial ? "In a trial: sealed until it is finished" : VISIT_RESULTS[details.result]?.label;
  if (action === "settings.note_rules") return details.reset ? "Back to the first version" : `${details.characters} characters`;
  if (action === "settings.rain") return `${details.mm} mm`;
  if (action === "trial.started") return `Seal ${details.seal.slice(0, 12)}…`;
  if (action === "trial.finished") return [details.not_visited > 0 && `${details.not_visited} places not visited`, details.reason].filter(Boolean).join(": ");
  if (action === "issue.triaged") {
    const { assigned_to: assigned, priority, due_date: due, responsible_type: type, responsible_name: name, liable_until: until } = details;
    const party = type && (RESPONSIBLE_TYPES.find((item) => item.id === type.to)?.label.toLowerCase() || "not recorded");
    return [
      assigned && `assigned to ${person(assigned.to)} (was ${person(assigned.from)})`,
      priority && `priority ${priorityOf(priority.to).label} (was ${priorityOf(priority.from).label})`,
      due && (due.to ? `due ${formatDay(due.to)}` : "due date removed"),
      (type || name) && `responsible: ${[party, name && (name.to || "no name")].filter(Boolean).join(", ")}`,
      until && (until.to ? `liable until ${formatDay(until.to)}` : "liability date removed"),
    ].filter(Boolean).join("; ").replace(/^./, (first) => first.toUpperCase());
  }
  return "";
};

const Activity = () => {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState(null);
  const [people, setPeople] = useState({});
  const [error, setError] = useState("");

  useEffect(() => {
    issuesAPI.assignees().then((list) => setPeople(Object.fromEntries(list.map((p) => [p.id, p.name])))).catch(() => {});
  }, []);

  useEffect(() => {
    let current = true;
    auditAPI
      .list({ limit: pageSize, offset: page * pageSize, ...(action && { action }) })
      .then((result) => {
        if (!current) return;
        setData(result);
        setError("");
      })
      .catch((err) => current && setError(errorText(err, "Could not load the activity log")));
    return () => { current = false; };
  }, [action, page, pageSize]);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} sx={{ mb: 2, gap: 2 }}>
        <Box>
          <Typography variant="h4" component="h1">Activity</Typography>
          <Typography variant="body2" color="text.secondary">
            What staff changed that citizens don&apos;t see. Entries can&apos;t be edited or removed here.
          </Typography>
        </Box>
        <TextField
          select size="small" label="Show" value={action} sx={{ minWidth: 240 }}
          onChange={(e) => { setAction(e.target.value); setPage(0); }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        >
          <MenuItem value="">Everything</MenuItem>
          {Object.entries(ACTIONS).map(([id, label]) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
        </TextField>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {data?.total === 0 ? (
        <EmptyState icon={ActivityIcon} title={action ? "Nothing of this kind yet" : "Nothing recorded yet"}>
          Who assigned an issue, changed a priority, added staff or sent a notice: it is written down here, with the time.
        </EmptyState>
      ) : (
      <Paper variant="outlined" sx={{ borderRadius: "14px", overflow: "hidden" }}>
        <TableContainer>
          {/* On a phone every entry is a block with its facts below each other. */}
          <Table aria-label="Activity" sx={{ display: { xs: "block", md: "table" }, "& tbody": { display: { xs: "block", md: "table-row-group" } }, "& tbody tr": { display: { xs: "block", md: "table-row" }, py: { xs: 1.5, md: 0 }, borderBottom: { xs: 1, md: 0 }, borderColor: "divider" }, "& tbody td": { display: { xs: "block", md: "table-cell" }, py: { xs: 0.25, md: 1.5 }, borderBottom: { xs: 0, md: 1 }, borderColor: "divider" }, "& tbody td:empty": { display: { xs: "none", md: "table-cell" } } }}>
            <TableHead sx={{ display: { xs: "none", md: "table-header-group" } }}>
              <TableRow>
                <TableCell>When</TableCell>
                <TableCell>Who</TableCell>
                <TableCell>What</TableCell>
                <TableCell>On</TableCell>
                <TableCell>Details</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {!data && !error && [0, 1, 2].map((key) => (
                <TableRow key={key}><TableCell colSpan={5}><Skeleton /></TableCell></TableRow>
              ))}
              {data?.entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{new Date(entry.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</TableCell>
                  <TableCell>{entry.actor?.name || "—"}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{ACTIONS[entry.action] || entry.action}</TableCell>
                  <TableCell sx={{ overflowWrap: "anywhere" }}>
                    {entry.target?.type === "issue" && entry.action !== "issue.deleted" ? (
                      <Link component={RouterLink} to={`/issue/${entry.target.id}`}>{entry.target.label}</Link>
                    ) : entry.target?.type === "trial" ? (
                      <Link component={RouterLink} to={`/trials/${entry.target.id}`}>{entry.target.label}</Link>
                    ) : entry.target?.label || "—"}
                  </TableCell>
                  <TableCell>{describe(entry, people)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={data?.total ?? 0}
          page={page}
          rowsPerPage={pageSize}
          rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(_, next) => setPage(next)}
          onRowsPerPageChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}
        />
      </Paper>
      )}
    </Box>
  );
};

export default Activity;
