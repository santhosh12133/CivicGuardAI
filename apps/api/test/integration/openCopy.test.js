const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { AuditEntry, CityRecord, Handover, Issue, IssueUpdate, RainDay, SiteVisit, Trial, TrialSite, User, Work, sequelize } = require('../../src/models');
const { savePhoto } = require('../../src/utils/photoStore');
const { TABLES, writeOpenCopy } = require('../../src/services/openCopy');

// "The city can take its records to another provider": everything in open formats.

let api;
let staff;
let citizen;
let dir;
const url = (n) => `http://localhost/uploads/issue-1-${String(n).padStart(24, '0')}.jpg`;
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

before(async () => {
  api = await startTestServer();
  staff = await api.createUser('staff');
  citizen = await api.createUser('citizen');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-copy-'));
});
after(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  await api.close();
});

test('all records as CSV, JPEG and text, without residents and without what a trial still hides', async () => {
  const photo = await makePhoto({ bare: true });
  for (const n of [1, 2, 3]) await savePhoto({ name: path.basename(url(n)), data: photo, thumb: photo });
  const issue = await Issue.create({
    title: '=HYPERLINK("x")', description: 'ರಸ್ತೆ ಗುಂಡಿ, "large"\nnear the school', category: 'pothole', latitude: 12.9, longitude: 77.6, address: 'MG Road',
    status: 'Open', photo_url: url(1), user_id: citizen.user.id, assigned_to: staff.user.id,
  });
  await IssueUpdate.create({ issue_id: issue.id, user_id: citizen.user.id, to_status: 'Open', photo_url: url(9) }); // a photo that is lost
  await IssueUpdate.create({ issue_id: issue.id, user_id: staff.user.id, note: 'Seen' });
  const record = (ref) => CityRecord.create({ ref, category: 'pothole', kind_text: 'Potholes', filed_on: '2026-10-01', closed: true, check_reason: 'random', visit_result: 'damage', risk_reasons: ['Close to a school', 'Rain'] });
  const [first, second] = [await record('A-1'), await record('A-2')];
  await Handover.create({ record_id: first.id, agency: 'BWSSB', sent_on: '2026-11-01', created_by: staff.user.id });
  await SiteVisit.create({ record_id: first.id, result: 'damage', visited_at: new Date(), photo_url: url(2), visited_by: staff.user.id });
  const trial = await Trial.create({ name: 'Ward 1', starts_on: '2026-12-01', working_days: 10, ranked_sites: 1, random_sites: 1, second_sites: 0, ranked_by: 'risk', seal: 'x', sealed: 'secret list' });
  const site = await TrialSite.create({ trial_id: trial.id, number: 1, record_id: second.id });
  await SiteVisit.create({ record_id: second.id, trial_site_id: site.id, result: 'damage', visited_at: new Date(), photo_url: url(3), note: 'sealed answer' });
  await RainDay.create({ day: '2026-11-02', mm: 20.5 });
  // More rows than fit in one part.
  await sequelize.query("INSERT INTO works (job_code, contractor, address, completed_on, created_at) SELECT 'J-' || n, 'Example Constructions', '', '2026-01-01', now() FROM generate_series(1, 12001) AS n");

  const result = await writeOpenCopy({ dir });
  assert.deepEqual([result.rows.issues, result.rows.contractor_works, result.rows.city_complaints, result.photos], [1, 12001, 2, 2]);
  assert.deepEqual(result.missing, [path.basename(url(9))]);
  for (const [name] of TABLES) assert.ok(read(`${name}.csv`).startsWith('\uFEFF'), name);
  assert.match(read('issues.csv'), /'=HYPERLINK/); // a spreadsheet must not run it
  assert.match(read('issues.csv'), /ರಸ್ತೆ ಗುಂಡಿ, ""large""/);
  assert.match(read('issues.csv'), new RegExp(`${staff.user.name}.*issue-1-0+1\\.jpg`));
  assert.equal(new Set(read('contractor_works.csv').trim().split('\r\n')).size, 12002);
  assert.match(read('city_complaints.csv'), /A-1,.*Close to a school\. Rain,random/);
  assert.match(read('agency_handovers.csv'), /,A-1,BWSSB,/);
  assert.match(read('rain.csv'), /2026-11-02,20\.5,staff/);
  assert.match(read('README.txt'), /A ward trial is running/);
  assert.match(read('README.txt'), /1 photos are named in the tables but were not found/);
  assert.ok(fs.readFileSync(path.join(dir, 'photos', path.basename(url(1)))).equals(photo));
  execFileSync('sha256sum', ['-c', '--quiet', 'SHA256SUMS'], { cwd: dir });

  const everything = [...TABLES.map(([name]) => read(`${name}.csv`)), read('README.txt')].join('\n');
  for (const secret of [citizen.user.email, citizen.user.name, citizen.user.id, 'sealed answer', 'secret list', path.basename(url(3))]) assert.ok(!everything.includes(secret), secret);
  assert.match(read('city_complaints.csv'), /A-2,.*Close to a school\. Rain,,,,,,/); // on the list of a running trial: no reason, no result
  assert.equal(await AuditEntry.count({ where: { action: 'data.handed_out' } }), 1);

  // Never over something else, and the trial's places appear when it is over.
  await assert.rejects(writeOpenCopy({ dir }), /not empty/);
  await trial.update({ status: 'finished' });
  fs.rmSync(dir, { recursive: true });
  await writeOpenCopy({ dir });
  assert.match(read('city_complaint_visits.csv'), /sealed answer/);
  assert.match(read('trial_places.csv'), /,1,A-2,false/);
  assert.ok(await User.count());
  assert.equal(await Work.count(), 12001);
});
