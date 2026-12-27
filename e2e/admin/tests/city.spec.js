// The city's own files, the list to check, hand-over to agencies, rules, rain
// and a ward trial, as staff use them. Runs after admin.spec.js, against the
// same API.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const seed = JSON.parse(fs.readFileSync(process.env.SEED_FILE, 'utf8'));
const FIXTURES = path.join(__dirname, '..', '..', '..', 'apps', 'api', 'test', 'fixtures');
const POTHOLE = path.join(FIXTURES, 'pothole.jpg');
const STREETLIGHT = path.join(FIXTURES, 'streetlight.jpg');
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: 'serial' });

// Printing, downloads and maps must not run into the portal's own security policy.
const blocked = [];
test.beforeEach(({ context }) => {
  context.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) blocked.push(message.text()); });
});
test.afterEach(() => expect(blocked).toEqual([]));

const day = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const csvFile = (name, rows) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'city-')), name);
  fs.writeFileSync(file, rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n'));
  return file;
};
const complaints = () => {
  const rows = [['Complaint ID', 'Sub Category', 'Grievance Date', 'Grievance Status', 'Closed On', 'Ward Name', 'Location', 'Latitude', 'Longitude', 'Staff Remarks', 'Staff Name', 'Contractor']];
  const add = (id, note, more = {}) => rows.push([id, more.kind || 'Potholes', day(-40), 'Closed', day(-30), 'Bellandur', more.place || `${id} Main Road`, 12.93, 77.68, note, 'R Kumar', more.contractor || '']);
  add('90000001', 'This complaint comes under BWSSB. Call 9845012345');
  add('90000002', 'Tender in process, work will start soon');
  add('90000003', 'closed', { contractor: 'Example Constructions' });
  add('90000004', 'attended by zebra crew');
  add('90000005', 'ಸದರಿ ದೂರು ನಮ್ಮ ವ್ಯಾಪ್ತಿಗೆ ಒಳಪಡುವುದಿಲ್ಲ');
  rows.push(['90000006', 'Potholes', '2048-10-01', 'Closed', '', 'Bellandur', 'x', '', '', 'closed', '', '']);
  // Older closures, for the trial.
  for (let i = 0; i < 24; i += 1) rows.push([`8000${100 + i}`, 'Potholes', day(-150), 'Closed', day(-120), i % 2 ? 'Hoodi' : 'Bellandur', `${i} Cross Road`, 12.94 + i * 0.001, 77.7, i < 6 ? 'work will be taken up' : 'attended', '', '']);
  return csvFile('complaints.csv', rows);
};

const login = async (page, email, password) => {
  await page.goto('/login');
  await page.getByLabel(/Email Address/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
};
const asAdmin = (page) => login(page, seed.admin?.email || process.env.ADMIN_EMAIL, seed.admin?.password || process.env.ADMIN_PASSWORD);
const pick = async (scope, page, label, option) => {
  await scope.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};
const fitsTheScreen = async (page) => expect(await page.evaluate(() => {
  const main = document.querySelector('main') || document.body;
  return Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - window.innerWidth);
})).toBeLessThanOrEqual(1);
const setStatus = (page, name) => page.getByRole('group', { name: 'Status' }).getByRole('button', { name, exact: true }).click();
const row = (page, id) => page.getByRole('listitem', { name: `Complaint ${id}` });
const engineer = { email: `engineer-${Date.now()}@example.com`, name: 'Meena Engineer' };

test('an admin adds the city\'s file; wrong rows are refused and can be downloaded', async ({ page }) => {
  await asAdmin(page);
  await page.getByRole('button', { name: 'City records' }).click();
  await expect(page.getByText('Nothing has been read yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('City file').setInputFiles(complaints());
  const file = page.getByRole('listitem', { name: 'complaints.csv' });
  await expect(file.getByText('Done')).toBeVisible();
  await expect(file).toContainText('30 rows read: 29 new, 1 refused');
  await expect(file).toContainText('Wrong date of the complaint: in the future: 1');
  await expect(file).toContainText('Columns not read: Staff Name');
  const [download] = await Promise.all([page.waitForEvent('download'), file.getByRole('button', { name: 'Download the refused rows' }).click()]);
  expect(fs.readFileSync(await download.path(), 'utf8')).toContain('90000006');

  // Something that is no CSV file.
  await page.getByLabel('City file').setInputFiles({ name: 'list.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004rest') });
  await expect(page.getByRole('listitem', { name: 'list.xlsx' })).toContainText('This is an Excel file');
});

test('the list says why a closure is on it, marks the words and drafts the message in two languages', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await asAdmin(page);
  await page.goto('/city');
  await expect(row(page, '90000002')).toContainText('Work still to do');
  await page.getByRole('button', { name: /Passed to another agency/ }).click();
  await expect(row(page, '90000002')).toHaveCount(0);
  await expect(row(page, '90000005')).toBeVisible();
  await row(page, '90000001').getByRole('button', { name: 'Open' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('mark')).toHaveText(['comes under', 'BWSSB']);
  await expect(dialog).toContainText('[number removed]');
  await expect(dialog).not.toContainText('9845012345');
  const text = dialog.getByRole('textbox', { name: 'Text' });
  await expect(text).toHaveValue(/The note says the work belongs to BWSSB\. Please send the complaint to them, record their reference number/);
  await dialog.getByRole('button', { name: 'ಕನ್ನಡ' }).click();
  await expect(text).toHaveValue(/ಈ ಕೆಲಸ BWSSBಗೆ ಸೇರಿದೆ/);
  await dialog.getByRole('button', { name: 'English' }).click();
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('BWSSB');
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(dialog).toContainText('Message approved by E2E Admin');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(row(page, '90000001')).toHaveCount(0);

  await row(page, '90000005').getByRole('button', { name: 'Open' }).click();
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(dialog.getByRole('button', { name: 'Reject the message' })).toBeDisabled();
  await dialog.getByLabel('Why is this message rejected?').fill('It is our road');
  await dialog.getByRole('button', { name: 'Reject the message' }).click();
  await expect(dialog).toContainText('It is our road');
});

test('a visit finds the damage: an issue opens, goes to the agency and closes with their photo', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 12.9302, longitude: 77.68, accuracy: 6 });
  await page.setViewportSize(PHONE); // standing in the street
  await asAdmin(page);
  await page.goto('/city?q=90000003');
  await fitsTheScreen(page);
  await row(page, '90000003').getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Record visit' }).click();
  const visit = page.getByRole('dialog', { name: 'Record a visit' });
  await visit.getByLabel('Damage is there').check();
  await expect(visit.getByRole('button', { name: 'Save visit' })).toBeDisabled(); // no photo yet
  await visit.getByLabel('Photo of the visit').setInputFiles(POTHOLE);
  await visit.getByRole('button', { name: 'Use my position' }).click();
  await expect(visit.getByText('Position found')).toBeVisible();
  await visit.getByLabel('Photo no. (optional)').fill('P-17');
  await visit.getByLabel('Note (optional)').fill('Open again');
  await visit.getByRole('button', { name: 'Save visit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('photo P-17');
  await dialog.getByRole('link', { name: 'Open issue' }).click();

  await expect(page.getByText('Pothole: the repair did not hold').first()).toBeVisible();
  await expect(page.getByText('Staff, after a visit: E2E Admin')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Repair' })).toContainText('Repair');
  const card = page.getByRole('region', { name: 'Another agency' });
  await card.getByRole('button', { name: 'Pass to another agency' }).click();
  await card.getByRole('combobox', { name: 'Agency' }).fill('BWSSB');
  await page.keyboard.press('Escape');
  await card.getByRole('button', { name: 'Pass on' }).click();
  await expect(card).toContainText('With BWSSB since');
  await card.getByRole('button', { name: 'Add their number' }).click();
  await card.getByLabel('Their number').fill('W/118');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('Their number: W/118');

  // It can't be closed behind the agency's back.
  await setStatus(page, 'Resolved');
  await page.getByRole('button', { name: 'Mark as resolved' }).click();
  await expect(page.getByText(/BWSSB has this issue/)).toBeVisible();

  await card.getByRole('button', { name: 'They repaired it' }).click();
  await expect(card.getByRole('button', { name: 'Resolve the issue' })).toBeDisabled();
  await card.getByLabel('Photo of the finished repair').setInputFiles(STREETLIGHT);
  await card.getByRole('button', { name: 'Resolve the issue' }).click();
  await expect(card).toContainText('BWSSB: confirmed the repair');
  await expect(page.getByRole('list', { name: 'Planned visits' })).toContainText('30-day check');
  await fitsTheScreen(page);
});

test('heavy rain plans another visit, and staff see why', async ({ page }) => {
  await asAdmin(page);
  await page.goto('/city?tab=settings');
  const rain = page.getByRole('region', { name: 'Rain and places' });
  await rain.getByLabel('Rain in mm').fill('41');
  await rain.getByRole('button', { name: 'Save' }).click();
  await expect(rain.getByRole('alert')).toContainText(/visits? planned to repaired roads and drains/);
  await page.goto('/checks?tab=upcoming'); // tomorrow: today it may still rain
  await expect(page.getByText(/After 41 mm of rain on/).first()).toBeVisible();
});

test('the rules for closing notes can be tried and changed in plain text', async ({ page }) => {
  await asAdmin(page);
  await page.goto('/city?tab=settings');
  const rules = page.getByRole('region', { name: 'How closing notes are read' });
  const read = async (note) => {
    await rules.getByLabel('Try a closing note').fill(note);
    await rules.getByRole('button', { name: 'Read it' }).click();
  };
  await read('ದೂರನ್ನು ನಿರ್ವಹಿಸಲಾಗಿದೆ');
  await expect(rules.getByRole('status')).toContainText('Work done.');
  await read('zebra crew was here');
  await expect(rules.getByRole('status')).toContainText('No useful detail.');

  const text = rules.getByRole('textbox', { name: 'Rules' });
  const original = await text.inputValue();
  await text.fill(original.replace('[Cannot act]', '[Cannot act]\nzebra'));
  await read('zebra crew was here');
  await expect(rules.getByRole('status')).toContainText('Cannot act.');
  await expect(rules.getByRole('status').locator('mark')).toHaveText('zebra');
  await text.fill('zebra');
  await rules.getByRole('button', { name: 'Save the rules' }).click();
  await expect(rules.getByText(/Line 1: Write a heading/)).toBeVisible();
  await text.fill(original.replace('[Cannot act]', '[Cannot act]\nzebra'));
  await rules.getByRole('button', { name: 'Save the rules' }).click();
  await expect(rules.getByText('Saved. All closing notes are being read again')).toBeVisible();
  await expect(async () => {
    await page.goto('/city?q=90000004');
    await expect(row(page, '90000004')).toContainText('Nobody could act', { timeout: 1500 });
  }).toPass();
  await page.goto('/city?tab=settings');
  await rules.getByRole('button', { name: 'Back to the first version' }).click();
  await expect(rules.getByRole('button', { name: 'Back to the first version' })).toHaveCount(0);
});

test('wards, contractors and the other sections open without an error', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asAdmin(page);
  await page.goto('/city?tab=wards');
  await expect(page.getByRole('table', { name: 'Wards to inspect first' })).toContainText('Bellandur');
  await expect(page.getByText(/can't be tested yet/)).toBeVisible();
  await page.getByRole('tab', { name: 'Contractors' }).click();
  await expect(page.getByRole('table', { name: 'Contractors' })).toContainText('more until there is a score');
  await page.getByRole('tab', { name: 'Rules and rain' }).click();
  await expect(page.getByRole('region', { name: 'Which repairs are likely to come back' })).toContainText(/learns from the city's own complaints|not set up/);
  await expect(page.getByRole('region', { name: 'Can the backup be restored?' })).toContainText('Not tested yet');
  await page.setViewportSize(PHONE);
  for (const tab of ['check', 'wards', 'contractors', 'files', 'settings']) {
    await page.goto(`/city?tab=${tab}`);
    await page.waitForLoadState('networkidle');
    await fitsTheScreen(page);
  }
  expect(errors).toEqual([]);
});

test('a resident says no: the complaint is on top, on paper, and passed on without a new complaint', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await asAdmin(page);
  await page.goto('/city?tab=files');
  await pick(page, page, 'What is in the file', "Residents' answers from the helpline");
  await page.getByLabel('City file').setInputFiles(csvFile('answers.csv', [['Complaint No', 'Is it fixed', 'Called on', 'Phone'], ['90000004', 'No', day(-1), '9845012345'], ['1', 'No', day(-1), '']]));
  const file = page.getByRole('listitem', { name: 'answers.csv' });
  await expect(file).toContainText('2 rows read: 1 changed, 1 refused');
  await expect(file).toContainText('Columns not read: Phone');
  await page.getByRole('tab', { name: 'To check' }).click();
  await expect(page.getByRole('list', { name: 'Complaints' }).getByRole('listitem').first()).toContainText('A resident says it is not fixed');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download as a spreadsheet' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^places-to-check-\d{4}-\d\d-\d\d\.csv$/);
  expect(fs.readFileSync(await download.path(), 'utf8')).toContain('90000004,A resident says it is not fixed');
  const printed = async (button) => {
    // What the browser would print, without its print window.
    await page.evaluate(() => {
      window.printed = null;
      const append = document.body.append.bind(document.body);
      document.body.append = (frame) => { append(frame); frame.contentWindow.print = () => { window.printed = frame.contentDocument.body.innerText; }; document.body.append = append; };
    });
    await button.click();
    return page.evaluate(() => window.printed);
  };
  const crew = await printed(page.getByRole('button', { name: 'Print this page for the crew' }));
  expect(crew).toContain('90000004 Main Road, Bellandur');
  expect(crew).not.toContain('not fixed'); // the crew writes down what it sees

  await row(page, '90000004').getByRole('button', { name: 'Open' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('the resident said: it is not fixed');
  expect(await printed(dialog.getByRole('button', { name: 'Print or save as PDF' }))).toContain('The resident told the helpline that it is not fixed');
  await dialog.getByRole('button', { name: 'Link for the visitor' }).click();
  await expect(dialog.getByRole('button', { name: 'Link copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());

  // Whoever opens it is asked to sign in, sees the place, and no reason.
  const phone = await browser.newContext({ viewport: PHONE, permissions: ['geolocation'], geolocation: { latitude: 12.93, longitude: 77.68, accuracy: 5 }, baseURL: test.info().project.use.baseURL });
  const street = await phone.newPage();
  await street.goto(link);
  await street.getByLabel(/Email Address/).fill(seed.admin?.email || process.env.ADMIN_EMAIL);
  await street.getByLabel(/^Password/).fill(seed.admin?.password || process.env.ADMIN_PASSWORD);
  await street.getByRole('button', { name: 'Sign In' }).click();
  await expect(street.getByRole('heading', { name: '90000004 Main Road, Bellandur' })).toBeVisible();
  await expect(street.getByRole('main')).not.toContainText(/resident says|not fixed|note/i);
  await fitsTheScreen(street);
  await street.getByRole('button', { name: 'Record visit' }).click();
  await street.getByLabel('Cannot tell').check();
  await street.getByRole('button', { name: 'Save visit' }).click();
  await expect(street.getByText('Saved. Thank you.')).toBeVisible();
  await phone.close();

  // The water board has to repair it. It stays with them until they show the repair.
  await page.goto('/city?list=handled&q=90000004');
  await row(page, '90000004').getByRole('button', { name: 'Open' }).click();
  const card = dialog.getByRole('region', { name: 'Another agency' });
  await card.getByRole('button', { name: 'Pass to another agency' }).click();
  await card.getByRole('combobox', { name: 'Agency' }).fill('BWSSB');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible(); // Escape closed the suggestions, not the case
  await card.getByLabel('Their number (if known)').fill('W/200');
  await card.getByRole('button', { name: 'Pass on' }).click();
  await expect(card).toContainText('With BWSSB since');
  await expect(card).toContainText('The complaint stays open until they confirm');
  await page.goto('/city?list=agency');
  await expect(row(page, '90000004')).toContainText('With another agency');
  await row(page, '90000004').getByRole('button', { name: 'Open' }).click();
  await card.getByRole('button', { name: 'They repaired it' }).click();
  await card.getByLabel('Photo of the finished repair').setInputFiles(STREETLIGHT);
  await card.getByRole('button', { name: 'Save their repair' }).click();
  await expect(dialog).toContainText('It is looked at again after 30 and 90 days');
  await dialog.getByRole('link', { name: 'Open issue' }).click();
  await expect(page.getByText('Pothole: repaired by BWSSB').first()).toBeVisible();
  await expect(page.getByRole('list', { name: 'Planned visits' })).toContainText('90-day check');
});

let trialUrl;
test('a ward trial starts with sealed lists', async ({ page }) => {
  await asAdmin(page);
  const made = await page.request.post(`${seed.api}/api/auth/login`, { data: { email: seed.admin?.email || process.env.ADMIN_EMAIL, password: seed.admin?.password || process.env.ADMIN_PASSWORD } });
  const staff = await page.request.post(`${seed.api}/api/auth/staff`, {
    headers: { Authorization: `Bearer ${(await made.json()).token}` },
    data: { name: engineer.name, email: engineer.email, role: 'staff' },
  });
  expect(staff.ok(), await staff.text()).toBe(true);
  engineer.password = (await staff.json()).temporaryPassword;

  await page.goto('/trials');
  await page.getByRole('button', { name: 'Start a trial' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Bellandur trial');
  await dialog.getByLabel('From the list').fill('100');
  await dialog.getByRole('button', { name: 'Draw the places and start' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Not enough places');
  await dialog.getByLabel('From the list').fill('5');
  await dialog.getByLabel('By chance').fill('5');
  await dialog.getByLabel('Visited twice').fill('2');
  await dialog.getByLabel('Working days').fill('1');
  await pick(dialog, page, 'Second engineer', engineer.name);
  await dialog.getByRole('button', { name: 'Draw the places and start' }).click();
  await expect(page.getByRole('heading', { name: 'Bellandur trial' })).toBeVisible();
  await expect(page.getByText('0 of 10 places visited')).toBeVisible();
  await expect(page.getByText(/Seal: [0-9a-f]{64}/)).toBeVisible();
  await expect(page.getByText("CivicFix's list", { exact: true })).toHaveCount(0);
  trialUrl = new URL(page.url()).pathname;
});

const visitPlace = async (page, card, result) => {
  await card.getByRole('button', { name: 'Record visit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(result, { exact: true }).check();
  await dialog.getByLabel('Photo of the visit').setInputFiles(POTHOLE);
  await dialog.getByRole('button', { name: 'Use my position' }).click();
  await expect(dialog.getByText('Position found')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(dialog).toHaveCount(0);
};

test('the second engineer repeats two places on a phone without seeing the first answer', async ({ page, context, browser }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 12.945, longitude: 77.7, accuracy: 5 });
  await asAdmin(page);
  await page.goto(trialUrl);
  const places = page.getByRole('list', { name: 'Places' }).getByRole('listitem');
  for (let i = 0; i < 10; i += 1) {
    await visitPlace(page, places.first(), i < 3 ? 'Damage is there' : 'No damage');
    await expect(page.getByText(`${i + 1} of 10 places visited`)).toBeVisible();
  }

  const phone = await browser.newContext({ viewport: PHONE, permissions: ['geolocation'], geolocation: { latitude: 12.945, longitude: 77.7, accuracy: 5 }, baseURL: test.info().project.use.baseURL });
  const street = await phone.newPage();
  await login(street, engineer.email, engineer.password);
  await street.goto(trialUrl);
  const mine = street.getByRole('list', { name: 'Places' }).getByRole('listitem');
  await expect(mine).toHaveCount(2);
  await expect(street.getByRole('list', { name: 'Places' })).not.toContainText(/Damage|No damage/);
  await fitsTheScreen(street);
  await visitPlace(street, mine.first(), 'No damage');
  await visitPlace(street, mine.first(), 'No damage');
  await expect(street.getByText('2 of 2 of your places visited')).toBeVisible();
  await expect(street.getByRole('button', { name: 'Finish the trial' })).toHaveCount(0); // admins only
  await phone.close();
});

test('the trial is finished: the seal opens and the report can be signed', async ({ page }) => {
  await asAdmin(page);
  await page.goto(trialUrl);
  await page.getByRole('tab', { name: 'Days and faults' }).click();
  const faults = page.getByRole('region', { name: 'Faults' });
  await faults.getByLabel('What happened').fill('One photo did not upload at first');
  await faults.getByRole('button', { name: 'Add fault' }).click();
  await faults.getByLabel('How it was solved').fill('Second try worked');
  await faults.getByRole('button', { name: 'Save' }).click();
  await expect(faults).toContainText('Solved: Second try worked');

  await page.getByRole('button', { name: 'Finish the trial' }).click();
  await page.getByRole('button', { name: 'Finish and open the seal' }).click();
  const report = page.locator('#trial-report');
  await expect(report.getByRole('heading', { name: 'Report: Bellandur trial' })).toBeVisible();
  await expect(report.getByRole('table', { name: 'Failed repairs found' })).toContainText("CivicFix's list");
  await expect(report.getByRole('row', { name: /clear answer, a position and a photo/ })).toContainText('Passed');
  await expect(report.getByRole('row', { name: /Failed repairs sent/ })).toContainText('Not passed'); // nobody was told yet
  await expect(report).toContainText('Signature and date');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the sealed list' }).click()]);
  const sum = crypto.createHash('sha256').update(fs.readFileSync(await download.path())).digest('hex');
  await expect(report).toContainText(sum); // the lists are the ones from the first day

  // On paper: the report and nothing else.
  await page.emulateMedia({ media: 'print' });
  await expect(report).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
  await expect(report.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
});

test('the activity log shows it all, and says nothing about a trial\'s answers', async ({ page }) => {
  await asAdmin(page);
  await page.goto('/activity');
  await page.getByRole('combobox', { name: /Show|Action|Kind/ }).first().click();
  await page.getByRole('option', { name: 'Visited a closed complaint' }).click();
  await expect(page.getByRole('table', { name: 'Activity' })).toContainText('In a trial: sealed until it is finished');
  await page.goto('/activity');
  await expect(page.getByRole('table', { name: 'Activity' })).toContainText('Finished a ward trial');
});
