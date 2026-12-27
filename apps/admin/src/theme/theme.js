import { alpha, createTheme } from "@mui/material/styles";

// CivicFix brand: the blue of the app icon, with neutral slate greys.
const BRAND = "#2563eb";

// Chips: background and text for light mode, text for dark mode. Every pair is readable (over 4.5 to 1).
const TINTS = {
  warning: { soft: "#fef3c7", text: "#92400e", dark: "#fcd34d" },
  info: { soft: "#e0f2fe", text: "#075985", dark: "#7dd3fc" },
  success: { soft: "#dcfce7", text: "#166534", dark: "#86efac" },
  error: { soft: "#fee2e2", text: "#991b1b", dark: "#fca5a5" },
};

export const getTheme = (mode) => {
  const dark = mode === "dark";
  return createTheme({
    palette: {
      mode,
      primary: { main: BRAND, light: "#60a5fa", dark: "#1d4ed8", contrastText: "#ffffff" },
      secondary: { main: "#0d9488" },
      warning: { main: "#d97706" },
      info: { main: "#0284c7" },
      success: { main: "#16a34a" },
      error: { main: "#dc2626" },
      background: dark
        ? { default: "#0b1120", paper: "#111827" }
        : { default: "#f5f7fb", paper: "#ffffff" },
      divider: dark ? "rgba(148, 163, 184, 0.16)" : "#e5e7eb",
      text: dark
        ? { primary: "#e5e7eb", secondary: "#94a3b8" }
        : { primary: "#0f172a", secondary: "#64748b" },
    },
    shape: { borderRadius: 10 },
    typography: {
      fontFamily: [
        "Inter",
        "system-ui",
        "-apple-system",
        '"Segoe UI"',
        "Roboto",
        '"Helvetica Neue"',
        "Arial",
        "sans-serif",
      ].join(","),
      h4: { fontWeight: 700, letterSpacing: "-0.02em" },
      h5: { fontWeight: 700, letterSpacing: "-0.01em" },
      h6: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { textTransform: "none", fontWeight: 600 },
    },
    components: {
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: { backgroundImage: "none" },
          outlined: ({ theme }) => ({ borderColor: theme.palette.divider }),
        },
      },
      MuiCard: {
        defaultProps: { variant: "outlined" },
        styleOverrides: { root: { borderRadius: 14 } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 8 },
          // The brand blue is too dark to read on a dark page.
          ...(dark && { textPrimary: { color: "#93c5fd" }, outlinedPrimary: { color: "#93c5fd" } }),
        },
      },
      MuiLink: { styleOverrides: { root: ({ ownerState }) => (dark && ownerState.color === "primary" ? { color: "#93c5fd" } : {}) } },
      // Soft colours: a full list of statuses stays calm, and what is urgent stands out.
      MuiChip: {
        styleOverrides: {
          root: ({ ownerState }) => {
            const tint = TINTS[ownerState.color];
            const soft = tint && ownerState.variant !== "outlined" && { backgroundColor: dark ? alpha(tint.dark, 0.16) : tint.soft, color: dark ? tint.dark : tint.text, "& .MuiChip-icon": { color: "inherit" } };
            return { fontWeight: 600, ...soft };
          },
          outlined: ({ theme, ownerState }) => ({
            borderColor: theme.palette.divider,
            ...(TINTS[ownerState.color] && { color: dark ? TINTS[ownerState.color].dark : TINTS[ownerState.color].text }),
          }),
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: ({ theme }) => ({
            textTransform: "none",
            fontWeight: 600,
            "&.Mui-selected, &.Mui-selected:hover": { backgroundColor: alpha(theme.palette.primary.main, dark ? 0.24 : 0.1), color: dark ? theme.palette.primary.light : theme.palette.primary.dark },
          }),
        },
      },
      MuiTab: { styleOverrides: { root: { textTransform: "none", fontWeight: 600, ...(dark && { "&.Mui-selected": { color: "#93c5fd" } }) } } },
      MuiTableCell: { styleOverrides: { head: { fontWeight: 600 } } },
      MuiTooltip: {
        defaultProps: { arrow: true },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: 8,
            "&.Mui-selected": {
              backgroundColor: alpha(theme.palette.primary.main, dark ? 0.22 : 0.1),
              color: dark ? theme.palette.primary.light : theme.palette.primary.dark,
              "& .MuiListItemIcon-root": { color: "inherit" },
              "&:hover": { backgroundColor: alpha(theme.palette.primary.main, dark ? 0.3 : 0.16) },
            },
          }),
        },
      },
    },
  });
};

// Fixed colours for statuses and priorities, used by chips, charts and map markers.
export const STATUS_HEX = { Open: "#d97706", "In Progress": "#0284c7", Resolved: "#16a34a" };
export const PRIORITY_HEX = { low: "#64748b", normal: "#2563eb", high: "#ea580c", urgent: "#dc2626" };
