import React from "react";
import { Alert, Box, Button } from "@mui/material";

// Without this, an error in one page leaves staff with a blank screen.
class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error("Page failed:", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Box sx={{ p: 3 }}>
        <Alert
          severity="error"
          action={<Button color="inherit" size="small" onClick={() => window.location.reload()}>Reload</Button>}
        >
          Something went wrong on this page. Your saved changes are safe.
        </Alert>
      </Box>
    );
  }
}

export default ErrorBoundary;
