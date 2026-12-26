import React, { Suspense, lazy, useEffect, useState } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Box, CircularProgress } from "@mui/material";
import Login from "./pages/Login";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import DemoNotice from "./components/DemoNotice";
import ErrorBoundary from "./components/ErrorBoundary";
import { authAPI, session } from "./api/api";
import { currentUser } from "./categories";

// Each page is its own download, so signing in doesn't wait for the charts,
// the table and the map.
const Overview = lazy(() => import("./pages/Overview"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const IssueDetails = lazy(() => import("./pages/IssueDetails"));
const MapView = lazy(() => import("./pages/MapView"));
const RepairChecks = lazy(() => import("./pages/RepairChecks"));
const CityRecords = lazy(() => import("./pages/CityRecords"));
const PlaceVisit = lazy(() => import("./pages/PlaceVisit"));
const Trials = lazy(() => import("./pages/Trials"));
const TrialDetails = lazy(() => import("./pages/TrialDetails"));
const Staff = lazy(() => import("./pages/Staff"));
const Activity = lazy(() => import("./pages/Activity"));

const PageLoading = () => (
  <Box sx={{ display: "flex", justifyContent: "center", mt: 8 }}><CircularProgress /></Box>
);

const clearSession = () => session.clear();

const ProtectedLayout = ({ children, adminOnly = false }) => {
  const location = useLocation();
  const token = session.token();
  const [user, setUser] = useState(currentUser);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Re-check the account with the server so a role change applies at once.
  useEffect(() => {
    if (!token) return;
    authAPI
      .me()
      .then((fresh) => {
        localStorage.setItem("admin_user", JSON.stringify(fresh));
        setUser(fresh);
      })
      .catch(() => {});
  }, [token, location.pathname]);

  // Close the mobile menu after navigating.
  useEffect(() => setMobileOpen(false), [location.pathname]);

  const hasStaffAccess = ["staff", "admin"].includes(user?.role);

  if (!token || !hasStaffAccess) {
    clearSession();
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (adminOnly && user.role !== "admin") {
    return <Navigate to="/" replace />;
  }

  return (
    <Box sx={{ display: "flex", height: "100vh", bgcolor: "background.default" }}>
      <Sidebar user={user} mobileOpen={mobileOpen} onMobileClose={() => setMobileOpen(false)} />
      <Box sx={{ flexGrow: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <DemoNotice />
        <Topbar user={user} onMenuClick={() => setMobileOpen(true)} />
        <Box component="main" sx={{ flexGrow: 1, overflow: "auto" }}>
          <Box sx={{ maxWidth: 1440, mx: "auto" }}>
            {/* A new page starts without the previous one's error. */}
            <ErrorBoundary key={location.pathname}>
              <Suspense fallback={<PageLoading />}>{children}</Suspense>
            </ErrorBoundary>
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<ProtectedLayout><Overview /></ProtectedLayout>} />
        <Route path="/issues" element={<ProtectedLayout><Dashboard /></ProtectedLayout>} />
        <Route path="/map" element={<ProtectedLayout><MapView /></ProtectedLayout>} />
        <Route path="/checks" element={<ProtectedLayout><RepairChecks /></ProtectedLayout>} />
        <Route path="/issue/:id" element={<ProtectedLayout><IssueDetails /></ProtectedLayout>} />
        <Route path="/city" element={<ProtectedLayout><CityRecords /></ProtectedLayout>} />
        <Route path="/city/visit/:id" element={<ProtectedLayout><PlaceVisit /></ProtectedLayout>} />
        <Route path="/trials" element={<ProtectedLayout><Trials /></ProtectedLayout>} />
        <Route path="/trials/:id" element={<ProtectedLayout><TrialDetails /></ProtectedLayout>} />
        <Route path="/staff" element={<ProtectedLayout adminOnly><Staff /></ProtectedLayout>} />
        <Route path="/activity" element={<ProtectedLayout adminOnly><Activity /></ProtectedLayout>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
