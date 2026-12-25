import React, { useState } from "react";
import { Box, Button, Card, CardContent, Chip, CircularProgress, Link, Stack, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { issuesAPI } from "../api/api";
import { evidenceBadge, REVIEW_REASONS, STATUS_COLORS } from "../categories";

const formatTime = (value) =>
  new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const Fact = ({ label, children }) => (
  <Box>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="body2">{children}</Typography>
  </Box>
);

const locationText = ({ location, distance_m: distance }) =>
  location === "photo"
    ? `Photo GPS is ${distance} m from the reported spot`
    : "The photo has no GPS. The location comes from the reporter's phone only.";

const whyListed = (duplicate) =>
  [duplicate.similar_photo && "similar photo", duplicate.nearby && `${duplicate.distance_m} m away`].filter(Boolean).join(", ");

// What the photo proved, why the report needs a look, and reports that may be
// about the same problem. Not shown to citizens.
const EvidenceCard = ({ issue, onSaved, onError }) => {
  const [saving, setSaving] = useState(false);
  const badge = evidenceBadge(issue);
  const reasons = issue.needs_review ? issue.review_reasons || [] : [];
  const duplicates = issue.possible_duplicates || [];

  const setNeedsReview = async (needsReview) => {
    try {
      setSaving(true);
      onSaved(
        await issuesAPI.update(issue.id, { needs_review: needsReview }),
        needsReview ? "Sent back for review." : "Marked as reviewed."
      );
    } catch (err) {
      onError(err.response?.data?.message || err.message || "Failed to save the review");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card component="section" aria-label="Evidence">
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5, gap: 1 }}>
          <Typography variant="h6">Evidence</Typography>
          <Chip label={badge.label} color={badge.color} size="small" variant={issue.needs_review ? "filled" : "outlined"} />
        </Stack>

        <Stack spacing={1.5}>
          {issue.needs_review && (
            <Box component="ul" sx={{ m: 0, pl: 2.5 }} aria-label="Why it needs review">
              {(reasons.length ? reasons : [null]).map((reason) => (
                <Typography component="li" variant="body2" key={reason || "older"}>
                  {REVIEW_REASONS[reason] || "The photo could not be fully checked when it was reported."}
                </Typography>
              ))}
            </Box>
          )}
          {issue.evidence?.captured_at && (
            <Fact label="Photo taken">
              {formatTime(issue.evidence.captured_at)}
              {!issue.evidence.captured_at_zone_known && " (time zone unknown)"}
            </Fact>
          )}
          {issue.evidence && <Fact label="Location">{locationText(issue.evidence)}</Fact>}
          {!issue.evidence && !issue.needs_review && (
            <Typography variant="body2" color="text.secondary">
              No photo check was recorded for this report.
            </Typography>
          )}
          {issue.reviewed_at && (
            <Fact label="Reviewed by">
              {issue.reviewer?.name || "Removed account"}, {formatTime(issue.reviewed_at)}
            </Fact>
          )}

          {duplicates.length > 0 && (
            <Box>
              <Typography variant="caption" color="text.secondary">Possibly the same problem</Typography>
              <Stack component="ul" spacing={0.75} sx={{ listStyle: "none", m: 0, mt: 0.5, p: 0 }} aria-label="Possible duplicates">
                {duplicates.map((duplicate) => (
                  <Stack component="li" key={duplicate.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Box sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={`/issue/${duplicate.id}`} variant="body2" sx={{ overflowWrap: "anywhere" }}>
                        {duplicate.title}
                      </Link>
                      <Typography variant="caption" color="text.secondary" component="div">{whyListed(duplicate)}</Typography>
                    </Box>
                    <Chip label={duplicate.status} color={STATUS_COLORS[duplicate.status] || "default"} size="small" />
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}

          {issue.needs_review ? (
            <Button variant="contained" onClick={() => setNeedsReview(false)} disabled={saving}>
              {saving ? <CircularProgress size={20} /> : "Mark as reviewed"}
            </Button>
          ) : (
            <Button variant="outlined" onClick={() => setNeedsReview(true)} disabled={saving}>
              {saving ? <CircularProgress size={20} /> : "Send back for review"}
            </Button>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
};

export default EvidenceCard;
