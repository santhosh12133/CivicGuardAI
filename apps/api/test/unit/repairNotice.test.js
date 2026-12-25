const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { draftNotice } = require('../../src/services/drafts');
const { responsibleFor } = require('../../src/services/repairs');

// The letter to whoever has to act says only what the record shows.

const issue = (fields = {}) => ({
  id: '0b9e6d0a-0000-4000-8000-000000000001',
  title: 'Deep pothole near the signal',
  category: 'pothole',
  address: 'MG Road, Bengaluru',
  latitude: '12.971600',
  longitude: '77.594600',
  photo_url: 'https://api.example.com/uploads/report.jpg',
  created_at: new Date('2026-08-01T10:00:00Z'),
  status: 'Open',
  ...fields,
});
const failed = {
  checked_at: new Date('2026-10-05T06:00:00Z'),
  repaired_at: new Date('2026-09-04T20:00:00Z'),
  note: 'Edges broken, 40 cm wide',
  photo_url: 'https://api.example.com/uploads/visit.jpg',
};
const today = '2026-10-06';

test('a contractor who is still liable is asked to make the repair good', () => {
  const notice = draftNotice(
    issue({ responsible_type: 'contractor', responsible_name: 'Roadworks & Sons', liable_until: '2027-03-31' }),
    { failed, supporters: 3, today }
  );
  assert.equal(notice.kind, 'contractor');
  assert.equal(notice.to, 'Roadworks & Sons');
  assert.equal(notice.subject, 'Repair has failed: Pothole, MG Road, Bengaluru');
  assert.match(notice.body, /^To: Roadworks & Sons\nDate: 6 October 2026\n/);
  assert.match(notice.body, /visited on 5 October 2026 and the damage was found again/);
  assert.match(notice.body, /liable for defects in this work until 31 March 2027/);
  assert.match(notice.body, /Repaired: 4 September 2026/);
  assert.match(notice.body, /Visited: 5 October 2026, 31 days after the repair/);
  assert.match(notice.body, /Found: Edges broken, 40 cm wide/);
  assert.match(notice.body, /Also seen by: 3 other residents/);
  assert.match(notice.body, /uploads\/visit\.jpg/);
  assert.match(notice.body, /query=12\.9716,77\.5946/);
  assert.match(notice.body, /make the repair good under your contract/);
});

test('once the liability has ended it becomes a work order for the city, and says why', () => {
  const notice = draftNotice(
    issue({ responsible_type: 'contractor', responsible_name: 'Roadworks & Sons', liable_until: '2026-10-05' }),
    { failed, today }
  );
  assert.equal(notice.kind, 'city');
  assert.equal(notice.to, 'City repair crew');
  assert.match(notice.body, /liability of the contractor, Roadworks & Sons, ended on 5 October 2026/);
  assert.doesNotMatch(notice.body, /under your contract/);
});

test('the last day of the liability still counts', () => {
  const last = issue({ responsible_type: 'contractor', liable_until: today });
  assert.equal(responsibleFor(last, today).liable, true);
  assert.equal(responsibleFor(last, '2026-10-07').liable, false);
  assert.equal(draftNotice(last, { today }).kind, 'contractor');
});

test('missing facts are left for the engineer, not made up', () => {
  const contractor = draftNotice(issue({ responsible_type: 'contractor' }), { failed, today });
  assert.equal(contractor.to, '[contractor]');
  assert.match(contractor.body, /\[Add the date until which the contractor is liable\.\]/);
  const agency = draftNotice(issue({ responsible_type: 'agency' }), { today });
  assert.equal(agency.to, '[agency]');
  const bare = draftNotice(issue({ address: null, photo_url: null }), { today });
  assert.equal(bare.kind, 'city');
  assert.equal(bare.subject, 'Work order: Pothole, 12.9716, 77.5946');
  assert.match(bare.body, /reported by a resident/);
  assert.doesNotMatch(bare.body, /Repaired:|Visited:|Found:|Photo|Also seen|null|undefined|NaN/);
});

test('another agency is asked to repair it', () => {
  const notice = draftNotice(issue({ responsible_type: 'agency', responsible_name: 'BWSSB', category: 'drainage' }), { today });
  assert.equal(notice.kind, 'agency');
  assert.equal(notice.subject, 'Request for repair: Drainage / sewage, MG Road, Bengaluru');
  assert.match(notice.body, /belongs to your organisation/);
  assert.match(notice.body, /your reference number/);
});

test('a liability date is ignored for anyone but a contractor', () => {
  assert.deepEqual(responsibleFor(issue({ responsible_type: 'city', liable_until: '2027-01-01' }), today), {
    type: 'city', name: null, liable_until: null, liable: null,
  });
  assert.equal(responsibleFor(issue(), today), null);
});
