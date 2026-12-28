/* Creates one demo school with invented people and reports, so the site can be shown before a real school uses it.
 * Every page of this school carries a banner saying so. Its records never mix with a real school's figures. */
const db = require('.'), accounts = require('../services/accounts');
const PEOPLE = [['Halima Noor', 'halima', 'teacher', ''], ['Hassan Abdi', 'hassan', 'maintenance', ''], ['Mercy Wanza', 'mercy', 'maintenance', ''], ['Brian Kiptoo', 'brian', 'student', 'Form 4 East'], ['Sharon Atieno', 'sharon', 'student', 'Grade 10 West'], ['Ian Muthomi', 'ian', 'student', 'Grade 11 North']];
const PLACES = [['LAB-1', 'Chemistry lab', 'laboratory'], ['LAB-2', 'Biology lab', 'laboratory'], ['F4-E', 'Form 4 East classroom', 'classroom'], ['G10-W', 'Grade 10 West classroom', 'classroom'], ['LIB', 'Library', 'library'], ['WASH-A', 'Washroom block A', 'washroom'], ['WASH-B', 'Washroom block B', 'washroom'], ['DORM-1', 'Mara dormitory', 'dormitory'], ['DH', 'Dining hall', 'dining']];
// title, place, type, days ago, priority, days to fix (null = still open), who fixes it, slip?
const REPORTS = [
  ['Tap won’t close and water is running', 'WASH-A', 'Plumbing', 68, 'high', 3, 'hassan'], ['Two desks have broken legs', 'F4-E', 'Furniture', 66, 'medium', 9, 'mercy', 1], ['Ceiling light flickers', 'LIB', 'Electrical', 61, 'medium', 4, 'mercy'],
  ['Toilet is blocked', 'WASH-B', 'Toilets and drains', 58, 'urgent', 1, 'hassan', 1], ['Window won’t shut', 'DORM-1', 'Doors and windows', 54, 'low', 13, 'mercy', 1], ['Gas tap is loose on bench 3', 'LAB-1', 'Plumbing', 51, 'urgent', 1, 'hassan'],
  ['Tap is leaking again', 'WASH-A', 'Plumbing', 45, 'high', 2, 'hassan', 1], ['Socket cover is missing', 'LAB-2', 'Electrical', 43, 'high', 5, 'mercy'], ['Roof leaks near the serving area', 'DH', 'Roof and walls', 39, 'high', 11, 'hassan'], ['Chair back has snapped', 'G10-W', 'Furniture', 36, 'low', 8, 'mercy', 1],
  ['Door lock is jammed', 'WASH-B', 'Doors and windows', 31, 'medium', 3, 'mercy'], ['No light in the reading corner', 'LIB', 'Electrical', 27, 'medium', 6, 'mercy', 1], ['Drain smells and backs up', 'WASH-B', 'Toilets and drains', 24, 'high', 2, 'hassan'], ['Blackboard is coming off the wall', 'G10-W', 'Furniture', 20, 'medium', 7, 'mercy', 1],
  ['Tap drips all night', 'WASH-A', 'Plumbing', 16, 'high', 3, 'hassan', 1], ['Broken bed frame', 'DORM-1', 'Furniture', 13, 'medium', null, 'mercy', 1], ['Rain comes in by the door', 'DH', 'Roof and walls', 11, 'high', null, 'hassan'], ['Sink is cracked', 'LAB-2', 'Plumbing', 8, 'medium', 4, 'hassan'],
  ['Three desks need repair', 'F4-E', 'Furniture', 6, 'medium', null, null, 1], ['Toilet is blocked again', 'WASH-B', 'Toilets and drains', 4, 'urgent', null, 'hassan', 1], ['Fan has stopped working', 'LAB-1', 'Electrical', 2, 'medium', null, null], ['Window glass is cracked', 'F4-E', 'Doors and windows', 1, 'medium', null, null, 1]
];
/** Add the demo school, or finish it if an earlier try was cut short. If it is already there, keep its reports and
 * give the demo accounts their first role and password again, so one visitor can't lock the next one out. */
async function demoSchool(password) {
  if (password.length < 8) throw new Error('DEMO_PASSWORD needs 8 characters or more.');
  let school = await db.one(`SELECT id, is_demo FROM schools WHERE code = 'DEMO'`);
  if (school && !school.is_demo) throw new Error('A real school already uses the code DEMO.');
  if (!school) ({ school } = await accounts.createSchool({ school: 'Upendo Senior School', county: '', code: 'DEMO', full_name: 'Ruth Kemunto', username: 'ruth', password }, { demo: true }));
  const hash = await accounts.hashPassword(password);
  return db.tx(async q => {
    await q('SELECT 1 FROM schools WHERE id = $1 FOR UPDATE', [school.id]); // two copies of the app may start together
    if ((await q('SELECT 1 FROM locations WHERE school_id = $1 LIMIT 1', [school.id])).length) {
      for (const [username, role] of [['ruth', 'admin'], ...PEOPLE.map(p => [p[1], p[2]])]) await q('UPDATE users SET password_hash = $3, role = $4, can_enter_slips = $5, active = true, must_change_password = false WHERE school_id = $1 AND username = $2', [school.id, username, hash, role, username === 'sharon']);
      return 'ready';
    }
    const insert = async (sql, v) => (await q(sql + ' RETURNING id', v))[0].id, u = {}, l = {}, s = school.id;
    for (const [name, username, role, cls] of PEOPLE) u[username] = await insert('INSERT INTO users (school_id, full_name, username, password_hash, role, class_name, can_enter_slips, must_change_password) VALUES ($1, $2, $3, $4, $5, $6, $7, false)', [s, name, username, hash, role, cls, username === 'sharon']);
    for (const [code, name, type] of PLACES) l[code] = await insert('INSERT INTO locations (school_id, code, name, type) VALUES ($1, $2, $3, $4)', [s, code, name, type]);
    const c = Object.fromEntries((await q('SELECT id, name FROM categories WHERE school_id = $1', [s])).map(x => [x.name, x.id])), [{ id: ruth }] = await q(`SELECT id FROM users WHERE school_id = $1 AND username = 'ruth'`, [s]);
    let n = 0;
    for (const [title, place, type, ago, priority, days, who, slip] of REPORTS) {
      n++;
      const at = d => new Date(Date.now() - d * 864e5 + (n * 37 % 300) * 6e4 - 6 * 36e5), born = at(ago), given = at(ago - .4 - n % 3 * .3), end = days && at(ago - days), by = slip ? u.sharon : u[['brian', 'ian', 'halima'][n % 3]];
      const status = days ? 'resolved' : who && n % 2 === 0 ? 'in_progress' : 'pending';
      const id = await insert(`INSERT INTO reports (school_id, number, title, location_id, category_id, reporter_id, source, reported_for, status, priority, assignee_id, due_on, first_assigned_at, resolved_at, outcome, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [s, n, title, l[place], c[type], by, slip ? 'slip' : 'online', slip ? ['Form 4 East', 'Grade 10 West', ''][n % 3] : '', status, priority, who ? u[who] : null, who ? at(ago - 7).toISOString().slice(0, 10) : null, who ? given : null, end || null, days ? 'fixed' : null, born]);
      const log = (actor, kind, detail, note, when) => q('INSERT INTO report_events (school_id, report_id, actor_id, type, detail, note, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [s, id, actor, kind, detail, note, when]);
      await log(by, 'created', slip ? 'Entered from a paper slip' : '', '', born);
      if (who) await log(ruth, 'assigned', PEOPLE.find(p => p[1] === who)[0], '', given);
      if (status === 'in_progress') await log(u[who], 'status', 'In progress', '', given);
      if (days) await log(u[who], 'status', 'Resolved: fixed', 'Repaired and checked.', end);
    }
    await q('UPDATE schools SET next_report = $2 WHERE id = $1', [s, n + 1]);
    return 'created';
  });
}
module.exports = { demoSchool };

if (require.main === module) (async () => {
  await db.connect();
  console.log(`Demo school ${await demoSchool(process.env.DEMO_PASSWORD || '')}. School code DEMO, administrator "ruth". The password is DEMO_PASSWORD.`);
  await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
