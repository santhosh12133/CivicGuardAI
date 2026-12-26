import React, { useEffect, useState } from "react";
import { Alert, Box, Button, MenuItem, Paper, Skeleton, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { cityAPI, errorText } from "../../api/api";
import { formatDay, useCategories } from "../../categories";
import { number, percent } from "../../city";

const SHOWN = 50;
const WIDE = { display: { xs: "none", sm: "table-cell" } }; // left out on a phone

/** Where most complaints are to be expected in the next 90 days, and whether such a list was right before. */
const Wards = () => {
  const categories = useCategories();
  const [, setParams] = useSearchParams();
  const [category, setCategory] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);

  useEffect(() => {
    let current = true;
    setData(null);
    cityAPI.wards(category).then((result) => current && (setData(result), setError(""))).catch((err) => current && setError(errorText(err, "Could not rank the wards")));
    return () => { current = false; };
  }, [category]);

  const tested = data?.tested;
  const longer = data?.window > 90;
  const top = data?.wards.length ? Math.ceil(data.wards.length / 5) : 0;
  return (
    <>
      <TextField select size="small" label="Kind" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 220, mb: 2 }}>
        <MenuItem value="">All kinds</MenuItem>
        {categories.map((item) => <MenuItem key={item.id} value={item.id}>{item.label}</MenuItem>)}
      </TextField>
      {error && <Alert severity="error">{error}</Alert>}
      {!data && !error && <Skeleton variant="rounded" height={320} />}
      {data && !data.wards.length && <Typography color="text.secondary">No complaints with a ward for this kind.</Typography>}
      {data?.wards.length > 0 && (
        <>
          <Alert severity={tested ? "success" : "info"} sx={{ mb: 2 }}>
            {tested
              ? `Tested on what really happened: made ${tested.days} days earlier, the first fifth of this list had ${percent(tested.found)} of the complaints that then came. A perfect list would have had ${percent(tested.possible)}, a random one 20%.`
              : "This list can't be tested yet: there are too few complaints, or the wards were redrawn a short time ago."}
            {data.window < 365 && ` The wards were redrawn, so only the last ${data.window} days count.`}
          </Alert>
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: "14px" }}>
            <Table size="small" aria-label="Wards to inspect first">
              <TableHead>
                <TableRow>
                  <TableCell>#</TableCell>
                  <TableCell>Ward</TableCell>
                  <TableCell align="right">Expected in 90 days</TableCell>
                  <TableCell align="right" sx={WIDE}>Last {Math.min(90, data.window)} days</TableCell>
                  {longer && <TableCell align="right" sx={WIDE}>Last {data.window === 365 ? "year" : `${data.window} days`}</TableCell>}
                  <TableCell align="right">Closures to check</TableCell>
                  <TableCell align="right" sx={WIDE}>Visits: damage</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.wards.slice(0, all ? undefined : SHOWN).map((ward, index) => (
                  <TableRow key={ward.ward} sx={index < top ? { bgcolor: "action.hover" } : undefined}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell>{ward.ward}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{number.format(Math.round(ward.expected))}</TableCell>
                    <TableCell align="right" sx={WIDE}>{number.format(ward.recent)}</TableCell>
                    {longer && <TableCell align="right" sx={WIDE}>{number.format(ward.longer)}</TableCell>}
                    <TableCell align="right">
                      {ward.to_check > 0 ? <Button size="small" onClick={() => setParams({ ward: ward.ward, ...(category && { category }) })}>{number.format(ward.to_check)}</Button> : 0}
                    </TableCell>
                    <TableCell align="right" sx={WIDE}>{ward.failed_visits + ward.good_visits ? `${ward.failed_visits} of ${ward.failed_visits + ward.good_visits}` : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Box sx={{ mt: 1 }}>
            {data.wards.length > SHOWN && <Button onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${data.wards.length} wards`}</Button>}
            <Typography variant="caption" color="text.secondary" component="p">
              As of {formatDay(data.day)}. Half of the forecast is the pace of the last weeks, half the pace over the longer time. The shaded fifth comes first.
            </Typography>
          </Box>
        </>
      )}
    </>
  );
};

export default Wards;
