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
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import DeleteIcon from "@mui/icons-material/Delete";
import RefreshIcon from "@mui/icons-material/Refresh";
import DownloadIcon from "@mui/icons-material/FileDownloadOutlined";
import { useNavigate, useSearchParams } from "react-router-dom";
import { issuesAPI, errorText, thumbUrl } from "../api/api";
import { useCategories, categoryLabel, STATUS_COLORS, STATUSES, PRIORITIES, priorityOf, formatDay, currentUser, evidenceBadge } from "../categories";

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

// Columns the server can sort by, and the name it uses for each direction.
const SORTS = {
  created_at: { desc: "newest", asc: "oldest" },
  priority: { desc: "priority" },
  urgency: { desc: "urgency" },
  due_date: { asc: "due" },
  support_count: { desc: "supported" },
};

const Dashboard = () => {
  const navigate = useNavigate();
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

  // Only admins may delete issues (the API returns 403 for staff).
  const isAdmin = currentUser()?.role === "admin";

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

  const handleDelete = async (id) => {
    if (!window.confirm("Are you sure you want to delete this issue? This action cannot be undone.")) return;
    try {
      setLoading(true);
      await issuesAPI.delete(id);
      await fetchIssues();
    } catch (err) {
      setError(errorText(err, "Failed to delete issue"));
      setLoading(false);
    }
  };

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
      width: 80,
      sortable: false,
      filterable: false,
      renderCell: (params) =>
        params.row.photo_url ? (
          <img
            src={thumbUrl(params.row.photo_url)}
            loading="lazy"
            onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
            alt=""
            style={{ width: 56, height: 40, objectFit: "cover", borderRadius: 6, marginTop: 6 }}
          />
        ) : null,
    },
    { field: "title", headerName: "Title", flex: 1, minWidth: 220, sortable: false },
    {
      field: "actions",
      headerName: "",
      width: isAdmin ? 124 : 80,
      sortable: false,
      filterable: false,
      disableColumnMenu: true,
      renderCell: (params) => (
        <Box sx={{ display: "flex", gap: 0.5, alignItems: "center", height: "100%" }}>
          <Button size="small" variant="outlined" onClick={() => navigate(`/issue/${params.row.id}`)}>
            View
          </Button>
          {isAdmin && (
            <Tooltip title="Delete issue">
              <IconButton
                size="small"
                color="error"
                aria-label="Delete"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(params.row.id);
                }}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      ),
    },
    {
      field: "category",
      headerName: "Category",
      width: 140,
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
      renderCell: (params) => formatDate(params.row.created_at || params.row.createdAt),
    },
  ];

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexWrap: "wrap", gap: 1 }}>
        <Typography variant="h4" component="h1">
          Issues
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: "wrap", gap: 1 }}>
          <TextField
            size="small"
            placeholder="Search issues..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            inputProps={{ "aria-label": "Search issues", maxLength: 100 }}
          />
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setFilter("status", e.target.value)}
            sx={{ minWidth: 140 }}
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
            sx={{ minWidth: 170 }}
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
            sx={{ minWidth: 160 }}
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
            sx={{ minWidth: 130 }}
          >
            <MenuItem value="">Any priority</MenuItem>
            {PRIORITIES.map((p) => <MenuItem key={p.id} value={p.id}>{p.label}</MenuItem>)}
          </TextField>
          <Button
            variant={overdueOnly ? "contained" : "outlined"}
            color={overdueOnly ? "error" : "inherit"}
            size="small"
            onClick={() => setFilter("overdue", overdueOnly ? "" : "1")}
          >
            {overdueOnly ? "Overdue only" : "Show overdue"}
          </Button>
          <Button
            variant={reviewOnly ? "contained" : "outlined"}
            color={reviewOnly ? "error" : "inherit"}
            size="small"
            onClick={() => setFilter("review", reviewOnly ? "" : "1")}
          >
            {reviewOnly ? "Needs Review only" : "Show Needs Review"}
          </Button>
          <Tooltip title="Save these issues as a spreadsheet">
            <span>
              <Button size="small" variant="outlined" color="inherit" startIcon={<DownloadIcon />} onClick={handleExport} disabled={exporting || !total}>
                {exporting ? "Exporting…" : "Export CSV"}
              </Button>
            </span>
          </Tooltip>
          <Tooltip title="Refresh">
            <IconButton onClick={fetchIssues} aria-label="Refresh">
              <RefreshIcon />
            </IconButton>
          </Tooltip>
        </Stack>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: { xs: 1, md: 2 }, borderRadius: 3 }}>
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
            rowHeight={56}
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
    </Box>
  );
};

export default Dashboard;
