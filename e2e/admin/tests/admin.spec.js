// End-to-end checks of every admin-portal feature against a real API and
// database seeded by apps/api/test/e2e/seed.js. Tests run in order and build
// on each other (like a staff member's working day).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const seed = JSON.parse(fs.readFileSync(process.env.SEED_FILE, 'utf8'));

// The API runs with EMAIL_PROVIDER=log, so "sent" emails are in its log.
const latestEmailCode = (email) => {
  const lines = fs.readFileSync(process.env.API_LOG, 'utf8').split('\n');
  const line = [...lines].reverse().find((l) => l.includes(`[notify:email] to ${email}`));
  return line && line.match(/code is (\d{6})/)[1];
};
const RESOLUTION_PHOTO = path.join(__dirname, '..', '..', '..', 'apps', 'api', 'test', 'fixtures', 'streetlight.jpg');

test.describe.configure({ mode: 'serial' });

// Signs in and, unless a refusal is expected, waits until the session is
// stored and the Overview page is shown.
const login = async (page, email, password, { expectSuccess = true } = {}) => {
  await page.goto('/login');
  await page.getByLabel(/Email Address/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  if (expectSuccess) {
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  }
};

const logout = async (page) => {
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
};

const pickOption = async (page, label, option) => {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

// Calls the API directly as one of the seeded people, to prepare a test.
const callAs = async (page, who, method, url, data) => {
  const signIn = await page.request.post(`${seed.api}/api/auth/login`, { data: { email: who.email, password: who.password } });
  return page.request.fetch(`${seed.api}${url}`, {
    method,
    headers: { Authorization: `Bearer ${(await signIn.json()).token}` },
    ...(data && { data }),
  });
};

const stat = (page, label) => page.getByTestId(`stat-${label}`);
// The row of buttons for a status, in the list of issues and on an issue.
const setStatus = (page, name) => page.getByRole('group', { name: 'Status' }).getByRole('button', { name, exact: true }).click();
const rows = (page) => page.locator('.MuiDataGrid-row');

let staffEmail;
let staffPassword;

test('citizens cannot sign in to the admin portal', async ({ page }) => {
  await login(page, seed.asha.email, seed.asha.password, { expectSuccess: false });
  await expect(page.getByText('restricted to staff and admin')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('wrong password shows an error', async ({ page }) => {
  await login(page, seed.admin.email, 'definitely-wrong', { expectSuccess: false });
  await expect(page.getByText('Invalid credentials')).toBeVisible();
});

test('admin sees the overview statistics', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(stat(page, 'Total issues')).toHaveText('3');
  await expect(stat(page, 'Open')).toHaveText('2');
  await expect(stat(page, 'In Progress')).toHaveText('1');
  await expect(stat(page, 'Resolved')).toHaveText('0');
  await expect(stat(page, 'Needs review')).toHaveText('2');
  await expect(page.getByTestId('stat-reported-7d')).toHaveText('3');
  await expect(page.getByLabel('Pothole: 1')).toBeVisible();
  await expect(page.getByLabel('Garbage: 1')).toBeVisible();
});

test('overview cards open the issue list with the matching filter', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByLabel('Garbage: 1').click();
  await expect(page).toHaveURL(/\/issues\?category=garbage/);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Garbage pile on 5th Cross');

  await page.goto('/');
  await page.getByRole('button', { name: 'In Progress: 1' }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Streetlight out near bus stop');
});

test('overview charts follow the chosen period and show the workload', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await expect(page.getByTestId('trend-chart')).toBeVisible();
  await expect(page.getByRole('img', { name: /Reported and resolved per week: 3 reported/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Where they are' }).locator('path.leaflet-interactive')).toHaveCount(3);
  await page.getByRole('button', { name: '7 days', exact: true }).click();
  await expect(page.getByRole('img', { name: /Reported and resolved per day: 3 reported/ })).toBeVisible();
  await expect(stat(page, 'Unassigned')).toHaveText('3');
  await expect(stat(page, 'Assigned to me')).toHaveText('0');
  await expect(page.getByText('No issues are assigned yet')).toBeVisible();
});

test('the map shows every unresolved issue and opens one', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Map' })).toBeVisible();
  await expect(page.getByTestId('map-count')).toHaveText('Showing 3 of 3 issues');
  const markers = page.locator('[data-testid="issue-map"] path.leaflet-interactive');
  await expect(markers).toHaveCount(3);

  await page.getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('option', { name: 'Garbage', exact: true }).click();
  await expect(markers).toHaveCount(1);
  // Dispatch the click on the dot itself: the view may still be zooming to it.
  await markers.first().dispatchEvent('click');
  await expect(page.getByText('Garbage pile on 5th Cross').first()).toBeVisible();
  await page.getByRole('button', { name: 'Open issue' }).click();
  await expect(page.getByRole('heading', { name: 'Garbage pile on 5th Cross' })).toBeVisible();
});

test('an issue can be assigned with a priority and due date, and filtered by them', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.pothole}`);
  await expect(page.getByText('Only staff see this.')).toBeVisible();
  await page.getByRole('button', { name: 'Assign to me' }).click();
  await pickOption(page, 'Priority', 'Urgent');
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const offset = yesterday.getTimezoneOffset() * 60000;
  await page.getByLabel('Due date').fill(new Date(yesterday.getTime() - offset).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByText('Assignment saved.')).toBeVisible();
  await expect(page.getByText('Urgent priority')).toBeVisible();
  await expect(page.getByText(/^Overdue \(due /)).toBeVisible();

  // Not part of the citizen's timeline.
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Issues', exact: true }).click();
  await pickOption(page, 'Assigned to', 'Me');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Deep pothole on MG Road');
  await expect(rows(page).first()).toContainText('Urgent');
  await pickOption(page, 'Assigned to', 'Unassigned');
  await expect(rows(page)).toHaveCount(2);
  await pickOption(page, 'Assigned to', 'Anyone');
  await page.getByRole('button', { name: 'Overdue', exact: true }).click();
  await expect(rows(page)).toHaveCount(1);

  await page.goto('/');
  await expect(stat(page, 'Assigned to me')).toHaveText('1');
  await expect(stat(page, 'Overdue')).toHaveText('1');
  await expect(page.getByRole('list', { name: 'Workload' })).toContainText('E2E Admin');
  await expect(page.getByText('1 issue is overdue and 2 have nobody on them.')).toBeVisible();
});

test('dark mode can be switched on and is remembered', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(11, 17, 32)');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(11, 17, 32)');
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 251)');
});

test('the issue list shows category and reporter, and filters and searches', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByRole('button', { name: 'Issues', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);

  const potholeRow = rows(page).filter({ hasText: 'Deep pothole on MG Road' });
  await expect(potholeRow).toContainText('Pothole');
  await expect(potholeRow).toContainText(seed.asha.name);
  await expect(potholeRow).toContainText('Verified');
  await expect(rows(page).filter({ hasText: 'Garbage pile' })).toContainText(seed.ravi.name);

  await pickOption(page, 'Category', 'Streetlight');
  await expect(rows(page)).toHaveCount(1);
  await pickOption(page, 'Category', 'All categories');
  await setStatus(page, 'Open');
  await expect(rows(page)).toHaveCount(2);
  await setStatus(page, 'All');

  await page.getByLabel('Search issues').fill('ravi');
  await expect(rows(page)).toHaveCount(1);
  // The number a resident reads out on the phone.
  await page.getByLabel('Search issues').fill(`CF-${seed.issues.pothole.slice(0, 8).toUpperCase()}`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('pothole', { ignoreCase: true });
  await page.getByLabel('Search issues').fill('');

  await page.getByRole('button', { name: 'Needs review', exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
});

test('a report is found from any page, and the filters can be cleared', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  // The number opens the report itself, a word opens the list.
  const find = page.getByLabel('Find a report');
  await find.fill(`cf-${seed.issues.pothole.slice(0, 8)}`);
  await find.press('Enter');
  await expect(page.getByRole('heading', { name: 'Deep pothole on MG Road' })).toBeVisible();
  await find.fill('garbage');
  await find.press('Enter');
  await expect(rows(page)).toHaveCount(1);

  await page.getByLabel('Search issues').fill('nothing like this');
  await expect(page.getByText('No issues match these filters')).toBeVisible();
  await page.getByRole('button', { name: 'Show all issues' }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByLabel('Search issues')).toHaveValue('');
});

test('the overview says what to handle first', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  const first = page.getByRole('list', { name: 'Handle these first' }).getByRole('listitem');
  await expect(first).toHaveCount(3);
  await first.first().getByRole('link').click();
  await expect(page.getByRole('region', { name: 'Progress' })).toBeVisible();
});

test('a long list is paged, searched and sorted by the server', async ({ page }) => {
  const ids = [];
  for (let i = 1; i <= 12; i += 1) {
    const res = await callAs(page, seed.ravi, 'POST', '/api/issues', {
      title: `Loose paving ${String(i).padStart(2, '0')}`, description: 'Trips people', category: 'road_damage',
      latitude: 12.95 + i / 100, longitude: 77.6,
    });
    ids.push((await res.json()).id);
  }
  await callAs(page, seed.asha, 'POST', `/api/issues/${ids[4]}/support`);

  await login(page, seed.admin.email, seed.admin.password);
  await page.goto('/issues');
  await expect(page.getByText('1–10 of 15')).toBeVisible();
  await expect(rows(page)).toHaveCount(10);
  await expect(rows(page).first()).toContainText('Loose paving 12');
  await page.getByRole('button', { name: 'Go to next page' }).click();
  await expect(page.getByText('11–15 of 15')).toBeVisible();
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).last()).toContainText('Deep pothole on MG Road');

  // Searching from page 2 goes back to the first page of the results.
  await page.getByLabel('Search issues').fill('paving loose');
  await expect(page.getByText('1–10 of 12')).toBeVisible();
  await expect(page).toHaveURL(/q=paving\+loose/);
  await page.getByRole('columnheader', { name: 'Supporters' }).click();
  await expect(rows(page).first()).toContainText('Loose paving 05');
  await rows(page).first().click();
  await expect(page.getByText('1 more person sees this')).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Search issues')).toHaveValue('paving loose');

  for (const id of ids) await callAs(page, seed.admin, 'DELETE', `/api/issues/${id}`);
});

test('the filtered list can be saved as a spreadsheet', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto('/issues?category=garbage');
  await expect(rows(page)).toHaveCount(1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^civicfix-issues-\d{4}-\d\d-\d\d\.csv$/);
  const lines = fs.readFileSync(await download.path(), 'utf8').trim().split('\r\n');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain('Garbage pile on 5th Cross');
});

test('staff see why a report needs review and can clear or restore the flag', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.streetlight}`);
  const evidence = page.getByRole('region', { name: 'Evidence' });
  await expect(evidence.getByRole('list', { name: 'Why it needs review' })).toContainText('The photo is a web link');

  await evidence.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(page.getByText('Marked as reviewed.')).toBeVisible();
  await expect(evidence).toContainText('Reviewed by');
  await expect(evidence).toContainText('E2E Admin');
  await expect(page.getByText('Check the evidence before acting.')).toHaveCount(0);

  await page.goto('/issues?review=1');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Garbage pile on 5th Cross');

  await page.goto(`/issue/${seed.issues.streetlight}`);
  await evidence.getByRole('button', { name: 'Send back for review' }).click();
  await expect(evidence).toContainText('A staff member asked for another look.');
});

test('the issue page shows what the photo proved and links to possible duplicates', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  // About 20 m from the pothole, reported by someone else and without a photo.
  const created = await callAs(page, seed.ravi, 'POST', '/api/issues', {
    title: 'Big hole near the signal', description: 'Same place?', category: 'pothole', latitude: 12.97178, longitude: 77.5946,
  });
  const duplicate = await created.json();

  await page.goto(`/issue/${seed.issues.pothole}`);
  const evidence = page.getByRole('region', { name: 'Evidence' });
  await expect(evidence).toContainText('Verified');
  await expect(evidence).toContainText('Photo GPS is 0 m from the reported spot');
  await expect(evidence).toContainText('20 m away');

  // A note written for one issue must not follow you to the next.
  await page.getByLabel('Message to the resident (optional)').fill('For the first issue only');
  await evidence.getByRole('link', { name: 'Big hole near the signal' }).click();
  await expect(page.getByRole('heading', { name: 'Big hole near the signal' })).toBeVisible();
  await expect(evidence).toContainText('No photo was attached.');
  await expect(evidence.getByRole('link', { name: 'Deep pothole on MG Road' })).toBeVisible();
  await expect(page.getByLabel('Message to the resident (optional)')).toHaveValue('');

  expect((await callAs(page, seed.admin, 'DELETE', `/api/issues/${duplicate.id}`)).status()).toBe(204);
});

test('refreshing a deep link keeps the page (single-page app routing)', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.pothole}`);
  await expect(page.getByRole('heading', { name: 'Deep pothole on MG Road' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Deep pothole on MG Road' })).toBeVisible();
});

test('issue page shows the reporter, photo and timeline', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.streetlight}`);
  await expect(page.getByText(seed.asha.email)).toBeVisible();
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByText('Reported')).toBeVisible();
  await expect(timeline.getByText('Open → In progress')).toBeVisible();
  await expect(timeline.getByText('Crew scheduled for Monday')).toBeVisible();

  await page.goto(`/issue/${seed.issues.pothole}`);
  const photo = page.getByRole('img', { name: 'Issue', exact: true });
  await expect(photo).toBeVisible();
  // The photo is served by the API from the database.
  await expect.poll(() => photo.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
});

test('staff can change status and category and leave a note for the citizen', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.garbage}`);

  await setStatus(page, 'In progress');
  await pickOption(page, 'Category', 'Drainage / sewage');
  await page.getByLabel('Message to the resident (optional)').fill('Sanitation team informed');
  await page.getByRole('button', { name: 'Mark as in progress' }).click();
  await expect(page.getByText('Update saved')).toBeVisible();

  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByText('Open → In progress')).toBeVisible();
  await expect(timeline.getByText('Sanitation team informed')).toBeVisible();
  await expect(page.getByText('Drainage / sewage').first()).toBeVisible();

  // A note on its own is also a valid update.
  await page.getByLabel('Message to the resident (optional)').fill('Truck arriving tomorrow 9am');
  await page.getByRole('button', { name: 'Save update' }).click();
  await expect(timeline.getByText('Truck arriving tomorrow 9am')).toBeVisible();
});

test('resolving an issue with a resolution photo', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto(`/issue/${seed.issues.pothole}`);

  await setStatus(page, 'Resolved');
  await page.getByLabel('Message to the resident (optional)').fill('Pothole filled and levelled');
  // Status, message and photo are saved in one go.
  await page.getByLabel('Resolution photo file').setInputFiles(RESOLUTION_PHOTO);
  await expect(page.getByRole('img', { name: 'Preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as resolved' }).click();
  await expect(page.getByText('Update saved')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Preview' })).toHaveCount(0);

  const resolved = page.getByRole('img', { name: 'Resolved', exact: true });
  await expect(resolved).toBeVisible();
  await expect.poll(() => resolved.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByText('Open → Resolved')).toBeVisible();
  await expect(timeline.getByRole('listitem')).toHaveCount(2);
  await expect(timeline.getByRole('img', { name: 'Update photo' })).toBeVisible();
});

test('a repair is checked again: a contractor is named, the damage is back, the issue opens again', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 12.9717, longitude: 77.5946, accuracy: 8 });
  // Something of its own to repair, at a spot of its own.
  const created = await callAs(page, seed.ravi, 'POST', '/api/issues', {
    title: 'Broken slab near the clinic', description: 'It rocks.', category: 'road_damage', latitude: 12.9716, longitude: 77.62,
  });
  const { id } = await created.json();
  await callAs(page, seed.admin, 'PUT', `/api/issues/${id}`, { status: 'Resolved' });
  await callAs(page, seed.ravi, 'POST', `/api/issues/${id}/repair-answer`, { fixed: false });

  await login(page, seed.admin.email, seed.admin.password);
  await expect(stat(page, 'Repair checks due')).toHaveText('1');
  await page.getByRole('button', { name: /^Repair checks/ }).first().click();
  await expect(page).toHaveURL(/\/checks$/);
  const row = page.getByRole('listitem', { name: 'Broken slab near the clinic' });
  await expect(row).toContainText('A resident says it is not fixed');
  await expect(row).toContainText('Due today');

  // Who has to act, on the issue page.
  await row.getByRole('link', { name: 'Broken slab near the clinic' }).click();
  const repair = page.getByRole('region', { name: 'Repair' });
  await expect(repair.getByRole('list', { name: 'Planned visits' }).getByRole('listitem')).toHaveCount(3);
  await expect(repair).toContainText('0 yes, 1 no');
  await pickOption(page, 'Who must act if it fails', 'Contractor');
  await repair.getByLabel("Contractor's name").fill('Roadworks & Sons');
  await repair.getByLabel('Liable until').fill('2099-03-31');
  await repair.getByRole('button', { name: 'Save who is responsible' }).click();
  await expect(page.getByText('Saved who is responsible.')).toBeVisible();
  await expect(repair).toContainText('Before the liability ends');

  // The visit.
  await repair.getByRole('listitem').filter({ hasText: 'A resident says' }).getByRole('button', { name: 'Record visit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('The damage is back').check();
  await expect(dialog.getByRole('button', { name: 'Save visit' })).toBeDisabled();
  await dialog.getByLabel('Photo of the visit').setInputFiles(RESOLUTION_PHOTO);
  await dialog.getByRole('button', { name: 'Use my position' }).click();
  await expect(dialog).toContainText('accurate to 8 m');
  await dialog.getByLabel('Note (optional)').fill('Slab cracked across');
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.getByText('The damage is back: the issue is open again.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Timeline' })).toContainText('Checked on the day of the repair: the damage is back. Slab cracked across');
  await expect(repair.getByRole('list', { name: 'Visits made' })).toContainText('from the spot');

  // The letter.
  await repair.getByRole('button', { name: 'Draft a notice or work order' }).click();
  await expect(dialog).toContainText('Notice to the contractor');
  await expect(dialog.getByLabel('Text')).toHaveValue(/To: Roadworks & Sons[\s\S]*liable for defects in this work until 31 March 2099[\s\S]*Slab cracked across/);
  await expect(dialog).toContainText('Still to fill in: [Name and post of the engineer]');
  await dialog.getByRole('button', { name: 'Record as sent' }).click();
  await expect(page.getByText(/^Recorded as sent/)).toBeVisible();

  await page.goto('/checks?tab=done');
  await expect(page.getByRole('listitem', { name: 'Broken slab near the clinic' })).toContainText('Damage is back');
  await page.goto('/activity');
  await expect(page.getByRole('row').filter({ hasText: 'Sent a notice' })).toContainText('To Roadworks & Sons');
  // The next tests count the seeded issues only.
  await callAs(page, seed.admin, 'DELETE', `/api/issues/${id}`);
});

test('overview reflects the changes', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await expect(stat(page, 'Resolved')).toHaveText('1');
  await expect(stat(page, 'In Progress')).toHaveText('2');
  await expect(page.getByTestId('stat-resolved-7d')).toHaveText('1');
  await expect(page.getByTestId('stat-avg-resolution')).not.toHaveText('—');
  await expect(page.getByLabel('Drainage / sewage: 1')).toBeVisible();
});

test('admin adds a staff account and gets a one-time password', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByRole('button', { name: 'Staff', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Staff' })).toBeVisible();

  staffEmail = `officer.${Date.now()}@example.com`;
  await page.getByRole('button', { name: 'Add staff' }).click();
  await page.getByLabel('Full name').fill('Ward Officer');
  await page.getByLabel('Email').fill(staffEmail);
  await page.getByRole('button', { name: 'Create account' }).click();
  staffPassword = (await page.getByTestId('temporary-password').textContent()).trim();
  expect(staffPassword.length).toBeGreaterThanOrEqual(12);
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(page.getByTestId(`staff-row-${staffEmail}`)).toContainText('Ward Officer');
  // Admins cannot change their own role or reset their own password here.
  await expect(page.getByRole('combobox', { name: `Role for ${seed.admin.email}` })).toHaveAttribute('aria-disabled', 'true');
});

test('a staff member signs in, cannot delete or manage staff, and changes their password', async ({ page }) => {
  await login(page, staffEmail, staffPassword);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Staff', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Issues', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await rows(page).first().getByRole('link').first().click();
  await expect(page.getByTestId('reference')).toBeVisible();
  await expect(page.getByRole('button', { name: /Delete/ })).toHaveCount(0);

  await page.goto('/staff');
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('menuitem', { name: 'Change password' }).click();
  await page.getByLabel('Current password').fill(staffPassword);
  await page.getByLabel('New password', { exact: true }).fill('officer-new-password');
  await page.getByLabel('Confirm new password').fill('officer-new-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Your password has been changed.')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await logout(page);

  await login(page, staffEmail, 'officer-new-password');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  staffPassword = 'officer-new-password';
});

test('a staff member is told about an issue assigned to them', async ({ page }) => {
  const people = await (await callAs(page, seed.admin, 'GET', '/api/issues/assignees')).json();
  const officer = people.find((person) => person.name === 'Ward Officer');
  await callAs(page, seed.admin, 'PUT', `/api/issues/${seed.issues.streetlight}`, { assigned_to: officer.id });

  await login(page, staffEmail, staffPassword);
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).click();
  const list = page.getByRole('dialog', { name: 'Notifications' });
  await list.getByText('Assigned to you: Streetlight out near bus stop').click();
  await expect(page.getByRole('heading', { name: 'Streetlight out near bus stop' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  // Only admins see the activity log.
  await expect(page.getByRole('button', { name: 'Activity', exact: true })).toHaveCount(0);
  await page.goto('/activity');
  await expect(page).toHaveURL(/\/$/);
});

test('the activity log shows what staff did, with names', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const table = page.getByRole('table', { name: 'Activity' });
  const latest = table.getByRole('row').nth(1);
  await expect(latest).toContainText('E2E Admin');
  await expect(latest).toContainText('Changed internal details');
  await expect(latest).toContainText('Assigned to Ward Officer (was nobody)');

  await pickOption(page, 'Show', 'Added a staff account');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row').nth(1)).toContainText('Ward Officer');
  await expect(table.getByRole('row').nth(1)).toContainText('As staff');
});

test('the portal runs under its content security policy', async ({ page }) => {
  const blocked = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
  });
  await login(page, seed.admin.email, seed.admin.password);
  for (const path of ['/issues', '/map', `/issue/${seed.issues.pothole}`, '/checks', '/city', '/city?tab=wards', '/city?tab=settings', '/trials', '/staff', '/activity']) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible();
  }
  expect(blocked).toEqual([]);
  // And the policy is really there: a script from elsewhere is refused.
  const ran = await page.evaluate(() => new Promise((resolve) => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.head.append(script);
    setTimeout(() => resolve(Boolean(window.injected)), 100);
  }));
  expect(ran).toBe(false);
});

test('a staff member resets a forgotten password with a code sent by email', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  const form = page.getByRole('form', { name: 'Reset password' });
  await form.getByLabel(/Email Address/).fill(staffEmail);
  await form.getByRole('button', { name: 'Send reset code' }).click();
  await expect(page.getByText('If an account exists for that email')).toBeVisible();

  await expect.poll(() => latestEmailCode(staffEmail)).toMatch(/^\d{6}$/);
  await form.getByLabel(/^Code from the email/).fill(latestEmailCode(staffEmail));
  await form.getByLabel(/^New password/).fill('reset-by-email-77');
  await form.getByLabel(/^Confirm new password/).fill('reset-by-email-77');
  await form.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Password reset. You can sign in with your new password.')).toBeVisible();

  await login(page, staffEmail, 'reset-by-email-77');
  staffPassword = 'reset-by-email-77';
});

test('the session renews itself after the short-lived access token expires', async ({ page }) => {
  // The API in this test run issues 30-second access tokens (ACCESS_TOKEN_TTL).
  await login(page, seed.admin.email, seed.admin.password);
  await page.waitForTimeout(32_000);
  await page.getByRole('button', { name: 'Issues', exact: true }).click();
  await expect(rows(page).first()).toBeVisible();
  await expect(page).toHaveURL(/\/issues/);
});

test('a lost connection during a renewal does not sign anybody out', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  const session = () => page.evaluate(() => localStorage.getItem('admin_refresh'));
  const before = await session();
  await page.waitForTimeout(32_000);

  await page.route('**/api/auth/refresh', (route) => route.abort());
  const failed = page.waitForRequest('**/api/auth/refresh');
  await page.getByRole('button', { name: 'Issues', exact: true }).click();
  await failed;
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/issues/);
  expect(await session()).toBe(before);

  await page.unroute('**/api/auth/refresh');
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
  expect(await session()).not.toBe(before);
});

test('two tabs whose session expires together renew it once and both go on', async ({ page, context }) => {
  await login(page, seed.admin.email, seed.admin.password);
  const other = await context.newPage();
  await other.goto('/issues');
  await expect(rows(other).first()).toBeVisible();
  await page.waitForTimeout(32_000);

  const renewals = [];
  context.on('request', (request) => request.url().endsWith('/auth/refresh') && renewals.push(request));
  // Slow, so that the second tab asks while the first is still waiting.
  await context.route('**/api/auth/refresh', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    await route.continue();
  });
  await Promise.all([page, other].map((tab) => tab.reload()));
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(rows(other).first()).toBeVisible();
  expect(renewals).toHaveLength(1);
});

test('signing out ends the session on the server', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  const token = await page.evaluate(() => localStorage.getItem('admin_token'));
  await logout(page);
  const res = await page.request.get(`${seed.api}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(401);
});

test('five wrong passwords lock an account for 15 minutes', async ({ page }) => {
  for (let i = 0; i < 5; i += 1) {
    await login(page, seed.ravi.email, 'not-the-password', { expectSuccess: false });
    await expect(page.getByText('Invalid credentials')).toBeVisible();
  }
  await login(page, seed.ravi.email, seed.ravi.password, { expectSuccess: false });
  await expect(page.getByText(/Too many wrong passwords\. Try again in 15 minutes/)).toBeVisible();
});

test('admin resets a password and removes staff access', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto('/staff');
  page.on('dialog', (dialog) => dialog.accept());

  const row = page.getByTestId(`staff-row-${staffEmail}`);
  await row.getByRole('button', { name: 'Reset password' }).click();
  const newPassword = (await page.getByTestId('temporary-password').textContent()).trim();
  expect(newPassword).not.toEqual(staffPassword);

  await pickOption(page, `Role for ${staffEmail}`, 'Admin');
  await expect(page.getByRole('combobox', { name: `Role for ${staffEmail}` })).toHaveText('Admin');
  await pickOption(page, `Role for ${staffEmail}`, 'Remove staff access');
  await expect(page.getByTestId(`staff-row-${staffEmail}`)).toHaveCount(0);
  await logout(page);

  // No longer allowed into the portal.
  await login(page, staffEmail, newPassword, { expectSuccess: false });
  await expect(page.getByText('restricted to staff and admin')).toBeVisible();
});

test('admin deletes an issue', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await page.goto('/issues');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('link', { name: 'Garbage pile on 5th Cross' }).click();
  await page.getByRole('button', { name: 'Delete this issue' }).click();
  await expect(page).toHaveURL(/\/issues$/);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: 'Garbage pile' })).toHaveCount(0);
});

test('signing out returns to the login page and protects other pages', async ({ page }) => {
  await login(page, seed.admin.email, seed.admin.password);
  await logout(page);
  await page.goto('/issues');
  await expect(page).toHaveURL(/\/login$/);
});
