import React, { useEffect, useState } from "react";
import { Alert, Chip, LinearProgress, Paper, Skeleton, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import { cityAPI, errorText } from "../../api/api";
import { number } from "../../city";

const VERDICTS = {
  better: { label: "Better than expected", color: "success" },
  as_expected: { label: "As expected", color: "default" },
  worse: { label: "Fails more often", color: "error" },
};

/** Contractors compared fairly: with what is to be expected on such roads. */
const Contractors = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    cityAPI.contractors().then(setData).catch((err) => setError(errorText(err, "Could not load the contractors")));
  }, []);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Skeleton variant="rounded" height={240} />;
  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>
        A score appears after {data.minimum} checked repairs. It compares the failures with what is to be expected on roads with the same history, so nobody is blamed for a road that always breaks. Look at the cases before you act on it.
      </Alert>
      {data.contractors.length === 0 ? (
        <Typography color="text.secondary">No repair of a named contractor has been checked yet.</Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: "14px" }}>
          <Table size="small" aria-label="Contractors" sx={{ minWidth: 640 }}>
            <TableHead>
              <TableRow>
                <TableCell>Contractor</TableCell>
                <TableCell align="right">Checked</TableCell>
                <TableCell align="right">Failed</TableCell>
                <TableCell align="right">Expected on such roads</TableCell>
                <TableCell>Result</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.contractors.map((row) => (
                <TableRow key={row.name}>
                  <TableCell sx={{ overflowWrap: "anywhere" }}>{row.name}</TableCell>
                  <TableCell align="right">{number.format(row.checked)}</TableCell>
                  <TableCell align="right">{row.score === null ? "—" : row.failed}</TableCell>
                  <TableCell align="right">{row.score === null ? "—" : row.expected}</TableCell>
                  <TableCell>
                    {row.score === null ? (
                      <>
                        <LinearProgress variant="determinate" value={(100 * row.checked) / data.minimum} sx={{ maxWidth: 160, borderRadius: 1, mb: 0.25 }} aria-label={`${row.checked} of ${data.minimum} checked`} />
                        <Typography variant="caption" color="text.secondary">{row.needed} more until there is a score</Typography>
                      </>
                    ) : (
                      <Chip size="small" label={`${VERDICTS[row.verdict].label} (${row.score})`} color={VERDICTS[row.verdict].color} />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>50 is as expected; higher is better.</Typography>
    </>
  );
};

export default Contractors;
