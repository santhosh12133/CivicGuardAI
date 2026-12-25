# Showing CivicFix

A walk through the main features in about ten minutes, with sample files. **Everything in the files is invented and marked "Sample".** Never quote a number from the demo as a result; the measured ones are in [City records](../architecture/city-records.md#measured).

## Before

1. Use a test server or your own computer, not one with real records. An admin can take the sample files back afterwards, but places you visited or passed on stay.
2. Make the files on the day, so that the dates fit: `npm run demo-files -- <folder>` in `apps/api/`.
3. Have ready: an admin account, a phone signed in to the portal, and a photo of a damaged road. Try the whole walk once on the same internet connection.
4. Send the four files under **City records → Files** (*Complaints*, *Contractor works*, *Residents' answers*, *Schools*), then **Rules and rain → Learn from the records**.

## The walk

| | Show | What to point out |
|---|---|---|
| 1 | **Files** | Almost 5,000 complaints read in a second. Two rows refused, with the reason. *Staff Name* was in the file and is not kept |
| 2 | **To check** | Closed complaints that need a look, the most telling reason first. At the top: a resident told the helpline that it is not fixed |
| 3 | Open **SAMPLE-1** | The marked words decided, not a black box. Switch the message to Kannada. The engineer approves or rejects; CivicFix sends nothing |
| 4 | Open **SAMPLE-4** | Repaired at the same spot half a year before, by a contractor who is still liable: the city should not pay again |
| 5 | **Link for the visitor**, on the phone | The page does not say why the place was chosen. Record *Damage is there* with a photo and the position |
| 6 | **Open issue** | It has the photo, the place and a letter to the contractor to edit, print or save as PDF. *Urgency* counts the school next to it |
| 7 | Open **SAMPLE-2**, *Pass to another agency* → BWSSB | No new complaint needed. It stays open until they confirm with a photo, and is then visited again after 30 and 90 days |
| 8 | **Rules and rain** | Try your own closing note. Enter 20 mm of rain for yesterday: closed road and drain complaints that nobody has looked at go onto the list, and repairs followed in CivicFix get a visit. The prediction shows its own test |
| 9 | **Wards first**, **Contractors** | No contractor has a score: that takes 100 checked repairs |
| 10 | **Ward trials** → start one with 5 + 5 places | Both lists are sealed from the first minute. This is how a ward can find out whether CivicFix helps |

## Questions to expect

| Question | Honest answer |
|---|---|
| Is it in use? | Not yet. It was tested on public records. The ward trial is the next step, and its pass marks are fixed |
| Does it read Sahaaya live? | No. It reads a file the city exports. A live connection can follow if the city offers one |
| How sure is the prediction? | It must learn from your file, with positions and closing dates, and shows its test before anyone relies on it. Bengaluru's public file has neither |
| Can it be wrong? | Yes. That is why a visit and an engineer decide, and why one closure in ten is checked at random |
| Who sees residents' data? | Names and phone numbers in the city's files are not kept. Faces and number plates are hidden in photos; it can miss some |
| What if we stop? | All records are handed over as CSV and photos |
