import React, { useEffect, useState } from "react";
import {
  Box,
  Typography,
  Paper,
  CircularProgress,
  Alert,
  LinearProgress,
  Stack,
  Button,
  ButtonBase,
  Skeleton,
  ToggleButton,
  ToggleButtonGroup,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import NextIcon from "@mui/icons-material/ChevronRight";
import OverdueIcon from "@mui/icons-material/EventBusyOutlined";
import UnassignedIcon from "@mui/icons-material/PersonOffOutlined";
import ReviewIcon from "@mui/icons-material/ImageSearchOutlined";
import ChecksIcon from "@mui/icons-material/FactCheckOutlined";
import MineIcon from "@mui/icons-material/AssignmentIndOutlined";
import { BarChart } from "@mui/x-charts/BarChart";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { issuesAPI } from "../api/api";
import { useCategories, categoryLabel, localDate, formatDay, statusLabel, PRIORITIES, STATUSES } from "../categories";
import { STATUS_HEX, PRIORITY_HEX } from "../theme/theme";
import { responsibleText } from "../repairs";
import IssuePhoto from "../components/IssuePhoto";
import StatusChip from "../components/StatusChip";

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

const formatHours = (hours) => {
  if (hours === null || hours === undefined) return "—";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
};

const StatCard = ({ label, value, hint, icon, alarming, onClick }) => (
  <ButtonBase
    onClick={onClick}
    aria-label={`${label}: ${value}`}
    sx={{
      display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "flex-start", textAlign: "left", p: 2, borderRadius: "14px", border: 1, borderColor: "divider", bgcolor: "background.paper",
      transition: "border-color .15s",
      "&:hover, &.Mui-focusVisible": { borderColor: "primary.main" },
    }}
  >
    <Stack direction="row" alignItems="center" spacing={1} sx={{ color: alarming && value > 0 ? "error.main" : "text.secondary", "& svg": { fontSize: 20 } }}>
      {icon}
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{label}</Typography>
    </Stack>
    <Typography variant="h4" component="p" sx={{ mt: 0.75, fontVariantNumeric: "tabular-nums" }} data-testid={`stat-${label}`}>{value}</Typography>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.4, mt: 0.25 }}>{hint}</Typography>
  </ButtonBase>
);

/** Days, or weeks when there are too many days to tell apart. */
const columnsFor = (daily) => {
  if (daily.length <= 31) return { unit: "day", rows: daily };
  const weeks = [];
  // From the end, so that the newest week is a full one.
  for (let end = daily.length; end > 0; end -= 7) {
    const week = daily.slice(Math.max(0, end - 7), end);
    weeks.unshift({ date: week[0].date, reported: week.reduce((n, d) => n + d.reported, 0), resolved: week.reduce((n, d) => n + d.resolved, 0) });
  }
  return { unit: "week", rows: weeks };
};

const Panel = ({ title, subtitle, action, children, sx }) => (
  <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px", minWidth: 0, ...sx }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1.5, gap: 1 }}>
      <Box>
        <Typography variant="h6" component="h2">{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
    {children}
  </Paper>
);

/** How all issues are spread over the three states; each row opens its list. */
const StatusPanel = ({ stats, onOpen }) => {
  const rows = STATUSES.map((status) => ({ status, count: stats.byStatus[status] || 0 }));
  return (
    <Panel title="All issues" action={<Typography variant="h5" component="p" data-testid="stat-Total issues">{stats.total}</Typography>}>
      <Box role="img" aria-label={rows.map((row) => `${statusLabel(row.status)} ${row.count}`).join(", ")} sx={{ display: "flex", gap: "2px", height: 14, borderRadius: "7px", overflow: "hidden", bgcolor: "action.hover", mb: 1.5 }}>
        {rows.filter((row) => row.count > 0).map((row) => <Box key={row.status} sx={{ flexGrow: row.count, flexBasis: 0, minWidth: 4, bgcolor: STATUS_HEX[row.status] }} />)}
      </Box>
      {rows.map(({ status, count }) => (
        <ButtonBase key={status} onClick={() => onOpen(status)} aria-label={`${statusLabel(status)}: ${count}`}
          sx={{ display: "flex", width: "100%", gap: 1.25, px: 1, py: 1.25, mx: -1, boxSizing: "content-box", borderRadius: "8px", "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" } }}>
          <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: STATUS_HEX[status] }} />
          <Typography sx={{ flexGrow: 1, textAlign: "left" }}>{statusLabel(status)}</Typography>
          <Typography variant="body2" color="text.secondary">{stats.total ? `${Math.round((count / stats.total) * 100)}%` : ""}</Typography>
          <Typography sx={{ fontWeight: 700, minWidth: 36, textAlign: "right", fontVariantNumeric: "tabular-nums" }} data-testid={`stat-${status}`}>{count}</Typography>
          <NextIcon fontSize="small" sx={{ color: "text.disabled" }} />
        </ButtonBase>
      ))}
    </Panel>
  );
};

/** The unresolved issues that should not wait, and why. */
const FirstPanel = ({ onAll }) => {
  const categories = useCategories();
  const [issues, setIssues] = useState(null);
  useEffect(() => {
    issuesAPI.list({ unresolved: "true", sort: "urgency", limit: 5 }).then((result) => setIssues(result.issues)).catch(() => setIssues([]));
  }, []);
  return (
    <Panel title="Handle these first" subtitle="Most urgent of the unresolved issues" action={issues?.length > 0 && <Button onClick={onAll} sx={{ flexShrink: 0 }}>See all</Button>}>
      {!issues && [0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={56} sx={{ mb: 1 }} />)}
      {issues?.length === 0 && <Typography variant="body2" color="text.secondary">Nothing is waiting. Every issue is resolved.</Typography>}
      <Box component="ol" aria-label="Handle these first" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {issues?.map((issue) => (
          <Box component="li" key={issue.id} sx={{ "& + li": { borderTop: 1, borderColor: "divider" } }}>
            <Box component={RouterLink} to={`/issue/${issue.id}`}
              sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1, mx: -1, py: 1.25, borderRadius: "8px", color: "inherit", textDecoration: "none", "&:hover, &:focus-visible": { bgcolor: "action.hover" } }}>
              <IssuePhoto issue={issue} width={56} height={44} />
              <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                <Typography sx={{ fontWeight: 600 }} noWrap>{issue.title}</Typography>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {issue.urgency_reasons?.length ? issue.urgency_reasons.slice(0, 2).map((reason) => reason.text).join(" · ") : categoryLabel(categories, issue.category)}
                </Typography>
              </Box>
              <Stack sx={{ display: { xs: "none", sm: "flex" }, alignItems: "flex-end", gap: 0.5, flexShrink: 0 }}>
                <StatusChip status={issue.status} />
                <Typography variant="caption" color="text.secondary">{issue.assignee?.name || "Unassigned"}</Typography>
              </Stack>
            </Box>
          </Box>
        ))}
      </Box>
    </Panel>
  );
};

// Counts, not a score: a few visits say little about a contractor.
const heldText = ({ holding, failed }) => (holding + failed ? `${holding} of ${holding + failed} held` : "No visits yet");

const RepairsPanel = ({ repairs, onOpen }) => {
  const { visited, after30Days, after90Days, residents, closures, assigned, byResponsible } = repairs;
  const answers = residents.fixed + residents.notFixed;
  const visits = visited.holding + visited.failed + visited.unclear + visited.not_found;
  const facts = [
    ["At the 30-day check", heldText(after30Days)],
    ["At the 90-day check", heldText(after90Days)],
    ["Residents who answered", answers ? `${residents.fixed} of ${answers} say it is fixed` : "None yet"],
    ["Closed with a photo of the work", closures.total ? `${closures.withPhoto} of ${closures.total}` : "None closed"],
    // Half of the reports were given to somebody faster than this.
    ...(assigned ? [["Until a report is given to somebody", assigned.total ? `${formatHours(assigned.medianHours)} (median of ${assigned.total})` : "None given yet"]] : []),
  ];
  return (
    <Panel
      title="Did the repairs hold?"
      subtitle={`${visits} ${visits === 1 ? "visit" : "visits"} in this period · ${repairs.upcoming} planned`}
      action={<Button onClick={onOpen}>Repair checks</Button>}
      sx={{ mb: 2 }}
    >
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 2 }}>
        {facts.map(([label, value]) => (
          <Box key={label}>
            <Typography variant="body2" color="text.secondary">{label}</Typography>
            <Typography sx={{ fontWeight: 700 }}>{value}</Typography>
          </Box>
        ))}
      </Box>
      {byResponsible.length > 0 && (
        <Box sx={{ overflowX: "auto", mt: 2 }}>
          <Table size="small" aria-label="Repairs by who made them">
            <TableHead>
              <TableRow>
                <TableCell>Responsible</TableCell>
                <TableCell align="right">Holding</TableCell>
                <TableCell align="right">Damage is back</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {byResponsible.map((row) => (
                <TableRow key={`${row.type} ${row.name}`}>
                  <TableCell>{row.name || responsibleText({ type: row.type, liable: null }).replace(/,.*/, "")}</TableCell>
                  <TableCell align="right">{row.holding}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: row.failed ? 700 : 400 }}>{row.failed}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Panel>
  );
};

const Overview = () => {
  const navigate = useNavigate();
  const theme = useTheme();
  const categories = useCategories();
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    setLoading(true);
    issuesAPI
      .stats({ from: localDate(from), to: localDate(to) })
      .then((data) => {
        setStats(data);
        setError("");
      })
      .catch((err) => setError(err.response?.data?.message || err.message || "Failed to load statistics"))
      .finally(() => setLoading(false));
  }, [days]);

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>;
  if (!stats) return <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}><CircularProgress /></Box>;

  const goToIssues = (params = {}) => navigate(`/issues?${new URLSearchParams(params)}`);
  const maxCategory = Math.max(1, ...Object.values(stats.byCategory));
  const sortedCategories = [...categories].sort(
    (a, b) => (stats.byCategory[b.id] || 0) - (stats.byCategory[a.id] || 0)
  );
  const { range, assignment } = stats;
  const trend = columnsFor(range.daily);
  const priorityCounts = PRIORITIES.map((p) => stats.unresolvedByPriority?.[p.id] || 0);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} sx={{ mb: 3, gap: 2 }}>
        <Box>
          <Typography variant="h4" component="h1">Overview</Typography>
          <Typography variant="body2" color="text.secondary">
            {formatDay(range.from)} – {formatDay(range.to)}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <ToggleButtonGroup
            size="small"
            exclusive
            value={days}
            onChange={(_, value) => value && setDays(value)}
            aria-label="Period"
          >
            {PERIODS.map((period) => (
              <ToggleButton key={period.days} value={period.days} sx={{ px: 1.5, whiteSpace: "nowrap" }}>{period.label}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Button variant="contained" onClick={() => goToIssues()} sx={{ whiteSpace: "nowrap" }}>View all issues</Button>
        </Stack>
      </Stack>
      {loading && <LinearProgress sx={{ mb: 2, borderRadius: 1 }} />}

      <Box component="section" aria-label="Needs attention" sx={{ mb: 2, display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)", lg: `repeat(${stats.repairs ? 5 : 4}, 1fr)` }, gap: { xs: 1.5, md: 2 }, "& > :last-child:nth-of-type(odd)": { gridColumn: { xs: "1 / -1", sm: "auto" } } }}>
        <StatCard label="Overdue" value={stats.overdue} icon={<OverdueIcon />} alarming hint="Past the due date, or open for over 7 days" onClick={() => goToIssues({ overdue: "1" })} />
        <StatCard label="Unassigned" value={assignment.unassigned} icon={<UnassignedIcon />} hint="Nobody is handling it yet" onClick={() => goToIssues({ assigned: "none", status: "unresolved" })} />
        <StatCard label="Needs review" value={stats.needsReview} icon={<ReviewIcon />} hint="Photo or place not confirmed" onClick={() => goToIssues({ review: "1", status: "unresolved" })} />
        {stats.repairs && <StatCard label="Repair checks due" value={stats.repairs.due} icon={<ChecksIcon />} hint="Repairs to look at again" onClick={() => navigate("/checks")} />}
        <StatCard label="Assigned to me" value={assignment.mine} icon={<MineIcon />} hint="Your open work" onClick={() => goToIssues({ assigned: "me", status: "unresolved" })} />
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 2fr) minmax(0, 1fr)" }, gap: 2, mb: 2, alignItems: "start" }}>
        <FirstPanel onAll={() => goToIssues({ status: "unresolved", sort: "urgency" })} />
        <Stack spacing={2}>
        <StatusPanel stats={stats} onOpen={(status) => goToIssues({ status })} />
        <Panel title="Last 7 days">
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
            <Box>
              <Typography variant="body2" color="text.secondary">Reported</Typography>
              <Typography variant="h5" data-testid="stat-reported-7d">{stats.last7Days.reported}</Typography>
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">Resolved</Typography>
              <Typography variant="h5" data-testid="stat-resolved-7d">{stats.last7Days.resolved}</Typography>
            </Box>
            <Box sx={{ gridColumn: "1 / -1" }}>
              <Typography variant="body2" color="text.secondary">Average time to resolve (all time)</Typography>
              <Typography variant="h5" data-testid="stat-avg-resolution">{formatHours(stats.avgResolutionHours)}</Typography>
            </Box>
          </Box>
        </Panel>
        </Stack>
      </Box>

      <Box sx={{ mb: 2 }}>
        <Panel
          title="Reported and resolved"
          subtitle={`Per ${trend.unit}. ${range.reported} reported, ${range.resolved} resolved, ${formatHours(range.avgResolutionHours)} on average to resolve`}
        >
          <Box role="img" aria-label={`Reported and resolved per day: ${range.reported} reported, ${range.resolved} resolved`} data-testid="trend-chart">
            <BarChart
              height={280}
              xAxis={[{
                scaleType: "band",
                data: trend.rows.map((row) => row.date),
                valueFormatter: (value, { location }) => {
                  const day = formatDay(value).replace(/ \d{4}$/, "");
                  return trend.unit === "week" && location === "tooltip" ? `Week from ${day}` : day;
                },
                tickLabelStyle: { fontSize: 11 },
                categoryGapRatio: 0.35,
                barGapRatio: 0.1,
              }]}
              yAxis={[{ min: 0, tickMinStep: 1, disableLine: true, disableTicks: true }]}
              grid={{ horizontal: true }}
              series={[
                { data: trend.rows.map((row) => row.reported), label: "Reported", color: theme.palette.primary.main },
                { data: trend.rows.map((row) => row.resolved), label: "Resolved", color: STATUS_HEX.Resolved },
              ]}
              borderRadius={3}
              margin={{ left: 0, right: 8, top: 16, bottom: 8 }}
            />
          </Box>
        </Panel>

      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "1fr 1fr" }, gap: 2, mb: 2 }}>
        <Panel title="Issues by category" subtitle="All issues">
          <Stack spacing={1.25}>
            {sortedCategories.map((category) => {
              const count = stats.byCategory[category.id] || 0;
              return (
                <ButtonBase
                  key={category.id}
                  onClick={() => goToIssues({ category: category.id })}
                  sx={{ display: "block", textAlign: "left", borderRadius: "6px", "&:hover .MuiTypography-root, &.Mui-focusVisible .MuiTypography-root": { color: "primary.main" } }}
                  aria-label={`${category.label}: ${count}`}
                >
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2">{category.label}</Typography>
                    <Typography variant="body2" color="text.secondary">{count}</Typography>
                  </Stack>
                  <LinearProgress variant="determinate" value={(count / maxCategory) * 100} sx={{ height: 6, borderRadius: 3 }} />
                </ButtonBase>
              );
            })}
          </Stack>
        </Panel>

        <Panel title="Open work by priority" subtitle="Unresolved issues">
          <Box role="img" aria-label={PRIORITIES.map((p, i) => `${p.label} ${priorityCounts[i]}`).join(", ")}>
            <BarChart
              height={220}
              layout="horizontal"
              yAxis={[{
                scaleType: "band",
                data: PRIORITIES.map((p) => p.label),
                width: 64,
                colorMap: { type: "ordinal", values: PRIORITIES.map((p) => p.label), colors: PRIORITIES.map((p) => PRIORITY_HEX[p.id]) },
              }]}
              xAxis={[{ min: 0, tickMinStep: 1 }]}
              series={[{ data: priorityCounts, label: "Issues" }]}
              hideLegend
              barLabel="value"
              borderRadius={4}
              margin={{ left: 0, right: 16, top: 8, bottom: 8 }}
            />
          </Box>
        </Panel>
      </Box>

      {stats.repairs && <RepairsPanel repairs={stats.repairs} onOpen={() => navigate("/checks")} />}

      <Panel title="Workload" subtitle="Unresolved issues per person">
        {assignment.byAssignee.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No issues are assigned yet. Open an issue and choose who handles it.
          </Typography>
        ) : (
          <Table size="small" aria-label="Workload">
            <TableHead>
              <TableRow>
                <TableCell>Assignee</TableCell>
                <TableCell align="right">Open</TableCell>
                <TableCell align="right">In progress</TableCell>
                <TableCell align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {assignment.byAssignee.map((row) => (
                <TableRow key={row.id} hover sx={{ cursor: "pointer" }} onClick={() => goToIssues({ assigned: row.id })}>
                  <TableCell>{row.name}</TableCell>
                  <TableCell align="right">{row.open}</TableCell>
                  <TableCell align="right">{row.inProgress}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{row.open + row.inProgress}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </Box>
  );
};

export default Overview;
