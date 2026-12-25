# Repair checks

"Resolved" says that somebody finished the work, not that it lasted. CivicFix looks again after every repair, opens the issue again when the damage is back, and shows who has to act. Code: [`repairs.js`](../../apps/api/src/services/repairs.js) (planning, who must act, statistics), [`drafts.js`](../../apps/api/src/services/drafts.js) (the letters) and [`repairController.js`](../../apps/api/src/controllers/repairController.js).

```mermaid
flowchart TD
  resolved["Issue resolved"] --> plan["Visits planned after 30 and 90 days,<br/>and 30 days before a contractor's liability ends"]
  resolved --> ask["App asks the reporter and supporters:<br/>Is it really fixed?"]
  ask -- "No, still there" --> today["Visit planned for today, top of the list"]
  staff["Heavy rain (15 mm), 1 repair in 10 at random,<br/>or staff ask"] --> visit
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
| One repair in ten is also looked at early, on a random day 3 to 21 days after it, and the reason is recorded | Nobody can know which ones, and areas that complain less are looked at too |
| 15 mm of rain or more in a day plans one visit for each road and drain repair of the last year, for the day after | Rain brings back holes and floods. Staff enter the rain, or a weather service does ([configuration](../reference/configuration.md#other)) |
| Only the reporter and supporters are asked | They know the place. One answer each, which they can change |

Issues resolved before version 1.2 get no visits by themselves. Staff can plan one on the issue page.

## Who must act

Staff record a contractor, another agency or the city itself, and for a contractor the end of the defect liability period. The draft goes to the contractor until that day (inclusive) and becomes a work order for the city afterwards, saying when the liability ended. It contains only what is on record, leaves `[gaps]` for what is missing, and is for an engineer to check, edit and send. CivicFix sends nothing; **Record as sent** keeps the text in the activity log, and **Reject** keeps the reason. Letters come in English and Kannada; the Kannada text needs a native reader before its first use.

When a new report comes in where the same kind of problem was repaired within 50 m in the past two years, its page shows that repair, how long it lasted and who is still liable.

Contractors' names are for staff only. The overview shows how many of their repairs held as plain counts; a score needs [100 checked repairs](city-records.md#wards-and-contractors).

## Another agency

An issue that belongs to somebody else, such as the water board, is passed to them with their reference number. It stays open, and nobody can resolve it, until they confirm the repair with a photo (or send it back). Then the visits after 30 and 90 days are planned as for any repair.

## Two photos

When the [helper service](../../apps/ai/README.md) runs, the photo of a visit is compared with the one of the repair: is it the same spot, and what has changed? It is a hint next to the photos, never a decision ([limits](city-records.md#photos)).

## Not included

- **Sending** notices. An engineer sends them.
- A visit is never skipped because a repair looks fine on paper. The prediction only orders the city's own closed complaints ([City records](city-records.md)).

## Testing

`repairNotice.test.js` (unit) covers the letters and liability dates, `handover.test.js` the agencies. `repairs.test.js` (integration) covers planning, visits, several people at once, residents' answers, the list, statistics and who sees what. The portal test *a repair is checked again* and the phone flow `07-resolution-photo` go through it on screen.
