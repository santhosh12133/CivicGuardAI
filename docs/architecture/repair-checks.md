# Repair checks

"Resolved" says that somebody finished the work, not that it lasted. CivicFix looks again after every repair, opens the issue again when the damage is back, and shows who has to act. Code: [`repairs.js`](../../apps/api/src/services/repairs.js) (planning, who must act, the letter, statistics) and [`repairController.js`](../../apps/api/src/controllers/repairController.js).

```mermaid
flowchart TD
  resolved["Issue resolved"] --> plan["Visits planned after 30 and 90 days,<br/>and 30 days before a contractor's liability ends"]
  resolved --> ask["App asks the reporter and supporters:<br/>Is it really fixed?"]
  ask -- "No, still there" --> today["Visit planned for today, top of the list"]
  staff["Staff ask, e.g. after heavy rain"] --> visit
  plan --> visit{"Staff visit:<br/>what is there now?"}
  today --> visit
  visit -- "The repair is holding" --> hold["Timeline entry with photo;<br/>later visits stay planned"]
  visit -- "The damage is back" --> open["Issue opens again;<br/>people who follow it are told"]
  visit -- "Cannot tell / not found" --> note["Kept for staff only"]
  open --> letter["Draft notice: contractor while liable,<br/>other agency, or work order for the city"]
```

## Rules

| Rule | Why |
|---|---|
| "Holding" and "the damage is back" need a photo taken at the visit | A finding that costs somebody money, or closes a case, should have proof |
| The visitor's position is optional; its distance from the reported spot is stored | Shows that they were there, without shutting out phones with no signal |
| One open visit of each kind per issue (a unique index) | Two staff members resolving an issue at once, or ten residents saying "no", plan one visit |
| Two people recording the same visit: the first wins, the other gets `409` | The issue row is locked while a visit is saved |
| Reopening an issue cancels its visits and clears residents' answers | There is no repair to look at. Visits already made stay on record |
| A repair that failed loses its resolution photo; the timeline keeps it | An old photo must not count as proof of the next repair |
| Only the reporter and supporters are asked | They know the place. One answer each, which they can change |

Issues resolved before version 1.2 get no visits by themselves. Staff can plan one on the issue page.

## Who must act

Staff record a contractor, another agency or the city itself, and for a contractor the end of the defect liability period. The draft goes to the contractor until that day (inclusive) and becomes a work order for the city afterwards, saying when the liability ended. It contains only what is on record, leaves `[gaps]` for what is missing, and is for an engineer to check, edit and send. CivicFix sends nothing; **Record as sent** keeps the text in the activity log.

When a new report comes in where the same kind of problem was repaired within 50 m in the past two years, its page shows that repair, how long it lasted and who is still liable.

Contractors' names are for staff only. The overview shows how many of their repairs held as plain counts, not as a score: a few visits prove little.

## Not included

- **Predicting** which repairs will fail, reading the closing notes of other systems, and comparing two photos automatically. Every repair is visited; the list is ordered by who asked and how long a visit is overdue.
- **Rain.** Staff plan a visit after heavy rain themselves; no weather service is connected.
- **Sending** notices, or keeping a register of contracts.

## Testing

`repairNotice.test.js` (unit) covers the letters and liability dates. `repairs.test.js` (integration) covers planning, visits, several people at once, residents' answers, the list, statistics and who sees what. The portal test *a repair is checked again* and the phone flow `07-resolution-photo` go through it on screen.
