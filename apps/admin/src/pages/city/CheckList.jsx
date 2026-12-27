import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, Link, MenuItem, Paper, Skeleton, Stack,
  TablePagination, TextField, Typography, useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import CityIcon from "@mui/icons-material/AccountBalanceOutlined";
import CloseIcon from "@mui/icons-material/Close";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { cityAPI, errorText, thumbUrl } from "../../api/api";
import { categoryLabel, formatDay, localDate, useCategories } from "../../categories";
import { READINGS, REASONS, VISIT_RESULTS, count, mapsLink, number } from "../../city";
import EmptyState from "../../components/EmptyState";
import MarkedNote from "../../components/MarkedNote";
import HandoverCard from "../../components/HandoverCard";
import VisitDialog from "../../components/VisitDialog";
import { LanguageSwitch } from "../../components/NoticeDialog";
import { printLetter, printTable, saveFile } from "../../files";

const day = (time) => formatDay(localDate(new Date(time)));

/** The case: the note with the words that decided, a message to approve or reject, and the visit. */
const CaseDialog = ({ id, onClose, onChanged }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const categories = useCategories();
  const [record, setRecord] = useState(null);
  const [lang, setLang] = useState("en");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [visiting, setVisiting] = useState(false);
  const [copied, setCopied] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const show = useCallback((data) => {
    setRecord(data);
    setText(data.drafts?.en || "");
    setLang("en");
  }, []);
  useEffect(() => {
    cityAPI.record(id).then(show).catch((err) => setError(errorText(err, "Could not open this complaint")));
  }, [id, show]);

  const decide = async (decision) => {
    try {
      setBusy(true);
      show(await cityAPI.decide(id, { decision, reason: reason.trim(), text: text.trim(), lang }));
      setError("");
      setRejecting(false);
      onChanged();
    } catch (err) {
      setError(errorText(err, "Could not save the decision"));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (what, content) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(what);
    } catch {
      setError("The browser did not allow copying. Select the text and copy it yourself.");
    }
  };

  const why = record?.check_reason && REASONS[record.check_reason];
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" fullScreen={phone} aria-labelledby="case-title">
      <DialogTitle id="case-title" sx={{ pr: 7 }}>
        {record ? `Complaint ${record.ref}` : "Complaint"}
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: "absolute", right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent>
        {!record && !error && <Stack alignItems="center" sx={{ py: 5 }}><CircularProgress /></Stack>}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {saved && <Alert severity="success" sx={{ mb: 2 }}>{saved}</Alert>}
        {record && (
          <Stack spacing={2}>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
              {why && <Chip size="small" label={why.label} color={why.color} />}
              <Chip size="small" variant="outlined" label={categoryLabel(categories, record.category)} />
              {record.agency && <Chip size="small" variant="outlined" label={record.agency} />}
            </Stack>
            {why && <Typography variant="body2" color="text.secondary">{why.hint}</Typography>}
            <Box>
              <Typography sx={{ overflowWrap: "anywhere" }}>{[record.address, record.ward].filter(Boolean).join(", ")}</Typography>
              <Typography variant="body2" color="text.secondary">
                Reported {formatDay(record.filed_on)}. {record.closed_on ? `Closed ${formatDay(record.closed_on)}.` : "The file has no closing date."}{" "}
                <Link href={mapsLink(record)} target="_blank" rel="noreferrer">{record.latitude === null ? "Search on the map" : "Directions"}</Link>
              </Typography>
            </Box>
            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="body2" color="text.secondary">Closing note{record.reading ? `, read as: ${READINGS[record.reading]}` : ""}</Typography>
              <Typography>{record.note ? <MarkedNote note={record.note} marks={record.marks} /> : "No note."}</Typography>
            </Paper>
            {record.resident_fixed !== null && (
              <Alert severity={record.resident_fixed ? "success" : "warning"}>
                Asked by the helpline on {formatDay(record.resident_on)}, the resident said: {record.resident_fixed ? "it is fixed" : "it is not fixed"}.
              </Alert>
            )}
            {record.earlier_closures.length > 0 && (
              <Alert severity="warning">
                Repaired here before: {record.earlier_closures.map((item) => `${item.days_before} days earlier (${item.ref}${item.contractor ? `, ${item.contractor}` : ""})`).join("; ")}.
                Check who is liable before the city pays again.
              </Alert>
            )}
            {record.risk !== null && (
              <Alert severity={record.check_reason === "high_risk" ? "warning" : "info"}>
                About {Math.round(record.risk * 100)} in 100 such repairs are reported again within 90 days. {record.risk_reasons?.length > 0 && `${record.risk_reasons.join(". ")}.`}
              </Alert>
            )}
            {(record.contractor || record.works.length > 0) && (
              <Box>
                <Typography variant="body2" color="text.secondary">Who made the road here</Typography>
                {record.contractor && <Typography variant="body2">{record.contractor}{record.liable_until ? `, liable until ${formatDay(record.liable_until)}` : ""} (from this file)</Typography>}
                {record.works.map((work) => (
                  <Typography variant="body2" key={work.id}>
                    {work.contractor}, job {work.job_code}, finished {formatDay(work.completed_on)}
                    {work.liable_until ? `, ${work.liable ? "liable until" : "liability ended"} ${formatDay(work.liable_until)}` : ""}{work.distance_m !== null ? `, ${work.distance_m} m away` : ""}
                  </Typography>
                ))}
              </Box>
            )}

            {record.visits.map((visit) => (
              <Stack key={visit.id} direction="row" spacing={1.5}>
                {visit.photo_url && (
                  <Link href={visit.photo_url} target="_blank" rel="noreferrer">
                    <Box component="img" src={thumbUrl(visit.photo_url)} alt="Photo of the visit" sx={{ width: 84, height: 84, objectFit: "cover", borderRadius: 1.5, display: "block" }} />
                  </Link>
                )}
                <Box>
                  <Chip size="small" variant="outlined" label={VISIT_RESULTS[visit.result].short} color={VISIT_RESULTS[visit.result].color} />
                  {visit.note && <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>{visit.note}</Typography>}
                  <Typography variant="caption" color="text.secondary" component="div">
                    {[day(visit.visited_at), visit.visited_by?.name || "Removed account", visit.photo_no && `photo ${visit.photo_no}`, visit.distance_m !== null && `${visit.distance_m} m from the place`].filter(Boolean).join(" · ")}
                  </Typography>
                </Box>
              </Stack>
            ))}
            {record.issue_id && (
              <Alert severity={record.handed_over === "confirmed" ? "success" : "warning"} action={<Button component={RouterLink} to={`/issue/${record.issue_id}`} color="inherit" size="small">Open issue</Button>}>
                {record.handed_over === "confirmed"
                  ? "They repaired it. It is looked at again after 30 and 90 days."
                  : "The damage is there. An issue was opened: send the letter or pass it to the agency from there."}
              </Alert>
            )}
            {record.decision && (
              <Alert severity={record.decision === "approved" ? "success" : "info"}>
                {record.decision === "approved" ? "Message approved" : "Message rejected"} by {record.decided_by?.name || "a removed account"} on {day(record.decided_at)}.{record.decision_reason ? ` ${record.decision_reason}` : ""}
              </Alert>
            )}

            <HandoverCard record={record} onSaved={(data, message) => { show(data); setSaved(message); setError(""); onChanged(); }} onError={(message) => { setError(message); setSaved(""); }} />

            {record.drafts && !record.decision && !record.issue_id && (
              <>
                <Divider />
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ flexWrap: "wrap", gap: 1 }}>
                  <Typography sx={{ fontWeight: 600 }}>Message to the office</Typography>
                  <LanguageSwitch value={lang} onChange={(next) => { setLang(next); setText(record.drafts[next]); setCopied(""); }} />
                </Stack>
                {lang === "kn" && <Alert severity="info">Please have the Kannada text read by someone who writes it well before you send it the first time.</Alert>}
                <TextField label="Text" value={text} onChange={(e) => { setText(e.target.value); setCopied(""); }} multiline minRows={4} fullWidth
                  helperText="CivicFix sends nothing. Approve it, copy it and send it yourself." slotProps={{ htmlInput: { maxLength: 5000, lang } }} />
                {rejecting && (
                  <TextField label="Why is this message rejected?" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
                )}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      {record && (
        <DialogActions sx={{ px: 3, pb: 2.5, flexWrap: "wrap", gap: 1 }}>
          <Button variant={record.check_reason ? "outlined" : "contained"} onClick={() => setVisiting(true)}>Record visit</Button>
          <Button onClick={() => copy("link", `${window.location.origin}/city/visit/${record.id}`)} sx={{ mr: "auto" }}>{copied === "link" ? "Link copied" : "Link for the visitor"}</Button>
          {record.drafts && !record.decision && !record.issue_id && (rejecting ? (
            <>
              <Button onClick={() => setRejecting(false)}>Back</Button>
              <Button variant="contained" color="error" onClick={() => decide("rejected")} disabled={busy || !reason.trim()}>Reject the message</Button>
            </>
          ) : (
            <>
              <Button color="error" onClick={() => setRejecting(true)}>Reject</Button>
              <Button onClick={() => printLetter(`Complaint ${record.ref}`, text)} disabled={!text.trim()}>Print or save as PDF</Button>
              <Button variant="outlined" onClick={() => copy("text", text)}>{copied === "text" ? "Copied" : "Copy"}</Button>
              <Button variant="contained" onClick={() => decide("approved")} disabled={busy || !text.trim()}>Approve</Button>
            </>
          ))}
        </DialogActions>
      )}
      {visiting && (
        <VisitDialog
          subtitle={[record.kind_text, record.address || record.ward].filter(Boolean).join(" · ")} results={VISIT_RESULTS} askPhotoNumber
          noteHelp={(result) => (result === "damage" ? "Citizens see the note and the photo in the new issue." : "Only staff see this.")}
          hintFor={(result) => result === "damage" && "Saving opens an issue at this place, so that it gets repaired and watched."}
          onClose={() => setVisiting(false)}
          onSave={async (seen) => { show(await cityAPI.visit(record.id, seen)); setVisiting(false); onChanged(); }}
        />
      )}
    </Dialog>
  );
};

const Row = ({ record, categories, onOpen }) => {
  const why = REASONS[record.check_reason];
  return (
    <Paper component="li" variant="outlined" sx={{ p: 2, borderRadius: "14px" }} aria-label={`Complaint ${record.ref}`}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 0.75 }}>
            {why && <Chip size="small" label={why.label} color={why.color} />}
            <Chip size="small" variant="outlined" label={categoryLabel(categories, record.category)} />
            {record.agency && <Chip size="small" variant="outlined" label={record.agency} />}
            {record.visit_result && <Chip size="small" label={VISIT_RESULTS[record.visit_result].short} color={VISIT_RESULTS[record.visit_result].color} />}
            {record.handed_over && <Chip size="small" label={record.handed_over === "open" ? "With another agency" : "Repaired by the agency"} color={record.handed_over === "open" ? "info" : "success"} />}
            {record.decision && <Chip size="small" label={record.decision === "approved" ? "Message approved" : "Message rejected"} />}
          </Stack>
          <Typography sx={{ overflowWrap: "anywhere", fontWeight: 600 }}>{record.note || "No closing note"}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {[record.ref, record.address, record.ward, `reported ${formatDay(record.filed_on)}`, record.risk !== null && `${Math.round(record.risk * 100)} in 100 come back`].filter(Boolean).join(" · ")}
          </Typography>
        </Box>
        <Button variant="outlined" size="small" onClick={() => onOpen(record.id)} sx={{ alignSelf: { xs: "flex-start", sm: "center" }, flexShrink: 0 }}>Open</Button>
      </Stack>
    </Paper>
  );
};

/** The list to check: the most telling reason first. */
const CheckList = ({ summary, refresh, openTab, isAdmin }) => {
  const categories = useCategories();
  const [params, setParams] = useSearchParams();
  const filter = (name) => params.get(name) || "";
  const [list, reason, category, ward, q, open] = ["list", "reason", "category", "ward", "q", "open"].map(filter);
  const [search, setSearch] = useState(q);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const set = (name, value) => {
    if (name !== "open") { setPage(0); setData(null); }
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value); else next.delete(name);
      return next;
    }, { replace: true });
  };
  const filters = useMemo(() => Object.fromEntries(Object.entries({ list, reason, category, ward, q }).filter(([, value]) => value)), [list, reason, category, ward, q]);
  const load = useCallback((signal) =>
    cityAPI
      .records({ limit: pageSize, offset: page * pageSize, ...filters }, { signal })
      .then((result) => { setData(result); setError(""); })
      .catch((err) => { if (err.code !== "ERR_CANCELED") setError(errorText(err, "Could not load the list")); }),
  [filters, page, pageSize]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const download = async () => {
    try {
      saveFile(await cityAPI.spreadsheet(filters), `places-to-check-${localDate()}.csv`);
    } catch (err) {
      setError(errorText(err, "Could not download the list"));
    }
  };
  const print = () =>
    printTable(`Places to check, ${formatDay(localDate())}`, [ward || "All wards", category && categoryLabel(categories, category), `${count(data.records.length, "place")} of ${number.format(data.total)}`].filter(Boolean).join(" · "), [
      ["Complaint", (row) => row.ref, "12%"],
      ["Place", (row) => [row.address, row.ward, row.latitude !== null && `${row.latitude}, ${row.longitude}`].filter(Boolean).join(", ")],
      ["Problem", (row) => row.kind_text || categoryLabel(categories, row.category), "12%"],
      ["Closed", (row) => (row.closed_on ? formatDay(row.closed_on) : ""), "10%"],
      ["Who made it, or who has it", (row) => row.contractor || row.agency || "", "16%"],
      ["What is there now", () => "", "17%"],
    ], data.records);

  if (summary && !summary.records) {
    return (
      <EmptyState icon={CityIcon} title="Start with the city's file of complaints"
        action={isAdmin && <Button variant="contained" size="large" onClick={() => openTab("files")}>Add a file</Button>}
        steps={[
          { title: "Add the file", text: "The complaints as a spreadsheet (CSV), as the city's own system saves them." },
          { title: "CivicFix reads the closing notes", text: "In English and Kannada. It finds complaints that were closed without a repair." },
          { title: "Look at those places first", text: "The list says why each one is on it. A visit or a message settles it." },
        ]}>
        {isAdmin ? "Complaints can be closed on paper while the street stays broken. CivicFix shows which ones are worth a look." : "Nothing has been added yet. An admin can add the file."}
      </EmptyState>
    );
  }
  return (
    <>
      {summary && !list && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 2 }} role="group" aria-label="Why it is on the list">
          <Chip label={`All ${number.format(summary.waiting)}`} color={reason ? "default" : "primary"} onClick={() => set("reason", "")} />
          {Object.entries(REASONS).filter(([id]) => summary.by_reason[id] > 0).map(([id, { label }]) => (
            <Chip key={id} label={`${label} ${number.format(summary.by_reason[id])}`} color={reason === id ? "primary" : "default"} onClick={() => set("reason", reason === id ? "" : id)} />
          ))}
        </Stack>
      )}
      <Box component="form" onSubmit={(e) => { e.preventDefault(); set("q", search.trim()); }}
        sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "2fr 1fr 1fr 1fr" }, gap: 1.5, mb: 2 }}>
        <TextField size="small" label="Search note, address or number" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search.trim() !== q && set("q", search.trim())} />
        <TextField select size="small" label="Kind" value={category} onChange={(e) => set("category", e.target.value)}>
          <MenuItem value="">All kinds</MenuItem>
          {categories.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Ward" value={ward} onChange={(e) => set("ward", e.target.value)}>
          <MenuItem value="">All wards</MenuItem>
          {[...new Set([...(summary?.wards || []), ...(ward ? [ward] : [])])].map((name) => <MenuItem key={name} value={name}>{name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Show" value={list || "waiting"} onChange={(e) => set("list", e.target.value === "waiting" ? "" : e.target.value)}>
          <MenuItem value="waiting">To check</MenuItem>
          <MenuItem value="agency">With another agency</MenuItem>
          <MenuItem value="handled">Handled</MenuItem>
          <MenuItem value="all">All complaints</MenuItem>
        </TextField>
      </Box>
      {data?.total > 0 && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1, mb: 1.5 }}>
          <Button size="small" onClick={download}>Download as a spreadsheet</Button>
          <Button size="small" onClick={print}>Print this page for the crew</Button>
        </Stack>
      )}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!data && !error && <Stack spacing={1.5}>{[0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={96} />)}</Stack>}
      {data?.records.length === 0 && <Typography color="text.secondary">Nothing here for this choice.</Typography>}
      <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }} aria-label="Complaints">
        {data?.records.map((record) => <Row key={record.id} record={record} categories={categories} onOpen={(id) => set("open", String(id))} />)}
      </Stack>
      {data?.total > 0 && (
        <TablePagination component="div" count={data.total} page={page} rowsPerPage={pageSize} rowsPerPageOptions={[20, 50, 100]}
          onPageChange={(_, next) => { setPage(next); setData(null); }} onRowsPerPageChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); setData(null); }} />
      )}
      {open && <CaseDialog key={open} id={open} onClose={() => set("open", "")} onChanged={() => { load(); refresh(); }} />}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
        {summary ? `Closures of the last 12 months. ${count(summary.visited, "place")} visited so far, damage at ${number.format(summary.damage_found)}.${summary.with_agencies ? ` ${number.format(summary.with_agencies)} with other agencies.` : ""}` : ""}
      </Typography>
    </>
  );
};

export default CheckList;
