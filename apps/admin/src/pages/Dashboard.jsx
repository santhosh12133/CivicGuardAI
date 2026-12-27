import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Box,
  Typography,
  Button,
  Alert,
  Chip,
  Paper,
  IconButton,
  Tooltip,
  Stack,
  TextField,
  MenuItem,
  Link,
  Skeleton,
  TablePagination,
  useMediaQuery,
  InputAdornment,
  ToggleButton,
  ToggleButtonGroup,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { DataGrid } from "@mui/x-data-grid";
import CheckIcon from "@mui/icons-material/Check";
import IssuesIcon from "@mui/icons-material/ListAlt";
import SearchIcon from "@mui/icons-material/Search";
import RefreshIcon from "@mui/icons-material/Refresh";
import DownloadIcon from "@mui/icons-material/FileDownloadOutlined";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
import { issuesAPI, errorText } from "../api/api";
import { useCategories, categoryLabel, statusLabel, STATUSES, PRIORITIES, priorityOf, formatDay, formatDateTime, currentUser, evidenceBadge, referenceOf } from "../categories";
import IssuePhoto from "../components/IssuePhoto";
import StatusChip from "../components/StatusChip";
import EmptyState from "../components/EmptyState";

// Columns the server can sort by, and the name it uses for each direction.
const SORTS = {
  created_at: { desc: "newest", asc: "oldest" },
  priority: { desc: "priority" },
  urgency: { desc: "urgency" },
  due_date: { asc: "due" },
  support_count: { desc: "supported" },
};

// The same orders in a menu: a phone has no column headings to press.
const SORT_CHOICES = [
  { id: "newest", label: "Newest first", field: "created_at", sort: "desc" },
  { id: "urgency", label: "Most urgent first", field: "urgency", sort: "desc" },
  { id: "due", label: "Due soonest first", field: "due_date", sort: "asc" },
  { id: "supported", label: "Most supported first", field: "support_count", sort: "desc" },
  { id: "priority", label: "Highest priority first", field: "priority", sort: "desc" },
  { id: "oldest", label: "Oldest first", field: "created_at", sort: "asc" },
];
const sortModelOf = (id) => SORT_CHOICES.filter((choice) => choice.id === id && id !== "newest").map(({ field, sort }) => ({ field, sort }));

const dueText = (issue) => (issue.due_date ? `Due ${formatDay(issue.due_date)}` : "");

/** One issue on a phone, where a table has no room. */
const IssueRow = ({ issue, categories }) => (
  <Paper component="li" variant="outlined" sx={{ borderRadius: "14px", overflow: "hidden" }}>
    <Box component={RouterLink} to={`/issue/${issue.id}`} sx={{ display: "flex", gap: 1.5, p: 1.5, color: "inherit", textDecoration: "none" }}>
      <IssuePhoto issue={issue} width={76} height={76} />
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography sx={{ fontWeight: 600, lineHeight: 1.35 }}>{issue.title}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>{categoryLabel(categories, issue.category)} · {issue.address || referenceOf(issue)}</Typography>
        <Stack direction="row" sx={{ mt: 1, flexWrap: "wrap", gap: 0.75 }}>
          <StatusChip status={issue.status} />
          {["high", "urgent"].includes(issue.priority) && <Chip size="small" label={priorityOf(issue.priority).label} color={priorityOf(issue.priority).color} />}
          {issue.is_overdue && <Chip size="small" label="Overdue" color="error" />}
        </Stack>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          {[issue.assignee?.name || "Unassigned", dueText(issue)].filter(Boolean).join(" · ")}
        </Typography>
      </Box>
    </Box>
  </Paper>
);

const Filter = ({ label, value, onChange, all, options }) => (
  <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: 0, "& .MuiInputBase-root": { bgcolor: "background.paper" } }}>
    <MenuItem value="">{all}</MenuItem>
    {options.map((option) => <MenuItem key={option.id} value={option.id}>{option.label}</MenuItem>)}
  </TextField>
);

const FilterChip = ({ label, on, onChange }) => (
  <Chip clickable label={label} color={on ? "primary" : "default"} variant={on ? "filled" : "outlined"} icon={on ? <CheckIcon /> : undefined} aria-pressed={on} onClick={() => onChange(!on)} sx={{ bgcolor: on ? undefined : "background.paper" }} />
);

const Dashboard = () => {
  const navigate = useNavigate();
  const phone = useMediaQuery(useTheme().breakpoints.down("sm"));
  const categories = useCategories();
  const [searchParams, setSearchParams] = useSearchParams();
  const [issues, setIssues] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  // Filters live in the URL so the Overview page can link to them.
  const statusFilter = searchParams.get("status") || "";
  const categoryFilter = searchParams.get("category") || "";
  const reviewOnly = searchParams.get("review") === "1";
  const assignedFilter = searchParams.get("assigned") || "";
  const priorityFilter = searchParams.get("priority") || "";
  const overdueOnly = searchParams.get("overdue") === "1";
  const query = searchParams.get("q") || "";
  const myId = currentUser()?.id;
  const [assignees, setAssignees] = useState([]);
  const [search, setSearch] = useState(query);
  const [paging, setPaging] = useState({ page: 0, pageSize: 10 });
  const [sortModel, setSortModel] = useState(() => sortModelOf(searchParams.get("sort")));

  const setFilter = useCallback((key, value) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
    setPaging((current) => ({ ...current, page: 0 }));
  }, [setSearchParams]);

  // Search once typing pauses, not on every key.
  useEffect(() => {
    if (search.trim() === query) return undefined;
    const timer = setTimeout(() => setFilter("q", search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search, query, setFilter]);

  const sort = sortModel.length ? SORTS[sortModel[0].field]?.[sortModel[0].sort] : undefined;
  const filters = {
    ...(statusFilter === "unresolved" ? { unresolved: "true" } : statusFilter && { status: statusFilter }),
    ...(categoryFilter && { category: categoryFilter }),
    ...(reviewOnly && { needs_review: "true" }),
    ...(assignedFilter && { assigned_to: assignedFilter }),
    ...(priorityFilter && { priority: priorityFilter }),
    ...(overdueOnly && { overdue: "true" }),
    ...(query && { q: query }),
  };
  const request = JSON.stringify({ ...filters, ...(sort && { sort }), limit: paging.pageSize, offset: paging.page * paging.pageSize });

  // Only the newest request may fill the table: an earlier one can finish later.
  const inFlight = useRef(null);
  const fetchIssues = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      setLoading(true);
      const params = JSON.parse(request);
      const result = await issuesAPI.list(params, { signal: controller.signal });
      setIssues(result.issues);
      setTotal(result.total);
      setError("");
      // The last issue of the last page was deleted or resolved: step back.
      if (!result.issues.length && params.offset > 0) {
        setPaging((current) => ({ ...current, page: Math.max(0, Math.ceil(result.total / current.pageSize) - 1) }));
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err, "Failed to fetch issues"));
    } finally {
      if (inFlight.current === controller) setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    fetchIssues();
  }, [fetchIssues]);
  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    issuesAPI.assignees().then(setAssignees).catch(() => {});
  }, []);

  const handleExport = async () => {
    try {
      setExporting(true);
      await issuesAPI.exportCsv(filters);
      setError("");
    } catch (err) {
      setError(errorText(err, "Could not export the issues"));
    } finally {
      setExporting(false);
    }
  };

  const filtered = Object.keys(filters).length > 0;
  const clearFilters = () => {
    setSearch("");
    setSearchParams({}, { replace: true });
    setPaging((current) => ({ ...current, page: 0 }));
  };
  const changeSort = (model) => {
    setSortModel(model);
    setPaging((current) => ({ ...current, page: 0 }));
  };

  const columns = [
    {
      field: "thumb",
      headerName: "",
      width: 84,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      renderCell: (params) => <Box sx={{ display: "flex", alignItems: "center", height: "100%" }}><IssuePhoto issue={params.row} width={60} height={44} /></Box>,
    },
    {
      field: "title",
      headerName: "Issue",
      flex: 1,
      minWidth: 300,
      sortable: false,
      renderCell: (params) => (
        <Box sx={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%", lineHeight: 1.35, minWidth: 0 }}>
          <Link component={RouterLink} to={`/issue/${params.row.id}`} color="text.primary" underline="hover" noWrap sx={{ fontWeight: 600 }} title={params.row.title}>
            {params.row.title}
          </Link>
          <Typography variant="caption" color="text.secondary" noWrap>{[referenceOf(params.row), params.row.address].filter(Boolean).join(" · ")}</Typography>
        </Box>
      ),
    },
    {
      field: "category",
      headerName: "Category",
      width: 160,
      sortable: false,
      renderCell: (params) => categoryLabel(categories, params.row.category),
    },
    {
      field: "status",
      headerName: "Status",
      width: 130,
      sortable: false,
      renderCell: (params) => <StatusChip status={params.value} />,
    },
    {
      field: "priority",
      headerName: "Priority",
      width: 110,
      sortingOrder: ["desc", null],
      renderCell: (params) => {
        const priority = priorityOf(params.value);
        // Only what is out of the ordinary gets a colour.
        return ["high", "urgent"].includes(params.value) ? <Chip label={priority.label} color={priority.color} size="small" /> : <Typography variant="body2" color="text.secondary" sx={{ lineHeight: "inherit" }}>{priority.label}</Typography>;
      },
    },
    {
      // Worked out from schools, bus stops, supporters and dates; staff set the priority.
      field: "urgency",
      headerName: "Urgency",
      width: 100,
      type: "number",
      sortingOrder: ["desc", null],
      valueFormatter: (value) => (value === null || value === undefined ? "—" : value),
    },
    {
      field: "assignee",
      headerName: "Assigned to",
      width: 160,
      sortable: false,
      valueGetter: (value) => value?.name || "",
      renderCell: (params) =>
        params.row.assignee ? params.row.assignee.name : <Typography variant="body2" color="text.secondary" sx={{ lineHeight: "inherit" }}>Unassigned</Typography>,
    },
    {
      field: "due_date",
      headerName: "Due",
      width: 130,
      sortingOrder: ["asc", null],
      renderCell: (params) =>
        params.row.due_date ? (
          <Typography variant="body2" color={params.row.is_overdue ? "error" : "text.primary"} sx={{ fontWeight: params.row.is_overdue ? 700 : 400, lineHeight: "inherit" }}>
            {formatDay(params.row.due_date)}
          </Typography>
        ) : params.row.is_overdue ? (
          <Chip label="Overdue" color="error" size="small" />
        ) : "—",
    },
    {
      field: "needs_review",
      headerName: "Evidence",
      width: 195,
      sortable: false,
      valueGetter: (_, row) => evidenceBadge(row).label,
      renderCell: (params) => {
        const badge = evidenceBadge(params.row);
        return <Chip label={badge.label} color={badge.color} size="small" variant="outlined" />;
      },
    },
    {
      field: "support_count",
      headerName: "Supporters",
      width: 115,
      type: "number",
      sortingOrder: ["desc", null],
    },
    {
      field: "reporter",
      headerName: "Reported by",
      width: 150,
      sortable: false,
      renderCell: (params) => params.row.reporter?.name || "—",
    },
    {
      field: "created_at",
      headerName: "Reported",
      width: 190,
      renderCell: (params) => formatDateTime(params.row.created_at || params.row.createdAt),
    },
  ];

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, gap: 1 }}>
        <Box>
          <Typography variant="h4" component="h1">Issues</Typography>
          <Typography variant="body2" color="text.secondary">{total === 1 ? "1 issue" : `${total.toLocaleString("en-IN")} issues`}</Typography>
        </Box>
        <Stack direction="row" alignItems="center" sx={{ gap: 0.5 }}>
          <Tooltip title="Refresh">
            <IconButton onClick={fetchIssues} aria-label="Refresh">
              <RefreshIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Save these issues as a spreadsheet">
            <span>
              <Button variant="outlined" startIcon={<DownloadIcon />} onClick={handleExport} disabled={exporting || !total}>
                {exporting ? "Exporting…" : "Export CSV"}
              </Button>
            </span>
          </Tooltip>
        </Stack>
      </Stack>

      {/* On a narrow screen the row scrolls sideways instead of breaking up. */}
      <Box sx={{ overflowX: "auto", mb: 1.5, mx: { xs: -2, sm: 0 }, px: { xs: 2, sm: 0 }, scrollbarWidth: "none" }}>
        <ToggleButtonGroup size="small" exclusive value={statusFilter} onChange={(_, value) => value !== null && setFilter("status", value)} aria-label="Status" sx={{ bgcolor: "background.paper" }}>
          {[["", "All"], ["unresolved", "Unresolved"], ...STATUSES.map((status) => [status, statusLabel(status)])].map(([value, label]) => (
            <ToggleButton key={label} value={value} sx={{ px: 1.75, whiteSpace: "nowrap" }}>{label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>

      <Box role="search" sx={{ display: "grid", gap: 1.25, mb: 1.5, gridTemplateColumns: { xs: "1fr 1fr", md: "minmax(240px, 2fr) repeat(4, minmax(130px, 1fr))" } }}>
        <TextField
          size="small"
          placeholder="Search by title, place, person or number"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          slotProps={{ htmlInput: { "aria-label": "Search issues", maxLength: 100 }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          sx={{ gridColumn: { xs: "1 / -1", md: "auto" }, "& .MuiInputBase-root": { bgcolor: "background.paper" } }}
        />
        <Filter label="Category" value={categoryFilter} onChange={(value) => setFilter("category", value)} all="All categories" options={categories} />
        <Filter label="Assigned to" value={assignedFilter} onChange={(value) => setFilter("assigned", value)} all="Anyone"
          options={[{ id: "me", label: "Me" }, { id: "none", label: "Unassigned" }, ...assignees.filter((a) => a.id !== myId).map((a) => ({ id: a.id, label: a.name }))]} />
        <Filter label="Priority" value={priorityFilter} onChange={(value) => setFilter("priority", value)} all="Any priority" options={PRIORITIES} />
        <TextField select size="small" label="Order" value={SORT_CHOICES.find((choice) => choice.field === sortModel[0]?.field && choice.sort === sortModel[0]?.sort)?.id || "newest"}
          onChange={(e) => changeSort(sortModelOf(e.target.value))} sx={{ minWidth: 0, "& .MuiInputBase-root": { bgcolor: "background.paper" } }}>
          {SORT_CHOICES.map((choice) => <MenuItem key={choice.id} value={choice.id}>{choice.label}</MenuItem>)}
        </TextField>
      </Box>
      <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", alignItems: "center", mb: 2 }}>
        <FilterChip label="Overdue" on={overdueOnly} onChange={(on) => setFilter("overdue", on ? "1" : "")} />
        <FilterChip label="Needs review" on={reviewOnly} onChange={(on) => setFilter("review", on ? "1" : "")} />
        {filtered && <Button size="small" onClick={clearFilters}>Clear filters</Button>}
      </Stack>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {!loading && !error && !total ? (
        <EmptyState icon={IssuesIcon} title={filtered ? "No issues match these filters" : "No reports yet"} action={filtered && <Button variant="outlined" onClick={clearFilters}>Show all issues</Button>}>
          {filtered ? "Try fewer filters, or another word." : "What residents report in the CivicFix app appears here."}
        </EmptyState>
      ) : phone ? (
        <>
          <Stack component="ul" spacing={1.25} aria-label="Issues" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {loading && !issues.length && [0, 1, 2].map((key) => <Skeleton key={key} component="li" variant="rounded" height={124} sx={{ borderRadius: "14px" }} />)}
            {issues.map((issue) => <IssueRow key={issue.id} issue={issue} categories={categories} />)}
          </Stack>
          {total > 0 && (
            <TablePagination component="div" count={total} page={paging.page} rowsPerPage={paging.pageSize} rowsPerPageOptions={[]}
              onPageChange={(_, page) => setPaging((current) => ({ ...current, page }))} />
          )}
        </>
      ) : (
        <Paper variant="outlined" sx={{ overflow: "hidden", borderRadius: "14px" }}>
          <Box sx={{ display: "flex", flexDirection: "column", minHeight: 420, width: "100%" }}>
            <DataGrid
              rows={issues}
              columns={columns}
              loading={loading}
              rowCount={total}
              paginationMode="server"
              paginationModel={paging}
              onPaginationModelChange={setPaging}
              sortingMode="server"
              sortModel={sortModel}
              onSortModelChange={changeSort}
              filterMode="server"
              disableColumnFilter
              getRowId={(row) => row.id}
              getRowClassName={(params) => (params.row.is_overdue ? "row-overdue" : "")}
              rowHeight={64}
              pageSizeOptions={[10, 25, 50]}
              disableRowSelectionOnClick
              // At most 50 rows per page: render every column so off-screen ones (reached by
              // scrolling sideways) are complete and searchable with the browser's find.
              disableVirtualization
              onRowClick={(params) => navigate(`/issue/${params.row.id}`)}
              localeText={{ noRowsLabel: "No issues match these filters" }}
              sx={{
                border: "none",
                "& .MuiDataGrid-columnHeaderTitle": { fontWeight: 700 },
                "& .MuiDataGrid-row": { cursor: "pointer" },
                "& .row-overdue": { boxShadow: (theme) => `inset 3px 0 0 ${theme.palette.error.main}` },
              }}
            />
          </Box>
        </Paper>
      )}
    </Box>
  );
};

export default Dashboard;
