import React, { useEffect, useState } from "react";
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import { useParams } from "react-router-dom";
import { cityAPI, errorText } from "../api/api";
import { categoryLabel, useCategories } from "../categories";
import { VISIT_RESULTS, mapsLink } from "../city";
import VisitDialog from "../components/VisitDialog";

/**
 * For whoever goes to a place from the city's files. It does not say why the
 * place is on the list, so that they write down what they see and nothing else.
 */
const PlaceVisit = () => {
  const { id } = useParams();
  const categories = useCategories();
  const [place, setPlace] = useState(null);
  const [visiting, setVisiting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    cityAPI.place(id).then(setPlace).catch((err) => setError(errorText(err, "Could not open this place")));
  }, [id]);

  const kind = place && (place.kind_text || categoryLabel(categories, place.category));
  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 640 }}>
      <Typography variant="h4" component="h1" gutterBottom>Visit a place</Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {!place && !error && <CircularProgress />}
      {place && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: "14px" }}>
          <Stack spacing={2}>
            <Box>
              <Typography variant="h6" component="h2" sx={{ overflowWrap: "anywhere" }}>{[place.address, place.ward].filter(Boolean).join(", ") || "No address in the file"}</Typography>
              <Typography color="text.secondary">{kind}, reported and closed before</Typography>
            </Box>
            {saved ? (
              <Alert severity="success">Saved. Thank you.</Alert>
            ) : (
              <>
                {place.visited && <Alert severity="info">Somebody has been here before. You can add another visit.</Alert>}
                <Typography>Go there, look at the place, and record what you see now.</Typography>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                  <Button variant="contained" size="large" onClick={() => setVisiting(true)}>Record visit</Button>
                  <Button variant="outlined" size="large" component="a" href={mapsLink(place)} target="_blank" rel="noreferrer">{place.latitude === null ? "Search on the map" : "Directions"}</Button>
                </Stack>
              </>
            )}
          </Stack>
        </Paper>
      )}
      {visiting && (
        <VisitDialog
          subtitle={[kind, place.address || place.ward].filter(Boolean).join(" · ")} results={VISIT_RESULTS} askPhotoNumber noteHelp="Describe only what you see."
          onClose={() => setVisiting(false)}
          onSave={async (seen) => { await cityAPI.visit(place.id, seen); setVisiting(false); setSaved(true); }}
        />
      )}
    </Box>
  );
};

export default PlaceVisit;
