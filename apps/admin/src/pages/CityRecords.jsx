import React, { useCallback, useEffect, useState } from "react";
import { Alert, Box, Tab, Tabs, Typography } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { cityAPI, errorText } from "../api/api";
import { currentUser, formatDay } from "../categories";
import { count, number } from "../city";
import CheckList from "./city/CheckList";
import Wards from "./city/Wards";
import Contractors from "./city/Contractors";
import Files from "./city/Files";
import Settings from "./city/Settings";

const TABS = [
  { id: "check", label: "To check", Page: CheckList },
  { id: "wards", label: "Wards first", Page: Wards },
  { id: "contractors", label: "Contractors", Page: Contractors },
  { id: "files", label: "Files", Page: Files },
  { id: "settings", label: "Rules and rain", Page: Settings },
];

/** The city's own complaints: which closed ones are worth a look, and why. */
const CityRecords = () => {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.id === params.get("tab")) || TABS[0];
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const isAdmin = currentUser()?.role === "admin";

  const refresh = useCallback(() => {
    cityAPI.summary().then((data) => { setSummary(data); setError(""); }).catch((err) => setError(errorText(err, "Could not load the city's records")));
  }, []);
  useEffect(refresh, [refresh]);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Typography variant="h4" component="h1">City records</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {!summary
          ? "Complaints from the city's own files."
          : summary.records
            ? `${count(summary.records, "complaint")} from ${formatDay(summary.first)} to ${formatDay(summary.last)}, ${number.format(summary.closed)} closed. Only staff see them.`
            : "Closed complaints from the city's own files, checked by their closing notes. Nothing has been read yet."}
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Tabs value={tab.id} onChange={(_, id) => setParams(id === "check" ? {} : { tab: id })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: "divider" }}>
        {TABS.map((item) => <Tab key={item.id} value={item.id} label={item.label} />)}
      </Tabs>
      <tab.Page summary={summary} refresh={refresh} isAdmin={isAdmin} openTab={(id) => setParams({ tab: id })} />
    </Box>
  );
};

export default CityRecords;
