import React from "react";
import { repairsAPI } from "../api/api";
import { RESULTS, announceChange, checkTitle } from "../repairs";
import VisitDialog from "./VisitDialog";

/** A visit to a repaired issue. Whoever saves "the damage is back" opens it again. */
const RecordVisitDialog = ({ check, issue, onClose, onSaved }) => (
  <VisitDialog
    subtitle={`${issue.title} · ${checkTitle(check)}`}
    results={RESULTS}
    noteHelp={(result) => (RESULTS[result]?.needsPhoto ? "Citizens see the answer, the note and the photo." : "Only staff see this.")}
    hintFor={(result) => result === "failed" && "Saving opens the issue again and tells the people who follow it."}
    onClose={onClose}
    onSave={async (seen) => {
      const updated = await repairsAPI.record(check.id, seen);
      announceChange();
      onSaved(updated, seen.result === "failed" ? "The damage is back: the issue is open again." : "Visit recorded.");
    }}
  />
);

export default RecordVisitDialog;
