import React, { useState } from "react";
import { Box, InputBase } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { useNavigate } from "react-router-dom";
import { issuesAPI } from "../api/api";

const NUMBER = /^(cf-?)?[0-9a-f]{8}$/i;

/** Search from any page. A report number opens the report itself. */
const FindReport = () => {
  const navigate = useNavigate();
  const [text, setText] = useState("");

  const find = async (event) => {
    event.preventDefault();
    const q = text.trim();
    if (!q) return;
    setText("");
    if (NUMBER.test(q)) {
      const found = await issuesAPI.list({ q, limit: 2 }).catch(() => null);
      if (found?.total === 1) {
        navigate(`/issue/${found.issues[0].id}`);
        return;
      }
    }
    navigate(`/issues?${new URLSearchParams({ q })}`);
  };

  return (
    <Box component="form" role="search" onSubmit={find}
      sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%", maxWidth: 420, px: 1.5, height: 40, borderRadius: "10px", bgcolor: "action.hover", border: 1, borderColor: "transparent", "&:focus-within": { borderColor: "primary.main", bgcolor: "background.paper" } }}>
      <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
      <InputBase value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a report by number, place or person"
        inputProps={{ "aria-label": "Find a report", maxLength: 100, enterKeyHint: "search" }} sx={{ flexGrow: 1, fontSize: 14 }} />
    </Box>
  );
};

export default FindReport;
