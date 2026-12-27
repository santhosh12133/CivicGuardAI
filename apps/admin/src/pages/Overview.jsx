import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  Alert, Avatar, Box, Button, ButtonBase, CircularProgress, LinearProgress, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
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

const IssueMap = lazy(() => import("../components/IssueMap"));

// Whole weeks, so that every column of the chart covers the same number of days.
const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 28, label: "4 weeks" },
  { days: 84, label: "12 weeks" },
];

const formatHours = (hours) => {
  if (hours === null || hours === undefined) return "—";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
};

const shortDay = (day) => formatDay(day).replace(/ \d{4}$/, "");

const Panel = ({ title, subtitle, action, children, sx }) => (
  <Paper component="section" aria-label={title} variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: "14px", minWidth: 0, display: "flex", flexDirection: "column", ...sx }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 2, gap: 1 }}>
      <Box>
        <Typography variant="h6" component="h2" sx={{ lineHeight: 1.3 }}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
    {children}
  </Paper>
);

/** What the day looks like, in a sentence. */
const leadText = ({ overdue, unassigned }) => {
  const late = overdue === 1 ? "1 issue is overdue" : `${overdue} issues are overdue`;
  const free = unassigned === 1 ? "1 has nobody on it" : `${unassigned} have nobody on them`;
  if (overdue && unassigned) return `${late} and ${free}.`;
  if (overdue) return `${late}. Every open issue has somebody on it.`;
  if (unassigned) return `Nothing is overdue. ${unassigned === 1 ? "1 open issue has" : `${unassigned} open issues have`} nobody on ${unassigned === 1 ? "it" : "them"}.`;
  return "Nothing is overdue, and every open issue has somebody on it.";
};

const AttentionCard = ({ label, value, hint, icon, tone, onClick }) => {
  const theme = useTheme();
  const colour = value > 0 && tone ? theme.palette[tone].main : theme.palette.text.secondary;
  return (
    <ButtonBase
      onClick={onClick}
      aria-label={`${label}: ${value}`}
      sx={{
        display: "flex", alignItems: "flex-start", justifyContent: "flex-start", gap: 1.5, textAlign: "left", p: 2, borderRadius: "14px",
        border: 1, borderColor: "divider", bgcolor: "background.paper", transition: "border-color .15s, box-shadow .15s",
        "&:hover, &.Mui-focusVisible": { borderColor: colour, boxShadow: `0 0 0 1px ${colour}` },
      }}
    >
      <Box aria-hidden sx={{ width: 44, height: 44, borderRadius: "12px", display: { xs: "none", sm: "grid" }, placeItems: "center", flexShrink: 0, color: colour, bgcolor: alpha(colour, theme.palette.mode === "dark" ? 0.2 : 0.1) }}>{icon}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography component="p" sx={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", color: tone === "error" && value > 0 ? "error.main" : "text.primary" }} data-testid={`stat-${label}`}>{value}</Typography>
        <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.5 }}>{label}</Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.4 }}>{hint}</Typography>
      </Box>
    </ButtonBase>
  );
};

/** Named amounts as bars, longest first; each opens its list. */
const Bars = ({ rows, onOpen }) => {
  const most = Math.max(1, ...rows.map((row) => row.value));
  return (
    <Stack spacing={0.5} sx={{ mx: -1 }}>
      {rows.map((row) => (
        <ButtonBase key={row.id} onClick={() => onOpen(row.id)} aria-label={`${row.label}: ${row.value}`}
          sx={{ display: "grid", gridTemplateColumns: "minmax(84px, 124px) 1fr 28px", alignItems: "center", gap: 1.5, px: 1, py: 0.75, borderRadius: "8px", textAlign: "left", "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" } }}>
          <Typography variant="body2" noWrap>{row.label}</Typography>
          <Box sx={{ height: 12 }}>
            {row.value > 0 && <Box sx={{ height: "100%", width: `${(row.value / most) * 100}%`, minWidth: 6, bgcolor: row.color || "primary.main", borderRadius: "2px 6px 6px 2px" }} />}
          </Box>
          <Typography variant="body2" sx={{ fontWeight: 700, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{row.value}</Typography>
        </ButtonBase>
      ))}
    </Stack>
  );
};

const Legend = ({ items }) => (
  <Stack direction="row" sx={{ gap: 2, flexWrap: "wrap" }}>
    {items.map(([label, color, ring]) => (
      <Stack key={label} direction="row" alignItems="center" sx={{ gap: 0.75 }}>
        <Box sx={{ width: ring ? 12 : 10, height: ring ? 12 : 10, borderRadius: ring ? "50%" : "3px", ...(ring ? { border: "3px solid", borderColor: color } : { bgcolor: color }) }} />
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Stack>
    ))}
  </Stack>
);

/** How all issues are spread over the three states; each row opens its list. */
const StatusPanel = ({ stats, onOpen }) => {
  const rows = STATUSES.map((status) => ({ status, count: stats.byStatus[status] || 0 }));
  return (
    <Panel title="All issues" action={<Typography variant="h5" component="p" data-testid="stat-Total issues">{stats.total}</Typography>}>
      <Box role="img" aria-label={rows.map((row) => `${statusLabel(row.status)} ${row.count}`).join(", ")} sx={{ display: "flex", gap: "2px", height: 14, borderRadius: "7px", overflow: "hidden", bgcolor: "action.hover", mb: 1 }}>
        {rows.filter((row) => row.count > 0).map((row) => <Box key={row.status} sx={{ flexGrow: row.count, flexBasis: 0, minWidth: 4, bgcolor: STATUS_HEX[row.status] }} />)}
      </Box>
      {rows.map(({ status, count }) => (
        <ButtonBase key={status} onClick={() => onOpen(status)} aria-label={`${statusLabel(status)}: ${count}`}
          sx={{ display: "flex", gap: 1.25, px: 1, py: 1, mx: -1, borderRadius: "8px", "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" } }}>
          <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: STATUS_HEX[status] }} />
          <Typography variant="body2" sx={{ flexGrow: 1, textAlign: "left" }}>{statusLabel(status)}</Typography>
          <Typography variant="body2" color="text.secondary">{stats.total ? `${Math.round((count / stats.total) * 100)}%` : ""}</Typography>
          <Typography sx={{ fontWeight: 700, minWidth: 32, textAlign: "right", fontVariantNumeric: "tabular-nums" }} data-testid={`stat-${status}`}>{count}</Typography>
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
    <Panel title="Handle these first" subtitle="Most urgent of the unresolved issues" action={issues?.length > 0 && <Button onClick={onAll} sx={{ flexShrink: 0 }}>See all</Button>} sx={{ height: "100%" }}>
      {!issues && [0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={56} sx={{ mb: 1 }} />)}
      {issues?.length === 0 && <Typography variant="body2" color="text.secondary">Nothing is waiting. Every issue is resolved.</Typography>}
      <Box component="ol" aria-label="Handle these first" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {issues?.map((issue) => (
          <Box component="li" key={issue.id} sx={{ "& + li": { borderTop: 1, borderColor: "divider" } }}>
            <Box component={RouterLink} to={`/issue/${issue.id}`}
              sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1, mx: -1, py: 1.25, borderRadius: "8px", color: "inherit", textDecoration: "none", "&:hover, &:focus-visible": { bgcolor: "action.hover" } }}>
              <IssuePhoto issue={issue} width={64} height={48} />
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

/** The unresolved issues on the map of the city. */
const MapPanel = ({ onOpen, onAll }) => {
  const categories = useCategories();
  const [issues, setIssues] = useState(null);
  useEffect(() => {
    issuesAPI.map().then((result) => setIssues(result.issues.filter((issue) => issue.status !== "Resolved"))).catch(() => setIssues([]));
  }, []);
  return (
    <Panel title="Where they are" subtitle="Unresolved issues on the map" action={<Button onClick={onAll} sx={{ flexShrink: 0 }}>Open the map</Button>} sx={{ height: "100%" }}>
      <Box sx={{ flexGrow: 1, minHeight: 300, "& > *": { height: "100% !important", minHeight: 300 } }}>
        {issues ? <Suspense fallback={<Skeleton variant="rounded" />}><IssueMap issues={issues} categories={categories} height={300} interactive={false} onOpen={onOpen} /></Suspense> : <Skeleton variant="rounded" />}
      </Box>
      <Box sx={{ mt: 1.5 }}><Legend items={[["Open", STATUS_HEX.Open], ["In progress", STATUS_HEX["In Progress"]], ["Urgent", "error.main", true]]} /></Box>
    </Panel>
  );
};

/** Days, or weeks when there are too many days to tell apart. */
const columnsFor = (daily) => {
  if (daily.length <= 14) return { unit: "day", rows: daily };
  const weeks = [];
  // From the end, so that the newest week is a full one.
  for (let end = daily.length; end > 0; end -= 7) {
    const week = daily.slice(Math.max(0, end - 7), end);
    weeks.unshift({ date: week[0].date, reported: week.reduce((n, d) => n + d.reported, 0), resolved: week.reduce((n, d) => n + d.resolved, 0) });
  }
  return { unit: "week", rows: weeks };
};

const TrendPanel = ({ range }) => {
  const theme = useTheme();
  const { unit, rows } = columnsFor(range.daily);
  const colours = { reported: theme.palette.mode === "dark" ? "#60a5fa" : theme.palette.primary.main, resolved: STATUS_HEX.Resolved };
  return (
    <Panel title="Reported and resolved" subtitle={unit === "week" ? "Every column is one week, named by its first day" : "Per day"} action={<Legend items={[["Reported", colours.reported], ["Resolved", colours.resolved]]} />} sx={{ height: "100%" }}>
      <Box role="img" aria-label={`Reported and resolved per ${unit}: ${range.reported} reported, ${range.resolved} resolved`} data-testid="trend-chart">
        <BarChart
          height={260}
          hideLegend
          xAxis={[{
            scaleType: "band",
            data: rows.map((row) => row.date),
            valueFormatter: (value, { location }) => (unit === "week" && location === "tooltip" ? `Week from ${shortDay(value)}` : shortDay(value)),
            tickLabelStyle: { fontSize: 12 },
            categoryGapRatio: rows.length < 6 ? 0.6 : 0.4,
            barGapRatio: 0.08,
            disableTicks: true,
          }]}
          yAxis={[{ min: 0, tickMinStep: 1, tickNumber: 5, disableLine: true, disableTicks: true, width: 32 }]}
          grid={{ horizontal: true }}
          series={[
            { data: rows.map((row) => row.reported), label: "Reported", color: colours.reported },
            { data: rows.map((row) => row.resolved), label: "Resolved", color: colours.resolved },
          ]}
          borderRadius={4}
          margin={{ left: 0, right: 4, top: 14, bottom: 0 }}
          // Quiet lines: the columns are what matters.
          sx={{ "& .MuiChartsAxis-line": { stroke: `${theme.palette.divider} !important` }, "& .MuiChartsGrid-line": { stroke: theme.palette.divider }, "& .MuiChartsAxis-tickLabel": { fill: `${theme.palette.text.secondary} !important` } }}
        />
      </Box>
    </Panel>
  );
};

const PeriodFigures = ({ stats }) => {
  const { range } = stats;
  const figures = [
    ["Reported", range.reported],
    ["Resolved", range.resolved],
    ["Average time to resolve", formatHours(range.avgResolutionHours)],
  ];
  return (
    <Panel title="In numbers" subtitle={`${shortDay(range.from)} to ${shortDay(range.to)}`} sx={{ height: "100%" }}>
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", rowGap: 2, columnGap: 2 }}>
        {figures.map(([label, value], index) => (
          <Box key={label} sx={{ gridColumn: index === 2 ? "1 / -1" : "auto" }}>
            <Typography sx={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em" }}>{value}</Typography>
            <Typography variant="body2" color="text.secondary">{label}</Typography>
          </Box>
        ))}
      </Box>
      <Box sx={{ mt: "auto", pt: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
          Last 7 days: <b data-testid="stat-reported-7d">{stats.last7Days.reported}</b> reported, <b data-testid="stat-resolved-7d">{stats.last7Days.resolved}</b> resolved.
          {" "}Since the start, an issue took <b data-testid="stat-avg-resolution">{formatHours(stats.avgResolutionHours)}</b> on average.
        </Typography>
      </Box>
    </Panel>
  );
};

const initials = (name) => name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

/** Who has how much on their hands. */
const WorkloadPanel = ({ people, onOpen }) => {
  const most = Math.max(1, ...people.map((row) => row.open + row.inProgress));
  return (
    <Panel title="Workload" subtitle="Unresolved issues per person">
      {people.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No issues are assigned yet. Open an issue and choose who handles it.</Typography>
      ) : (
        <Box component="ul" aria-label="Workload" sx={{ listStyle: "none", m: 0, p: 0, mx: -1 }}>
          {people.map((row) => (
            <li key={row.id}>
              <ButtonBase onClick={() => onOpen(row.id)} aria-label={`${row.name}: ${row.open} open, ${row.inProgress} in progress`}
                sx={{ display: "grid", width: "100%", gridTemplateColumns: "36px 1fr 28px", alignItems: "center", gap: 1.5, px: 1, py: 1, borderRadius: "8px", textAlign: "left", "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" } }}>
                <Avatar sx={{ width: 36, height: 36, fontSize: 13, fontWeight: 700, bgcolor: "action.selected", color: "text.primary" }}>{initials(row.name)}</Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" noWrap sx={{ mb: 0.5 }}>{row.name}</Typography>
                  <Box sx={{ display: "flex", gap: "2px", height: 8, width: `${((row.open + row.inProgress) / most) * 100}%` }}>
                    {[["Open", row.open], ["In Progress", row.inProgress]].filter(([, n]) => n > 0).map(([status, n]) => <Box key={status} sx={{ flexGrow: n, flexBasis: 0, bgcolor: STATUS_HEX[status], borderRadius: "3px" }} />)}
                  </Box>
                </Box>
                <Typography variant="body2" sx={{ fontWeight: 700, textAlign: "right" }}>{row.open + row.inProgress}</Typography>
              </ButtonBase>
            </li>
          ))}
        </Box>
      )}
      {people.length > 0 && <Box sx={{ mt: "auto", pt: 2 }}><Legend items={[["Open", STATUS_HEX.Open], ["In progress", STATUS_HEX["In Progress"]]]} /></Box>}
    </Panel>
  );
};

/**
 * "Did the repairs hold?" Counts, not a score: a few visits say little about a
 * contractor.
 */
const RepairsPanel = ({ repairs, onOpen }) => {
  const { visited, after30Days, after90Days, residents, closures, assigned, byResponsible } = repairs;
  const seen = visited.holding + visited.failed;
  const visits = seen + visited.unclear + visited.not_found;
  const answers = residents.fixed + residents.notFixed;
  const held = ({ holding, failed }) => (holding + failed ? `${holding} of ${holding + failed} held` : "No visits yet");
  const facts = [
    ["At the 30-day check", held(after30Days)],
    ["At the 90-day check", held(after90Days)],
    ["Residents who answered", answers ? `${residents.fixed} of ${answers} say it is fixed` : "None yet"],
    ["Closed with a photo of the work", closures.total ? `${closures.withPhoto} of ${closures.total}` : "None closed"],
    // Half of the reports were given to somebody faster than this.
    ...(assigned?.total ? [["Until a report is given to somebody", `${formatHours(assigned.medianHours)} (median of ${assigned.total})`]] : []),
  ];
  return (
    <Panel title="Did the repairs hold?" subtitle={`${visits} ${visits === 1 ? "visit" : "visits"} in this period, ${repairs.upcoming} planned`} action={<Button onClick={onOpen} sx={{ flexShrink: 0 }}>Repair checks</Button>}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: byResponsible.length ? "minmax(0, 5fr) minmax(0, 6fr) minmax(0, 6fr)" : "minmax(0, 1fr) minmax(0, 2fr)" }, gap: { xs: 3, md: 4 } }}>
        <Box>
          {seen ? (
            <>
              <Typography sx={{ fontSize: 40, fontWeight: 700, lineHeight: 1, letterSpacing: "-0.03em" }}>
                {visited.holding}<Box component="span" sx={{ fontSize: 20, color: "text.secondary", fontWeight: 600, letterSpacing: 0 }}> of {seen}</Box>
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.75, mb: 1.5 }}>repairs were still good when somebody looked again</Typography>
              <Box role="img" aria-label={`${visited.holding} holding, ${visited.failed} damaged again`} sx={{ display: "flex", gap: "2px", height: 12, borderRadius: "6px", overflow: "hidden", mb: 1 }}>
                {visited.holding > 0 && <Box sx={{ flexGrow: visited.holding, bgcolor: "success.main" }} />}
                {visited.failed > 0 && <Box sx={{ flexGrow: visited.failed, bgcolor: "error.main" }} />}
              </Box>
              <Legend items={[["Holding", "success.main"], [`Damage is back (${visited.failed})`, "error.main"]]} />
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">Every repair is visited again after 30 and 90 days. The first answers appear here.</Typography>
          )}
        </Box>
        <Box component="dl" sx={{ m: 0 }}>
          {facts.map(([label, value]) => (
            <Box key={label} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 1, "& + &": { borderTop: 1, borderColor: "divider" } }}>
              <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 700, textAlign: "right" }}>{value}</Typography>
            </Box>
          ))}
        </Box>
        {byResponsible.length > 0 && (
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small" aria-label="Repairs by who made them" sx={{ "& td, & th": { px: 1 } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Repaired by</TableCell>
                  <TableCell align="right">Holding</TableCell>
                  <TableCell align="right">Damage is back</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {byResponsible.map((row) => (
                  <TableRow key={`${row.type} ${row.name}`}>
                    <TableCell>{row.name || responsibleText({ type: row.type, liable: null }).replace(/,.*/, "")}</TableCell>
                    <TableCell align="right">{row.holding}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: row.failed ? 700 : 400, color: row.failed ? "error.main" : "text.secondary" }}>{row.failed}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Box>
    </Panel>
  );
};

const Row = ({ columns, children, sx }) => (
  <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: columns }, ...sx }}>{children}</Box>
);

const Overview = () => {
  const navigate = useNavigate();
  const categories = useCategories();
  const [days, setDays] = useState(84);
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
  const { range, assignment } = stats;
  const byCategory = categories
    .map((category) => ({ ...category, value: stats.byCategory[category.id] || 0 }))
    .filter((category) => category.value > 0)
    .sort((a, b) => b.value - a.value);
  const byPriority = [...PRIORITIES].reverse().map((priority) => ({ id: priority.id, label: priority.label, value: stats.unresolvedByPriority?.[priority.id] || 0, color: PRIORITY_HEX[priority.id] }));

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} sx={{ mb: 2.5, gap: 1.5 }}>
        <Box>
          <Typography variant="h4" component="h1">Overview</Typography>
          <Typography color="text.secondary">{leadText({ overdue: stats.overdue, unassigned: assignment.unassigned })}</Typography>
        </Box>
        <Button variant="contained" onClick={() => goToIssues()} sx={{ whiteSpace: "nowrap", alignSelf: { xs: "flex-start", sm: "center" } }}>View all issues</Button>
      </Stack>

      <Stack spacing={2}>
        <Box component="section" aria-label="Needs attention" sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)", lg: `repeat(${stats.repairs ? 5 : 4}, 1fr)` }, gap: { xs: 1.5, md: 2 }, "& > :last-child:nth-of-type(odd)": { gridColumn: { xs: "1 / -1", sm: "auto" } } }}>
          <AttentionCard label="Overdue" value={stats.overdue} icon={<OverdueIcon />} tone="error" hint="Late, or open over 7 days" onClick={() => goToIssues({ overdue: "1" })} />
          <AttentionCard label="Unassigned" value={assignment.unassigned} icon={<UnassignedIcon />} tone="warning" hint="Nobody is on it yet" onClick={() => goToIssues({ assigned: "none", status: "unresolved" })} />
          <AttentionCard label="Needs review" value={stats.needsReview} icon={<ReviewIcon />} tone="warning" hint="Photo or place in doubt" onClick={() => goToIssues({ review: "1", status: "unresolved" })} />
          {stats.repairs && <AttentionCard label="Repair checks due" value={stats.repairs.due} icon={<ChecksIcon />} tone="info" hint="Repairs to look at again" onClick={() => navigate("/checks")} />}
          <AttentionCard label="Assigned to me" value={assignment.mine} icon={<MineIcon />} tone="info" hint="Your open work" onClick={() => goToIssues({ assigned: "me", status: "unresolved" })} />
        </Box>

        <Row columns="minmax(0, 7fr) minmax(0, 5fr)">
          <FirstPanel onAll={() => goToIssues({ status: "unresolved", sort: "urgency" })} />
          <MapPanel onOpen={(id) => navigate(`/issue/${id}`)} onAll={() => navigate("/map")} />
        </Row>

        <Row columns="repeat(3, minmax(0, 1fr))">
          <Stack spacing={2}>
            <StatusPanel stats={stats} onOpen={(status) => goToIssues({ status })} />
            <Panel title="Unresolved by priority" sx={{ flexGrow: 1 }}>
              <Bars rows={byPriority} onOpen={(priority) => goToIssues({ priority, status: "unresolved" })} />
            </Panel>
          </Stack>
          <Panel title="What residents report" subtitle="All issues by category">
            <Bars rows={byCategory} onOpen={(category) => goToIssues({ category })} />
          </Panel>
          <WorkloadPanel people={assignment.byAssignee} onOpen={(id) => goToIssues({ assigned: id })} />
        </Row>

        {/* Everything below is about the chosen period, or about all issues where it says so. */}
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ pt: 1.5, gap: 1.5, flexWrap: "wrap" }}>
          <Typography variant="h5" component="h2">Over time</Typography>
          <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, value) => value && setDays(value)} aria-label="Period" sx={{ bgcolor: "background.paper" }}>
            {PERIODS.map((period) => <ToggleButton key={period.days} value={period.days} sx={{ px: 1.5, whiteSpace: "nowrap" }}>{period.label}</ToggleButton>)}
          </ToggleButtonGroup>
        </Stack>
        {loading && <LinearProgress sx={{ borderRadius: 1 }} />}
        <Row columns="minmax(0, 2fr) minmax(0, 1fr)">
          <TrendPanel range={range} />
          <PeriodFigures stats={stats} />
        </Row>
        {stats.repairs && <RepairsPanel repairs={stats.repairs} onOpen={() => navigate("/checks")} />}
      </Stack>
    </Box>
  );
};

export default Overview;
