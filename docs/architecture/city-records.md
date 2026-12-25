# City records

The city already has a complaint system. CivicFix reads its files, finds closed complaints that are worth a look, and follows them until a repair holds. It needs no live connection and changes nothing in the city's system. Code: [`apps/api/src/services/`](../../apps/api/src/services) (`cityFiles`, `cityImports`, `noteReader`, `checkList`, `wards`, `contractors`, `risk`, `rain`, `urgency`, `trials`, `openCopy`) and the [helper service](../../apps/ai/README.md).

```mermaid
flowchart LR
  files["City's CSV files<br/>complaints · contractor works<br/>residents' answers · places · rain"] --> read["Rows checked:<br/>wrong dates and places refused"]
  read --> note["Closing note read<br/>(English, Kannada)"]
  read --> risk["Chance of a repeat<br/>within 90 days"]
  note & risk --> list["List to check,<br/>with the reason"]
  rain["15 mm of rain"] --> list
  chance["1 closure in 10,<br/>at random"] --> list
  list --> draft["Message approved<br/>or rejected"]
  list --> visit["Visit"]
  list --> agency["Passed to<br/>another agency"]
  visit -- damage --> issue["Issue opens,<br/>with who is liable"]
  agency -- "their photo" --> watch["Visits after<br/>30 and 90 days"]
  issue --> watch
```

## Files

Admins send CSV files under **City records → Files** (`.csv`, also `.gz`; the first line names the columns, in any order and in many spellings).

| File | Needs | Better with |
|---|---|---|
| Complaints | Number, category, date, status, and a ward, address or position | Closing date, closing note, position, contractor, job code |
| Contractor works | Job code, contractor, date of completion | Position, end of the liability |
| Residents' answers | Complaint number, yes or no, date of the call | |
| Schools, hospitals, bus stops | Name, latitude, longitude | |
| Rain | Date, millimetres | |

- A row with a date in the future, swapped or foreign coordinates, or no number is **refused**, counted by reason and listed for download. The other rows are kept.
- **Names, phone numbers and other columns are never stored**, and phone numbers inside notes are removed. The helpline asks residents; CivicFix sees only the complaint number and the answer.
- The same file again changes nothing. A newer file updates, and keeps visits and decisions.
- Reading happens in the background, 1,000 rows at a time, so that other requests go on.
- An admin can take back a file sent by mistake. Complaints that somebody has already worked on stay.

**A prediction needs positions and closing dates.** Bengaluru's public file has neither; everything else on this page works without them.

## Reading the closing note

Rules, not a language model: [`note-rules.txt`](../../apps/api/src/data/note-rules.txt) lists phrases in English and Kannada under five headings, and staff can change it in the portal. The words that decided are marked in the note, so anyone can see why. A note that no rule knows is "no useful detail" and goes to a person; it is never guessed.

## The list

A closed complaint of the last 12 months is on the list for the first reason that fits: a resident says it is not fixed; work still to do; another agency; likely to come back; heavy rain since; nobody could act; no detail; picked at random. The random tenth depends only on the complaint number, so nobody can steer it and it is the same after every import.

Each case has a draft message in English and Kannada that an engineer approves or rejects with a reason. **CivicFix sends nothing.** A case can be passed to another agency without a new complaint; it stays open until they confirm the repair with a photo, and is then looked at again after 30 and 90 days. If the same kind of damage was repaired within 50 m in the past two years, the case says so.

**Link for the visitor** opens a page with the place only. It does not say why the place was chosen, so that the visitor writes what they see.

## Predicting repeats

The helper service trains a LightGBM model on the city's **own** closed complaints with a position: is the same kind of problem reported again within 50 m and 90 days of the closure? It uses only what was known on the day of the closure (earlier complaints at the spot and around it, how long the complaint was open, the season, the kind). It never sees names, notes or contractors, and keeps no data. No model comes with CivicFix.

| Rule | Why |
|---|---|
| At least 2,000 closures and 100 repeats, otherwise no prediction | Fewer give an unreliable model |
| Always tested on closures newer than everything it learned from, with the results shown | That is how it will be used |
| Used only if its list beats counting earlier complaints | Otherwise the simple way is better |
| Checked every month against what happened; switched off when its top tenth no longer comes back 1.3 times as often as all | Then staff decide by hand until it learns again |
| Reasons in words with every chance | The engineer decides, not the model |

A repeat **complaint** is not proof of a failed repair, and areas that complain less are predicted less. The random tenth is there for them.

## Wards and contractors

**Wards first** ranks wards by the complaints to expect in the next 90 days: half the pace of the last 90 days, half that of the last year. The page tests its own ranking on the past. Bengaluru redrew its wards in August and September 2026; the ranking notices this and uses only the time since.

**Contractors** compares each contractor's failed repairs with what is usual for such places (same kind, same history of complaints), so that a contractor with bad roads is not blamed for the roads. There is **no score below 100 checked repairs**; until then the page says how many are missing.

## Photos

| | How | Limits |
|---|---|---|
| Hiding faces and number plates | Before a photo is stored: YuNet (faces), NanoDet (vehicles), PP-OCR and CRNN (writing on vehicles, and writing that looks like an Indian plate). If the helper service is away, the photo is stored and looked at later | Can miss small, turned or half-covered faces and plates |
| Comparing a repair with a visit | Finds the same spot in both photos and marks what has changed | Only a hint. Can miss damage; wet roads and new markings can look like damage. The page says so, and a person decides |

## How urgent an open issue is

0 to 100 points for danger, people who support it, a school, bus stop (100 m) or hospital (200 m) nearby, failed repairs, repeats, growing damage and a liability about to end. The points are in [`urgency.js`](../../apps/api/src/services/urgency.js); the portal shows the reasons and suggests a priority, which staff may ignore.

## Ward trial

A trial shows whether the list finds more failed repairs than chance. Half of its places are the top of the list, half are drawn at random; the visitors get one mixed list. The lists are **sealed** when the trial starts: their SHA-256 sum is shown from the first day, and at the end the text is given out so that anyone can work out the sum again. A second engineer repeats some visits without seeing the first answer. Five pass marks are fixed in advance (used on 80% of working days, 50 of 60 clear answers, no day lost, 80% agreement, at least one failed repair sent on). The report prints on A4 with places to sign.

## The city's records stay the city's

`deploy/hand-over-data.sh` packs everything as CSV, JPEG and text with a list of checksums, for the end of a contract or on request ([backup and recovery](../operations/backup-and-recovery.md#handing-over-the-records)). It leaves out residents' accounts and contact details.

## Measured

On public data, December 2026, with this code. **None of this is a field result:** no ward has used it yet.

| What | Data | Result |
|---|---|---|
| Reading notes, English | 300 real closing notes as they come; 220 with rare wordings | 97.0% and 96.8% as a careful reader would; found 194 of 195 and 191 of 191 doubtful ones |
| Reading notes, Kannada | 80 real notes | 85.0%; found 60 of 61 doubtful ones |
| Predicting repeats | Chicago pothole repairs: learned from 262,093, tested on 57,576 later ones (April 2017 to September 2018) | Of the tenth with the highest chance 84.8% came back (it had said 71.7%), of all 37.4%. AUC 0.753; counting earlier complaints alone 0.679 |
| Ranking wards | Bengaluru's complaints, tested on the 90 days after each date (30 days after the wards changed) | The first fifth of the wards had 49 to 66% of the new complaints in times without changes, and 47% in December 2026, when 48% was the most possible |
| Hiding plates | 25 photos of Indian vehicles | All 25 hidden |
| Hiding too much | 400 photos of potholes | Something hidden in 24; more than 10% of the damage covered in 1 |
| Comparing photos | 238 pairs with **simulated** repairs, new damage, light and camera position | Same spot recognised in all; 83% of new damage marked; something wrongly marked in 2 of 238 unchanged pairs; 0 of 238 different places taken for the same |
| A whole city | 13,16,505 rows from Bengaluru, 2020 to 2026, on two CPU cores | Read in about 70 s; 877 rows refused; 11,36,204 kept (the rest is about other things); pages in 20 to 500 ms; 340 MB of memory |

Read these with care:

- What counts as a correct reading was decided by the developer with AI help, not by city staff. The Kannada rules and letters need a native reader before use.
- A Chicago model says nothing about Bengaluru. The city's own file decides, and the page shows its test.
- Faces were only tested with one portrait at several sizes, and photo comparison only with simulated changes.

Sources: Bengaluru complaints published by Vonter under the [ODbL](https://opendatacommons.org/licenses/odbl/); [311 Service Requests](https://data.cityofchicago.org/), City of Chicago, which makes no warranty for the data. Neither file is part of this repository; the test notes in `apps/api/test/fixtures/closing-notes.json` come from the first and stay under the ODbL.

## Testing

`noteReader`, `cityFiles` and `scores` (unit), `city`, `handover`, `trial` and `openCopy` (integration), the helper's own tests in `apps/ai/tests/`, and `city.spec.js` in the browser. The server workflow installs the helper on Intel and ARM, sends a photo with a face, restores a backup and packs the records.
