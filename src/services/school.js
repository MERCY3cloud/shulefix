/* People, places and categories, looked after by administrators. */
const { query, one, tx } = require('../db'), { Problem, notFound } = require('../errors');
const { check, ROLES, PLACES } = require('../validation'), accounts = require('./accounts'), csv = require('../csv');

const PAGE = 50;
async function people(admin, f) {
  const params = [admin.school_id], where = ['school_id = $1'];
  if (ROLES[f.role]) { params.push(f.role); where.push(`role = $${params.length}`); }
  if (typeof f.q === 'string' && f.q.trim()) { params.push(`%${f.q.trim().slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`); where.push(`(full_name ILIKE $${params.length} OR username ILIKE $${params.length} OR class_name ILIKE $${params.length})`); }
  const page = Math.max(1, Math.min(100000, parseInt(f.page, 10) || 1));
  const rows = await query(`SELECT id, full_name, username, role, class_name, can_enter_slips, active, count(*) OVER ()::int AS total FROM users WHERE ${where.join(' AND ')} ORDER BY active DESC, full_name, id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params);
  return { rows, total: rows[0]?.total || 0, page, pages: Math.max(1, Math.ceil((rows[0]?.total || 0) / PAGE)) };
}
async function person(admin, id) {
  const p = /^\d{1,9}$/.test(id) && await one('SELECT id, school_id, full_name, username, role, class_name, can_enter_slips, active FROM users WHERE id = $1 AND school_id = $2', [Number(id), admin.school_id]);
  if (!p) throw notFound();
  return p;
}

const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/);
function newUsername(name, taken) {
  const w = plain(name).filter(Boolean), base = ((w.length > 1 ? `${w[0]}.${w.at(-1)}` : w[0]) || 'user').slice(0, 34).padEnd(3, 'x');
  let u = base; for (let n = 2; taken.has(u); n++) u = base + n;
  return u;
}
/** Create people all together. Returns their temporary passwords, which are shown once and never stored. */
async function addPeople(admin, list) {
  const ready = [];
  for (let i = 0; i < list.length; i += 8) // a few at a time: password hashing is slow on purpose
    ready.push(...await Promise.all(list.slice(i, i + 8).map(async p => { const password = accounts.temporaryPassword(); return { ...p, password, hash: await accounts.hashPassword(password) }; })));
  return tx(async q => {
    const taken = new Set((await q('SELECT username FROM users WHERE school_id = $1', [admin.school_id])).map(u => u.username));
    for (const p of ready) {
      if (p.username && taken.has(p.username)) throw new Problem(`The username ${p.username} is taken.`, 400, 'username');
      p.username = p.username || newUsername(p.full_name, taken);
      taken.add(p.username);
      await q('INSERT INTO users (school_id, full_name, username, password_hash, role, class_name) VALUES ($1, $2, $3, $4, $5, $6)', [admin.school_id, p.full_name, p.username, p.hash, p.role, p.class_name]);
    }
    return ready.map(({ full_name, class_name, role, username, password }) => ({ full_name, class_name, role, username, password }));
  });
}
async function importPeople(admin, text) {
  const [head = [], ...rows] = csv.parse(text), find = re => head.findIndex(h => re.test(h));
  const at = { full_name: find(/^(full ?|student )?name/i), class_name: find(/^(class|form|grade|stream)/i), role: find(/^role/i), username: find(/^user ?name/i) };
  if (at.full_name < 0) throw new Problem('The first row needs a column called Name.', 400, 'file');
  if (!rows.length) throw new Problem('That file has no people in it.', 400, 'file');
  if (rows.length > 1000) throw new Problem('Import at most 1,000 people at a time.', 400, 'file');
  const list = [], problems = [], names = new Map(Object.entries(ROLES).map(([k, v]) => [v.toLowerCase(), k])), used = new Set();
  rows.forEach((r, i) => {
    const get = k => at[k] < 0 ? '' : r[at[k]] || '', role = get('role').toLowerCase();
    const { data, errors } = check('person', { full_name: get('full_name'), class_name: get('class_name'), username: get('username'), role: role ? names.get(role) || role : 'student' });
    if (errors) return problems.push(`Row ${i + 2}: ${Object.values(errors)[0]}`);
    if (data.username && used.has(data.username)) return problems.push(`Row ${i + 2}: the username ${data.username} appears twice.`);
    used.add(data.username); list.push(data);
  });
  // All or nothing, so fixing the file and trying again can't create anyone twice.
  if (problems.length) throw new Problem('Nobody was added. Fix these rows and try again. ' + problems.slice(0, 8).join(' ') + (problems.length > 8 ? ` And ${problems.length - 8} more.` : ''), 400, 'file');
  return addPeople(admin, list);
}

async function mustBeFree(q, p, action) {
  const [{ n }] = await q(`SELECT count(*)::int AS n FROM reports WHERE assignee_id = $1 AND status <> 'resolved'`, [p.id]);
  if (n) throw new Problem(`${p.full_name} still has ${n} open task${n === 1 ? '' : 's'}. Give them to someone else before you ${action}.`);
}
const updatePerson = async (admin, id, data) => {
  const p = await person(admin, id);
  if (p.id === admin.id && data.role !== 'admin') throw new Problem('You can’t remove your own administrator role.', 400, 'role');
  await tx(async q => {
    if (!['maintenance', 'admin'].includes(data.role)) await mustBeFree(q, p, 'change this role');
    await q('UPDATE users SET full_name = $2, class_name = $3, role = $4, can_enter_slips = $5 WHERE id = $1', [p.id, data.full_name, data.class_name, data.role, data.slips && data.role === 'student']);
  });
};
const setActive = async (admin, id, active) => {
  const p = await person(admin, id);
  if (p.id === admin.id) throw new Problem('You can’t switch off your own account.');
  await tx(async q => {
    if (!active) { await mustBeFree(q, p, 'switch off this account'); await q('DELETE FROM sessions WHERE user_id = $1', [p.id]); }
    await q('UPDATE users SET active = $2 WHERE id = $1', [p.id, active]);
  });
};
async function resetPassword(admin, id) {
  const p = await person(admin, id), password = accounts.temporaryPassword(), hash = await accounts.hashPassword(password);
  if (p.id === admin.id) throw new Problem('Change your own password on your account page.');
  await tx(async q => {
    await q('UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1', [p.id, hash]);
    await q('DELETE FROM sessions WHERE user_id = $1', [p.id]);
  });
  return [{ ...p, password }];
}

const places = admin => query('SELECT l.*, (SELECT count(*)::int FROM reports r WHERE r.location_id = l.id) AS reports FROM locations l WHERE school_id = $1 ORDER BY active DESC, type, name', [admin.school_id]);
const categories = admin => query('SELECT * FROM categories WHERE school_id = $1 ORDER BY active DESC, name', [admin.school_id]);
/** One place per line: CODE, Name, type */
async function addPlaces(admin, text) {
  const list = [], problems = [], types = new Map(Object.entries(PLACES).flatMap(([k, v]) => [[k, k], [v.toLowerCase(), k]]));
  csv.parse(String(text || '').slice(0, 100000)).forEach((r, i) => {
    const kind = (r[2] || 'other').toLowerCase(), { data, errors } = check('place', { code: r[0], name: r[1], type: types.get(kind) || kind });
    if (errors) problems.push(`Line ${i + 1}: ${Object.values(errors)[0]}`);
    else if (list.some(p => p.code === data.code)) problems.push(`Line ${i + 1}: ${data.code} appears twice.`);
    else list.push(data);
  });
  if (problems.length) throw new Problem('Nothing was added. ' + problems.slice(0, 6).join(' '), 400, 'lines');
  if (!list.length) throw new Problem('Type at least one place.', 400, 'lines');
  await tx(async q => {
    for (const p of list) {
      if ((await q('SELECT 1 FROM locations WHERE school_id = $1 AND code = $2', [admin.school_id, p.code])).length) throw new Problem(`Nothing was added. The code ${p.code} is already used.`, 400, 'lines');
      await q('INSERT INTO locations (school_id, code, name, type) VALUES ($1, $2, $3, $4)', [admin.school_id, p.code, p.name, p.type]);
    }
  });
  return list.length;
}
async function addCategory(admin, name) {
  if (await one('SELECT 1 AS x FROM categories WHERE school_id = $1 AND lower(name) = lower($2)', [admin.school_id, name])) throw new Problem('That type already exists.', 400, 'name');
  await query('INSERT INTO categories (school_id, name) VALUES ($1, $2)', [admin.school_id, name]);
}
/** Used places and types are hidden, never deleted, so old reports stay correct. */
async function toggle(admin, table, id) {
  const row = /^\d{1,9}$/.test(id) && await one(`UPDATE ${table === 'places' ? 'locations' : 'categories'} SET active = NOT active WHERE id = $1 AND school_id = $2 RETURNING id`, [Number(id), admin.school_id]);
  if (!row) throw notFound();
}
/** For the noticeboard: what was fixed in two weeks, and what is still open. No student names. */
const noticeboard = admin => query(`SELECT r.number, r.title, r.status, r.resolved_at, l.name AS place FROM reports r JOIN locations l ON l.id = r.location_id
  WHERE r.school_id = $1 AND (r.status <> 'resolved' OR (r.outcome = 'fixed' AND r.resolved_at > now() - interval '14 days')) ORDER BY l.name, r.number`, [admin.school_id]);

module.exports = { people, person, addPeople, importPeople, updatePerson, setActive, resetPassword, places, categories, addPlaces, addCategory, toggle, noticeboard };
