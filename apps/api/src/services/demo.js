const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { Op } = require('sequelize');
const { Issue, IssueSupport, IssueUpdate, Photo, RepairAnswer, RepairCheck, Setting, User, sequelize } = require('../models');
const { makeThumbnail } = require('./photoProcessing');
const { getSetting, setSetting } = require('./settings');
const { refreshUrgency } = require('./urgency');
const { addDays } = require('../utils/day');
const { deletePhotos } = require('../utils/photoStore');
const { CONTRACTORS, PLACES, REPORTS, RESIDENTS, STAFF } = require('../../demo/reports');

// Invented reports for showing CivicFix to people. While they are there, the
// portal and the app say so. They can be taken out again without touching
// anything else.

const DEMO = 'demo';
const PHOTOS = path.join(__dirname, '../../demo/photos');
// A domain that can never receive mail, so nobody can sign in to or take over these accounts.
const DOMAIN = '@sample.civicfix.invalid';
const PICTURES = { pothole: 3, garbage: 3, streetlight: 3, drainage: 3, road_damage: 2, water_supply: 2, traffic_signal: 2, fallen_tree: 2 };
const DAY = 86_400_000;
const IST = 5.5 * 3_600_000;
const FIRST_LOOK_DAYS = 30;

const isDemo = async () => Boolean(await getSetting(DEMO));
const demoUsers = (transaction) => User.findAll({ where: { email: { [Op.like]: `%${DOMAIN}` } }, attributes: ['id', 'role'], transaction });

/** Real reports in this database, not counting the invented ones. */
const countReal = async () => {
  const ids = (await demoUsers()).map((user) => user.id);
  if (!ids.length) return Issue.count(); // NOT IN () is not "everything" in SQL
  return Issue.count({ where: { [Op.or]: [{ user_id: null }, { user_id: { [Op.notIn]: ids } }] } });
};

const pictureName = (file) => `issue-0-${crypto.createHash('sha256').update(file).digest('hex').slice(0, 24)}.jpg`;
const pictureFiles = () =>
  Object.entries(PICTURES).flatMap(([category, n]) =>
    Array.from({ length: n }, (_, i) => [`${category}-${i + 1}-before.jpg`, `${category}-${i + 1}-after.jpg`]).flat());

/** Takes out everything addDemo() put in. Returns the number of reports. */
const removeDemo = async () => {
  const removed = await sequelize.transaction(async (transaction) => {
    const ids = (await demoUsers(transaction)).map((user) => user.id);
    if (!ids.length) return 0;
    const count = await Issue.destroy({ where: { user_id: ids }, transaction }); // the database removes what belongs to them
    await User.destroy({ where: { id: ids }, transaction });
    await Setting.destroy({ where: { key: DEMO }, transaction });
    return count;
  });
  await deletePhotos(...pictureFiles().map(pictureName));
  return removed;
};

/**
 * Puts the invented reports in, dated back from now. Earlier ones are replaced,
 * so running it on the morning of a presentation makes them fresh again.
 */
const addDemo = async ({ baseUrl, now = Date.now() }) => {
  await removeDemo();
  for (const file of pictureFiles()) {
    const data = await fs.readFile(path.join(PHOTOS, file));
    await Photo.create({ name: pictureName(file), mime_type: 'image/jpeg', size: data.length, data, thumb: await makeThumbnail(data), hidden_at: new Date(now) });
  }
  const picture = (report, when) => `${baseUrl.replace(/\/+$/, '')}/uploads/${pictureName(`${report.category}-${report.picture || 1}-${when}.jpg`)}`;
  const ago = (days) => new Date(now - days * DAY);
  // Between eight in the morning and seven in the evening, Indian time, as people report and crews work.
  const daytime = (time, minutes = 0) => {
    const at = new Date(time.getTime() + IST);
    const hour = at.getUTCHours();
    if (minutes || hour < 8 || hour > 18) at.setUTCHours(minutes ? 8 : hour < 8 ? 9 : 18, minutes || at.getUTCMinutes());
    return new Date(Math.min(at.getTime() - IST, now));
  };
  const day = (days) => addDays(new Date(now), Math.round(days));

  const counts = await sequelize.transaction(async (transaction) => {
    const makePeople = (names, role) =>
      User.bulkCreate(
        names.map((name) => ({ name, role, email: `${name.toLowerCase().replace(/\W+/g, '.')}${DOMAIN}`, created_at: ago(120) })),
        { transaction, returning: true }
      );
    const residents = await makePeople(RESIDENTS, 'citizen');
    const staff = await makePeople(STAFF, 'staff');

    for (const [n, report] of REPORTS.entries()) {
      const [address, lat, lon] = PLACES[report.place];
      const reporter = residents[n % residents.length];
      const officer = staff[report.assigned ?? n % staff.length];
      const failed = report.check === 'failed';
      const repaired = report.done !== undefined;
      const resolved = repaired && !failed;
      const repairedAge = repaired ? report.age - report.done : null;
      const reportedAt = report.age < 1 ? ago(report.age) : daytime(ago(report.age), 1 + ((n * 97) % 600));
      const later = (days) => daytime(new Date(reportedAt.getTime() + days * DAY));
      const repairedAt = repaired ? later(report.done) : null;
      // `started` says how long ago the work began.
      const startedAfter = report.started !== undefined ? report.age - report.started : repaired ? report.done * 0.4 : null;
      const started = startedAfter === null ? null : later(startedAfter);
      const contractor = report.contractor === undefined ? null : CONTRACTORS[report.contractor];
      const responsible = contractor && { responsible_type: 'contractor', responsible_name: contractor, liable_until: day(365 - repairedAge) };

      const issue = await Issue.create(
        {
          title: report.title, description: report.description, category: report.category, user_id: reporter.id,
          photo_url: picture(report, 'before'), resolved_photo_url: resolved ? picture(report, 'after') : null,
          // A few dozen metres apart, so that dots on the map don't hide each other.
          latitude: (lat + ((n * 37) % 11 - 5) * 0.0004).toFixed(6), longitude: (lon + ((n * 53) % 11 - 5) * 0.0004).toFixed(6),
          address: `${address}, Bengaluru`,
          status: resolved ? 'Resolved' : failed || started === null ? 'Open' : 'In Progress',
          resolved_at: resolved ? repairedAt : null,
          priority: report.priority || 'normal',
          assigned_to: report.assigned !== undefined || repaired ? officer.id : null,
          due_date: report.due === undefined ? null : day(report.due),
          needs_review: Boolean(report.review), review_reasons: report.review || [],
          evidence: { captured_at: new Date(reportedAt.getTime() - 12 * 60_000).toISOString(), captured_at_zone_known: true, location: 'photo', distance_m: 4 + ((n * 7) % 23) },
          support_count: report.supports || 0, created_at: reportedAt, ...responsible,
        },
        { transaction }
      );

      const timeline = [{ user_id: reporter.id, to_status: 'Open', created_at: reportedAt }];
      if (started !== null) timeline.push({ user_id: officer.id, from_status: 'Open', to_status: 'In Progress', note: report.notes?.[0] || 'Crew assigned.', created_at: started });
      if (repaired) timeline.push({ user_id: officer.id, from_status: 'In Progress', to_status: 'Resolved', note: 'Work completed and checked on site.', photo_url: picture(report, 'after'), created_at: repairedAt });

      if (repaired) {
        const looked = report.check === 'holding' || failed;
        const visitedAt = daytime(new Date(repairedAt.getTime() + (FIRST_LOOK_DAYS + 0.5) * DAY));
        const visit = { issue_id: issue.id, repaired_at: repairedAt, created_at: repairedAt };
        await RepairCheck.create(
          {
            ...visit, kind: 'day_30', due_on: day(FIRST_LOOK_DAYS - repairedAge),
            ...(looked && {
              result: failed ? 'failed' : 'holding', photo_url: picture(report, failed ? 'before' : 'after'), distance_m: 6 + (n % 9), checked_by: officer.id, checked_at: visitedAt,
              responsible_type: contractor ? 'contractor' : null, responsible_name: contractor,
            }),
          },
          { transaction }
        );
        if (resolved) await RepairCheck.create({ ...visit, kind: 'day_90', due_on: day(90 - repairedAge) }, { transaction });
        if (looked) {
          timeline.push({
            user_id: officer.id, from_status: failed ? 'Resolved' : null, to_status: failed ? 'Open' : null, photo_url: picture(report, failed ? 'before' : 'after'), created_at: visitedAt,
            note: `Checked ${FIRST_LOOK_DAYS} days after the repair: ${failed ? 'the damage is back' : 'the repair is holding'}.`,
          });
        }
      }
      await IssueUpdate.bulkCreate(timeline.map((entry) => ({ issue_id: issue.id, ...entry })), { transaction });

      const others = residents.filter((person) => person !== reporter);
      const supporters = Array.from({ length: report.supports || 0 }, (_, i) => others[(n + i) % others.length]);
      await IssueSupport.bulkCreate(supporters.map((person) => ({ issue_id: issue.id, user_id: person.id, created_at: ago(report.age * 0.8) })), { transaction });
      if (resolved && n % 2 === 0) {
        await RepairAnswer.bulkCreate([reporter, ...supporters.slice(0, 2)].map((person) => ({ issue_id: issue.id, user_id: person.id, fixed: true })), { transaction });
      }
    }
    await setSetting(DEMO, { added_at: new Date(now).toISOString() }, { transaction });
    return { reports: REPORTS.length, residents: residents.length, staff: staff.length };
  });
  await refreshUrgency();
  return counts;
};

module.exports = { DOMAIN, addDemo, countReal, isDemo, removeDemo };
