const { CATEGORY_IDS } = require('../constants/categories');
const { PLACE_KINDS } = require('../models/CityData');

// What is in the city's files: which column is which, and whether a row can be
// used. A row with a wrong date or place is refused, and says why. Columns with
// names, phone numbers and the like are not even read.

// Bengaluru with some room around it. CITY_BOUNDS="south,west,north,east" for another city.
const bounds = () => {
  const given = (process.env.CITY_BOUNDS || '').split(',').map(Number);
  const [south, west, north, east] = given.length === 4 && given.every(Number.isFinite) ? given : [12.6, 77.2, 13.4, 78.0];
  return { south, west, north, east };
};
const FIRST_DAY = '2000-01-01';

// ---------------------------------------------------------------- columns

const HEADERS = {
  complaints: {
    ref: ['complaint id', 'complaint no', 'complaint number', 'grievance id', 'grievance no', 'grievance number', 'request id', 'ticket no', 'reference', 'reference no', 'number', 'id'],
    category: ['category', 'department', 'complaint category'],
    kind: ['sub category', 'subcategory', 'complaint type', 'type', 'problem', 'nature of complaint', 'subject'],
    filed: ['grievance date', 'complaint date', 'filed on', 'registered on', 'registration date', 'created on', 'created date', 'date of complaint', 'date'],
    status: ['grievance status', 'complaint status', 'status'],
    closed: ['closed on', 'closed date', 'closing date', 'date of closure', 'closure date', 'resolved on', 'resolved date', 'completion date', 'completed on'],
    ward: ['ward name', 'ward', 'ward no', 'ward number'],
    address: ['address', 'location', 'landmark', 'road', 'road name', 'street', 'street name', 'place'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'long', 'lng', 'lon'],
    note: ['staff remarks', 'closing note', 'closing remarks', 'closure remarks', 'remarks', 'remark', 'action taken', 'note'],
    contractor: ['contractor', 'contractor name', 'agency name'],
    job: ['job code', 'job number', 'job no', 'work code', 'work id', 'work order no'],
    liable: ['liable until', 'liability until', 'defect liability until', 'dlp end', 'dlp end date', 'dlp upto', 'defect liability period end'],
  },
  works: {
    job: ['job code', 'job number', 'job no', 'work code', 'work id', 'work order no', 'code'],
    contractor: ['contractor', 'contractor name', 'name of contractor', 'agency', 'agency name'],
    kind: ['category', 'type', 'type of work', 'work type'],
    description: ['description', 'name of work', 'work', 'work name', 'details'],
    ward: ['ward name', 'ward', 'ward no', 'ward number'],
    address: ['address', 'location', 'road', 'road name', 'street', 'street name', 'place'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'long', 'lng', 'lon'],
    completed: ['completed on', 'completion date', 'date of completion', 'completed', 'finished on', 'end date'],
    liable: ['liable until', 'liability until', 'defect liability until', 'dlp end', 'dlp end date', 'dlp upto', 'defect liability period end'],
    years: ['dlp years', 'liability years', 'defect liability years', 'defect liability period years'],
  },
  answers: {
    ref: ['complaint id', 'complaint no', 'complaint number', 'grievance id', 'grievance no', 'grievance number', 'reference', 'reference no', 'number', 'id'],
    fixed: ['fixed', 'is it fixed', 'really fixed', 'answer', 'reply', 'response', 'repaired'],
    day: ['asked on', 'answered on', 'called on', 'date', 'day'],
  },
  places: {
    name: ['name', 'school name', 'stop name', 'stop', 'hospital name', 'place name'],
    placeKind: ['kind', 'type'],
    latitude: ['latitude', 'lat', 'stop lat'],
    longitude: ['longitude', 'long', 'lng', 'lon', 'stop lon'],
  },
  rain: {
    day: ['date', 'day'],
    mm: ['mm', 'rain', 'rainfall', 'rain mm', 'rainfall mm', 'rain in mm', 'precipitation'],
  },
};
const NEEDED = {
  complaints: { ref: 'complaint number', filed: 'date of the complaint', status: 'status' },
  works: { job: 'job code', contractor: 'contractor', completed: 'date of completion' },
  answers: { ref: 'complaint number', fixed: 'answer', day: 'date of the answer' },
  places: { name: 'name', latitude: 'latitude', longitude: 'longitude' },
  rain: { day: 'date', mm: 'rain in mm' },
};

const simple = (header) => header.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

class FileError extends Error {}

/** Finds each wanted column by its heading. Earlier names in the lists above win. */
const readHeader = (kind, cells) => {
  const names = cells.map(simple);
  const columns = {};
  const used = {};
  for (const [field, known] of Object.entries(HEADERS[kind])) {
    const name = known.find((item) => names.includes(item) && !Object.values(columns).includes(names.indexOf(item)));
    if (name !== undefined) {
      columns[field] = names.indexOf(name);
      used[field] = cells[columns[field]].slice(0, 80);
    }
  }
  const missing = Object.entries(NEEDED[kind]).filter(([field]) => columns[field] === undefined).map(([, label]) => label);
  if (kind === 'complaints' && columns.category === undefined && columns.kind === undefined) missing.push('category');
  if (kind === 'complaints' && columns.ward === undefined && columns.address === undefined && columns.latitude === undefined) missing.push('ward, address or position');
  if (missing.length) throw new FileError(`The first line of the file must name the columns. Not found: ${missing.join('; ')}.`);
  const taken = new Set(Object.values(columns));
  return { columns, used, ignored: cells.filter((_, index) => !taken.has(index)).map((name) => name.slice(0, 80)).filter(Boolean).slice(0, 60) };
};

// ---------------------------------------------------------------- values

class RowError extends Error {}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** 2025-08-29, 29/08/2025, 29-08-25, 29 Aug 2025, each also with a time. Day before month, as in India. */
const readDate = (text) => {
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T])/);
  let year;
  let month;
  let day;
  if (match) [year, month, day] = match.slice(1).map(Number);
  else {
    match = text.match(/^(\d{1,2})[-/. ]+(\d{1,2}|[A-Za-z]{3,9})[-/., ]+(\d{4}|\d{2})(?:$|[ T,])/);
    if (!match) return null;
    day = Number(match[1]);
    month = /^\d/.test(match[2]) ? Number(match[2]) : MONTHS.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
    year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
};

/** A date in the past, or a RowError such as "Wrong date of the complaint". */
const pastDate = (text, what, today) => {
  const date = readDate(text);
  if (!date) throw new RowError(`Wrong ${what}: not a date`);
  if (date < FIRST_DAY) throw new RowError(`Wrong ${what}: before 2000`);
  if (date > today) throw new RowError(`Wrong ${what}: in the future`);
  return date;
};

const readPosition = (latitude, longitude) => {
  if (!latitude && !longitude) return { latitude: null, longitude: null };
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!latitude || !longitude || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new RowError('Wrong place: the position is not two numbers');
  if (lat === 0 && lon === 0) return { latitude: null, longitude: null }; // how many systems write "unknown"
  const { south, west, north, east } = bounds();
  const inside = (a, b) => a >= south && a <= north && b >= west && b <= east;
  if (!inside(lat, lon)) {
    throw new RowError(inside(lon, lat) ? 'Wrong place: latitude and longitude are swapped' : 'Wrong place: outside the city');
  }
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lon.toFixed(6)) };
};

const clean = (text, max) => (text || '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null;

// Phone numbers of staff and residents that were typed into a note, also as
// "+91 98450 12345" and "o8023442273". Complaint numbers (8 digits) stay.
const PHONE = /(?<!\d)(?:\+?91[\s-]*)?[oO0]?\d(?:[\s-]?\d){8,12}(?!\d)/gu;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const hideContacts = (text) => (text ? text.replace(EMAIL, '[email removed]').replace(PHONE, '[number removed]') : text);

const CATEGORY_WORDS = [
  ['pothole', /pot\s*hole|ಗುಂಡಿ/],
  ['streetlight', /street\s*light|\blights?\b|electrical|lamp|ಬೀದಿ\s*ದೀಪ/],
  ['drainage', /drain|sewage|sewer|manhole|storm|\bswd\b|desilt|ಚರಂಡಿ/],
  ['traffic_signal', /traffic|signal/],
  ['garbage', /garbage|waste|sweep|debris|ಕಸ/],
  ['water_supply', /water\s*(?:supply|leak|pipe)|bwssb|drinking/],
  ['fallen_tree', /tree|branch|forest|ಮರ/],
  ['road_damage', /road|footpath|pavement|asphalt|slab|hump|pedestrian|skywalk|street|ರಸ್ತೆ/],
];
/** One of CivicFix's categories, or null when it is about something else, such as property papers. */
const readCategory = (...texts) => {
  for (const text of texts) {
    const value = (text || '').toLowerCase();
    if (CATEGORY_IDS.includes(value.replace(/\s+/g, '_'))) return value.replace(/\s+/g, '_');
    const found = CATEGORY_WORDS.find(([, words]) => words.test(value));
    if (found) return found[0];
  }
  return null;
};

const CLOSED = /clos|resolv|complet|attended|finish|dispos/i;
const OPEN_AGAIN = /re-?open|unresolv|not\s/i;

// ---------------------------------------------------------------- rows

/** Rows of a complaints file. Returns null for a row that has nothing to do with CivicFix. */
const complaintRow = (get, today) => {
  const ref = clean(get('ref'), 64);
  if (!ref) throw new RowError('No complaint number');
  const kindText = clean([get('category'), get('kind')].filter(Boolean).join(': '), 160);
  // The more exact one first.
  const category = readCategory(get('kind'), get('category'));
  if (!category) return null;
  const filed = pastDate(get('filed') || '', 'date of the complaint', today);
  const status = get('status') || '';
  const closed = CLOSED.test(status) && !OPEN_AGAIN.test(status);
  let closedOn = null;
  if (closed && get('closed')) {
    closedOn = pastDate(get('closed'), 'closing date', today);
    if (closedOn < filed) throw new RowError('Wrong closing date: before the complaint');
  }
  const position = readPosition(get('latitude'), get('longitude'));
  const ward = clean(get('ward'), 120);
  const address = clean(hideContacts(get('address')), 300);
  if (!ward && !address && position.latitude === null) throw new RowError('No place: neither ward, address nor position');
  const liable = get('liable') ? readDate(get('liable')) : null;
  if (get('liable') && !liable) throw new RowError('Wrong end of the liability: not a date');
  return {
    ref, category, kind_text: kindText, ward, address, ...position, filed_on: filed, closed, closed_on: closedOn,
    note: closed ? clean(hideContacts(get('note')), 4000) : null,
    contractor: clean(get('contractor'), 120), job_code: clean(get('job'), 60), liable_until: liable,
  };
};

const workRow = (get, today) => {
  const jobCode = clean(get('job'), 60);
  const contractor = clean(get('contractor'), 120);
  if (!jobCode) throw new RowError('No job code');
  if (!contractor) throw new RowError('No contractor');
  const completed = pastDate(get('completed') || '', 'date of completion', today);
  let liable = null;
  if (get('liable')) {
    liable = readDate(get('liable'));
    if (!liable) throw new RowError('Wrong end of the liability: not a date');
    if (liable < completed) throw new RowError('Wrong end of the liability: before the work was finished');
  } else if (get('years')) {
    const years = Number(get('years').replace(/[^\d.]/g, ''));
    if (!(years > 0 && years <= 20)) throw new RowError('Wrong liability: the years are not a number from 1 to 20');
    const end = new Date(completed);
    end.setUTCMonth(end.getUTCMonth() + Math.round(years * 12));
    liable = end.toISOString().slice(0, 10);
  }
  return {
    job_code: jobCode, contractor, description: clean(get('description'), 300),
    category: readCategory(get('kind'), get('description')), ward: clean(get('ward'), 120), address: clean(get('address'), 300) || '',
    ...readPosition(get('latitude'), get('longitude')), completed_on: completed, liable_until: liable,
  };
};

const YES = /^(yes|y|1|true|fixed|ok|ಹೌದು|ಸರಿಯಾಗಿದೆ)$/i;
const NO = /^(no|n|0|false|not fixed|not repaired|ಇಲ್ಲ|ಸರಿಯಾಗಿಲ್ಲ)$/i;
const answerRow = (get, today) => {
  const ref = clean(get('ref'), 64);
  if (!ref) throw new RowError('No complaint number');
  const said = (get('fixed') || '').trim();
  if (!YES.test(said) && !NO.test(said)) throw new RowError('The answer is neither yes nor no');
  return { ref, resident_fixed: YES.test(said), resident_on: pastDate(get('day') || '', 'date of the answer', today) };
};

const PLACE_WORDS = [['school', /school|college|anganwadi|ಶಾಲೆ/i], ['hospital', /hospital|clinic|health|ಆಸ್ಪತ್ರೆ/i], ['bus_stop', /bus|stop/i]];
const placeRow = (get, _today, { placeKind } = {}) => {
  const name = clean(get('name'), 200);
  if (!name) throw new RowError('No name');
  const position = readPosition(get('latitude'), get('longitude'));
  if (position.latitude === null) throw new RowError('Wrong place: no position');
  const said = get('placeKind') || '';
  const kind = placeKind || PLACE_WORDS.find(([, words]) => words.test(said))?.[0];
  if (!PLACE_KINDS.includes(kind)) throw new RowError('Not a school, hospital or bus stop');
  return { kind, name, ...position };
};

const rainRow = (get, today) => {
  const day = pastDate(get('day') || '', 'date', today);
  const mm = Number((get('mm') || '').replace(/\s*mm$/i, ''));
  if (!get('mm') || !Number.isFinite(mm) || mm < 0 || mm > 1000) throw new RowError('Wrong rain: not a number from 0 to 1000 mm');
  return { day, mm };
};

const ROWS = { complaints: complaintRow, works: workRow, answers: answerRow, places: placeRow, rain: rainRow };

module.exports = { FileError, RowError, HEADERS, ROWS, bounds, readHeader, readDate, readCategory, readPosition, hideContacts };
