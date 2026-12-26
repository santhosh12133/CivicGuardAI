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
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { DataGrid } from "@mui/x-data-grid";
import NoPhotoIcon from "@mui/icons-material/HideImageOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import DownloadIcon from "@mui/icons-material/FileDownloadOutlined";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
import { issuesAPI, errorText, thumbUrl } from "../api/api";
import { useCategories, categoryLabel, STATUS_COLORS, STATUSES, PRIORITIES, priorityOf, formatDay, formatDateTime, currentUser, evidenceBadge, referenceOf } from "../categories";

// Columns the server can sort by, and the name it uses for each direction.
const SORTS = {
  created_at: { desc: "newest", asc: "oldest" },
  priority: { desc: "priority" },
  urgency: { desc: "urgency" },
  due_date: { asc: "due" },
  support_count: { desc: "supported" },
};

const dueText = (issue) => (issue.due_date ? `Due ${formatDay(issue.due_date)}` : "");

const Photo = ({ issue, width, height }) => {
  const [failed, setFailed] = useState(false);
  const shape = { width, height, borderRadius: "8px", flexShrink: 0 };
  return issue.photo_url && !failed ? (
    <Box component="img" src={thumbUrl(issue.photo_url)} loading="lazy" alt="" onError={() => setFailed(true)} sx={{ ...shape, objectFit: "cover", display: "block" }} />
  ) : (
    <Box sx={{ ...shape, bgcolor: "action.hover", color: "text.disabled", display: "flex", alignItems: "center", justifyContent: "center" }}><NoPhotoIcon fontSize="small" /></Box>
  );
};

/** One issue on a phone, where a table has no room. */
const IssueRow = ({ issue, categories }) => (
  <Paper component="li" variant="outlined" sx={{ borderRadius: "14px", overflow: "hidden" }}>
    <Box component={RouterLink} to={`/issue/${issue.id}`} sx={{ display: "flex", gap: 1.5, p: 1.5, color: "inherit", textDecoration: "none" }}>
      <Photo issue={issue} width={76} height={76} />
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography sx={{ fontWeight: 600, lineHeight: 1.35 }}>{issue.title}</Typography>
        <Typography variant="body2" color="text.secondary" noWrap>{categoryLabel(categories, issue.category)} · {issue.address || referenceOf(issue)}</Typography>
        <Stack direction="row" sx={{ mt: 1, flexWrap: "wrap", gap: 0.75 }}>
          <Chip size="small" label={issue.status} color={STATUS_COLORS[issue.status] || "default"} />
          {["high", "urgent"].includes(issue.priority) && <Chip size="small" label={priorityOf(issue.priority).label} color={priorityOf(issue.priority).color} variant="outlined" />}
          {issue.is_overdue && <Chip size="small" label="Overdue" color="error" variant="outlined" />}
        </Stack>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          {[issue.assignee?.name || "Unassigned", dueText(issue)].filter(Boolean).join(" · ")}
        </Typography>
      </Box>
    </Box>
  </Paper>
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
  const [sortModel, setSortModel] = useState([]);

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

  const columns = [
    {
      field: "thumb",
      headerName: "",
      width: 84,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      renderCell: (params) => <Box sx={{ display: "flex", alignItems: "center", height: "100%" }}><Photo issue={params.row} width={60} height={44} /></Box>,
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
      width: 120,
      sortable: false,
      renderCell: (params) => <Chip label={params.value} color={STATUS_COLORS[params.value] || "default"} size="small" />,
    },
    {
      field: "priority",
      headerName: "Priority",
      width: 110,
      sortingOrder: ["desc", null],
      renderCell: (params) => {
        const priority = priorityOf(params.value);
        return <Chip label={priority.label} color={priority.color} size="small" variant={params.value === "urgent" ? "filled" : "outlined"} />;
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
          <Chip label="Overdue" color="error" size="small" variant="outlined" />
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

      <Box role="search" sx={{ display: "grid", gap: 1.25, mb: 2, gridTemplateColumns: { xs: "1fr 1fr", md: "minmax(240px, 2fr) repeat(4, minmax(130px, 1fr))" } }}>
          <TextField
            size="small"
            placeholder="Search by title, place, person or number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            inputProps={{ "aria-label": "Search issues", maxLength: 100 }}
            sx={{ gridColumn: { xs: "1 / -1", md: "auto" } }}
          />
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setFilter("status", e.target.value)}
            sx={{ minWidth: 0 }}
          >
            <MenuItem value="">All statuses</MenuItem>
            <MenuItem value="unresolved">Unresolved</MenuItem>
            {STATUSES.map((status) => (
              <MenuItem key={status} value={status}>{status}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Category"
            value={categoryFilter}
            onChange={(e) => setFilter("category", e.target.value)}
            sx={{ minWidth: 0 }}
          >
            <MenuItem value="">All categories</MenuItem>
            {categories.map((category) => (
              <MenuItem key={category.id} value={category.id}>{category.label}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Assigned to"
            value={assignedFilter}
            onChange={(e) => setFilter("assigned", e.target.value)}
            sx={{ minWidth: 0 }}
          >
            <MenuItem value="">Anyone</MenuItem>
            <MenuItem value="me">Me</MenuItem>
            <MenuItem value="none">Unassigned</MenuItem>
            {assignees.filter((a) => a.id !== myId).map((a) => (
              <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Priority"
            value={priorityFilter}
            onChange={(e) => setFilter("priority", e.target.value)}
            sx={{ minWidth: 0 }}
          >
            <MenuItem value="">Any priority</MenuItem>
            {PRIORITIES.map((p) => <MenuItem key={p.id} value={p.id}>{p.label}</MenuItem>)}
          </TextField>
        <Stack direction="row" sx={{ gridColumn: "1 / -1", gap: 1, flexWrap: "wrap" }}>
          <Button
            variant={overdueOnly ? "contained" : "outlined"}
            color={overdueOnly ? "error" : "primary"}
            aria-pressed={overdueOnly}
            onClick={() => setFilter("overdue", overdueOnly ? "" : "1")}
          >
            {overdueOnly ? "Overdue only" : "Show overdue"}
          </Button>
          <Button
            variant={reviewOnly ? "contained" : "outlined"}
            color={reviewOnly ? "error" : "primary"}
            aria-pressed={reviewOnly}
            onClick={() => setFilter("review", reviewOnly ? "" : "1")}
          >
            {reviewOnly ? "Needs review only" : "Show needs review"}
          </Button>
        </Stack>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {phone ? (
        <>
          <Stack component="ul" spacing={1.25} aria-label="Issues" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {loading && !issues.length && [0, 1, 2].map((key) => <Skeleton key={key} component="li" variant="rounded" height={124} sx={{ borderRadius: "14px" }} />)}
            {issues.map((issue) => <IssueRow key={issue.id} issue={issue} categories={categories} />)}
          </Stack>
          {!loading && !issues.length && <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>No issues match these filters</Typography>}
          {total > 0 && (
            <TablePagination component="div" count={total} page={paging.page} rowsPerPage={paging.pageSize} rowsPerPageOptions={[]}
              onPageChange={(_, page) => setPaging((current) => ({ ...current, page }))} />
          )}
        </>
      ) : (
        <Paper variant="outlined" sx={{ overflow: "hidden", borderRadius: "14px" }}>
          <Box sx={{ height: 640, width: "100%" }}>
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
              onSortModelChange={(model) => {
                setSortModel(model);
                setPaging((current) => ({ ...current, page: 0 }));
              }}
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
