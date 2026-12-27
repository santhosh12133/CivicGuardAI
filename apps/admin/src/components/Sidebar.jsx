import React, { useEffect, useState } from "react";
import {
  Badge,
  Box,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import OverviewIcon from "@mui/icons-material/SpaceDashboardOutlined";
import IssuesIcon from "@mui/icons-material/ListAlt";
import MapIcon from "@mui/icons-material/MapOutlined";
import ChecksIcon from "@mui/icons-material/FactCheckOutlined";
import CityIcon from "@mui/icons-material/AccountBalanceOutlined";
import TrialIcon from "@mui/icons-material/BalanceOutlined";
import StaffIcon from "@mui/icons-material/GroupOutlined";
import ActivityIcon from "@mui/icons-material/HistoryOutlined";
import LogoutIcon from "@mui/icons-material/Logout";
import { useNavigate, useLocation } from "react-router-dom";
import { adminAuth, repairsAPI } from "../api/api";
import { CHECKS_CHANGED } from "../repairs";
import Logo from "./Logo";

export const DRAWER_WIDTH = 248;

// The dark blue of the sign-in page, in light and in dark mode.
const MENU = {
  bgcolor: "#0f1b33",
  color: "#cbd5e1",
  "& .MuiListItemIcon-root": { color: "#94a3b8" },
  "& .MuiListItemButton-root:hover": { bgcolor: "rgba(148, 163, 184, 0.12)" },
  "& .MuiListItemButton-root.Mui-selected, & .MuiListItemButton-root.Mui-selected:hover": { bgcolor: "#2563eb", color: "#ffffff", "& .MuiListItemIcon-root": { color: "#ffffff" } },
  "& .MuiListItemButton-root.Mui-focusVisible": { outline: "2px solid #93c5fd", outlineOffset: -2 },
};

const REFRESH_MS = 5 * 60 * 1000;

/** How many repair checks are due, for the number in the menu. */
const useDueChecks = () => {
  const [due, setDue] = useState(0);
  useEffect(() => {
    const load = () => repairsAPI.counts().then((counts) => setDue(counts.due)).catch(() => {});
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
    window.addEventListener(CHECKS_CHANGED, load);
    return () => {
      clearInterval(timer);
      window.removeEventListener(CHECKS_CHANGED, load);
    };
  }, []);
  return due;
};

const Sidebar = ({ user, mobileOpen, onMobileClose }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const dueChecks = useDueChecks();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up("md"));

  // Ends the session on the server too, so the tokens stop working.
  const handleLogout = async () => {
    await adminAuth.logout();
    navigate("/login");
  };

  const isActive = (path) =>
    path === "/"
      ? location.pathname === "/"
      : location.pathname.startsWith(path) || (path === "/issues" && location.pathname.startsWith("/issue/"));

  const groups = [
    {
      label: "Reports",
      items: [
        { text: "Overview", icon: <OverviewIcon />, path: "/" },
        { text: "Issues", icon: <IssuesIcon />, path: "/issues" },
        { text: "Map", icon: <MapIcon />, path: "/map" },
        { text: "Repair checks", icon: <ChecksIcon />, path: "/checks", count: dueChecks },
      ],
    },
    {
      label: "From the city",
      items: [
        { text: "City records", icon: <CityIcon />, path: "/city" },
        { text: "Ward trials", icon: <TrialIcon />, path: "/trials" },
      ],
    },
    ...(user?.role === "admin"
      ? [{
          label: "Administration",
          items: [
            { text: "Staff", icon: <StaffIcon />, path: "/staff" },
            { text: "Activity", icon: <ActivityIcon />, path: "/activity" },
          ],
        }]
      : []),
  ];

  const content = (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 1, py: 1.5, mb: 1 }}>
        <Logo />
        <Box>
          <Typography sx={{ color: "#ffffff", fontWeight: 800, lineHeight: 1.1, letterSpacing: "-0.01em" }}>CivicFix</Typography>
          <Typography variant="caption" sx={{ color: "#94a3b8" }}>Staff portal</Typography>
        </Box>
      </Box>
      <Box component="nav" aria-label="Main" sx={{ flexGrow: 1, overflowY: "auto" }}>
        {groups.map((group) => (
          <Box key={group.label} role="group" aria-label={group.label} sx={{ mb: 2 }}>
            <Typography variant="caption" sx={{ display: "block", color: "#94a3b8", px: 2, pb: 0.75, fontWeight: 600 }}>{group.label}</Typography>
            <List sx={{ py: 0 }}>
            {group.items.map((item) => (
              <ListItem key={item.text} disablePadding sx={{ mb: 0.25 }}>
                <ListItemButton selected={isActive(item.path)} aria-current={isActive(item.path) ? "page" : undefined} onClick={() => navigate(item.path)}>
                  <ListItemIcon sx={{ minWidth: 38 }}>{item.icon}</ListItemIcon>
                  <ListItemText primary={item.text} primaryTypographyProps={{ fontWeight: 600, fontSize: 14 }} />
                  {item.count > 0 && <Badge badgeContent={item.count} color="error" max={99} sx={{ mr: 1.5 }} aria-label={`${item.count} due`} />}
                </ListItemButton>
              </ListItem>
            ))}
            </List>
          </Box>
        ))}
      </Box>
      <List>
        <ListItem disablePadding>
          <ListItemButton onClick={handleLogout}>
            <ListItemIcon sx={{ minWidth: 38 }}><LogoutIcon /></ListItemIcon>
            <ListItemText primary="Sign out" primaryTypographyProps={{ fontWeight: 600, fontSize: 14 }} />
          </ListItemButton>
        </ListItem>
      </List>
    </Box>
  );

  const paperSx = { width: DRAWER_WIDTH, boxSizing: "border-box", border: 0, ...MENU };

  return desktop ? (
    <Drawer variant="permanent" sx={{ width: DRAWER_WIDTH, flexShrink: 0, "& .MuiDrawer-paper": paperSx }}>
      {content}
    </Drawer>
  ) : (
    <Drawer variant="temporary" open={mobileOpen} onClose={onMobileClose} ModalProps={{ keepMounted: true }} sx={{ "& .MuiDrawer-paper": paperSx }}>
      {content}
    </Drawer>
  );
};

export default Sidebar;
