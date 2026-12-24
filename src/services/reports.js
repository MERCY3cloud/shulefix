/* Everything that can happen to a report. Each change, its history entry and its notifications
 * are saved in one transaction. Permissions are decided here, not in the pages. */
const { query, one, tx } = require('../db'), photos = require('./photos');
const { Problem, notFound, notAllowed } = require('../errors');
const { STATUSES, PRIORITIES, OUTCOMES } = require('../validation'), format = require('../format');

const REOPEN_DAYS = 14, PAGE = 25;
const admin = u => u.role === 'admin';

/* ---------- who may do what ---------- */
function canSee(u, r) {
  return r.school_id === u.school_id && (admin(u) || r.reporter_id === u.id || (u.role === 'maintenance' && r.assignee_id === u.id) || (u.role === 'teacher' && r.status !== 'resolved'));
}
function abilities(u, r) {
  const mine = r.reporter_id === u.id, worker = u.role === 'maintenance' && r.assignee_id === u.id, open = r.status !== 'resolved';
  return {
    comment: admin(u) || mine || worker,
    manage: admin(u) && open,
    start: r.status === 'pending' && r.assignee_id !== null && (admin(u) || worker),
    resolve: open && (admin(u) || worker),
    reopen: !open && (admin(u) || (mine && Date.now() - new Date(r.resolved_at) < REOPEN_DAYS * 864e5)),
    seeNames: admin(u)
  };
}

/* ---------- reading ---------- */
const COLUMNS = `r.*, r.due_on::text AS due_on, l.name AS place, l.code AS place_code, c.name AS category, a.full_name AS assignee, p.full_name AS reporter, p.class_name AS reporter_class,
  (r.status <> 'resolved' AND r.due_on IS NOT NULL AND r.due_on::text < $TODAY) AS overdue`;
const FROM = `FROM reports r JOIN locations l ON l.id = r.location_id JOIN categories c ON c.id = r.category_id JOIN users p ON p.id = r.reporter_id LEFT JOIN users a ON a.id = r.assignee_id`;

async function list(user, view, f = {}) {
  const params = [user.school_id, format.today()], where = ['r.school_id = $1'];
  const add = (sql, value) => { params.push(value); where.push(sql.replaceAll('?', '$' + params.length)); };
  if (view === 'own') add('r.reporter_id = ?', user.id);
  else if (view === 'tasks') add('r.assignee_id = ?', user.id);
  else if (view === 'open') { if (!['teacher', 'admin'].includes(user.role)) throw notAllowed(); where.push(`r.status <> 'resolved'`); }
  else if (!admin(user)) throw notAllowed();
  if (STATUSES[f.status]) add('r.status = ?', f.status);
  if (f.status === 'open') where.push(`r.status <> 'resolved'`);
  if (PRIORITIES[f.priority]) add('r.priority = ?', f.priority);
  if (/^\d{1,9}$/.test(f.category)) add('r.category_id = ?', Number(f.category));
  if (/^\d{1,9}$/.test(f.place)) add('r.location_id = ?', Number(f.place));
  if (f.worker === 'none') where.push(`r.assignee_id IS NULL AND r.status <> 'resolved'`);
  else if (/^\d{1,9}$/.test(f.worker)) add('r.assignee_id = ?', Number(f.worker));
  if (f.late) where.push(`r.status <> 'resolved' AND r.due_on::text < $2`);
  const words = typeof f.q === 'string' ? f.q.trim().slice(0, 100) : '';
  if (/^#?\d{1,9}$/.test(words)) add('r.number = ?', Number(words.replace('#', '')));
  else if (words) add(`(r.title ILIKE ? OR r.description ILIKE ? OR l.name ILIKE ? OR l.code ILIKE ?)`, `%${words.replace(/[\\%_]/g, '\\$&')}%`);
  const page = Math.max(1, Math.min(100000, parseInt(f.page, 10) || 1));
  const rows = await query(`SELECT ${COLUMNS.replace('$TODAY', '$2')}, count(*) OVER ()::int AS total ${FROM} WHERE ${where.join(' AND ')}
    ORDER BY (r.status = 'resolved'), CASE WHEN r.status = 'resolved' THEN 9 ELSE array_position(ARRAY['urgent','high','medium','low'], r.priority) END, COALESCE(r.resolved_at, r.created_at) DESC, r.id DESC
    LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params);
  const total = rows[0]?.total || 0;
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
}

async function get(user, number) {
  const r = await one(`SELECT ${COLUMNS.replace('$TODAY', '$3')}, d.number AS duplicate_number ${FROM} LEFT JOIN reports d ON d.id = r.duplicate_of WHERE r.school_id = $1 AND r.number = $2`, [user.school_id, number, format.today()]);
  if (!r || !canSee(user, r)) throw notFound(); // same answer for "missing" and "not yours"
  const [events, pictures] = await Promise.all([
    query('SELECT e.*, u.full_name AS actor, u.role AS actor_role FROM report_events e JOIN users u ON u.id = e.actor_id WHERE e.report_id = $1 ORDER BY e.id', [r.id]),
    query('SELECT id, kind, width, height FROM photos WHERE report_id = $1 ORDER BY id', [r.id])
  ]);
  return { ...r, events, photos: pictures, can: abilities(user, r) };
}

/** Open reports at one place, without names, so people can see a problem is already known. */
const openAt = (user, locationId) => query(`SELECT r.title, r.status FROM reports r WHERE r.school_id = $1 AND r.location_id = $2 AND r.status <> 'resolved' ORDER BY r.id DESC LIMIT 8`, [user.school_id, locationId]);

/* ---------- changing ---------- */
const event = (q, user, r, type, detail = '', note = '') => q('INSERT INTO report_events (school_id, report_id, actor_id, type, detail, note) VALUES ($1, $2, $3, $4, $5, $6)', [user.school_id, r.id, user.id, type, detail, note]);
async function notify(q, r, people, message) {
  for (const id of new Set(people.filter(Boolean))) await q('INSERT INTO notifications (school_id, user_id, report_id, message) VALUES ($1, $2, $3, $4)', [r.school_id, id, r.id, message]);
}
const admins = async (q, user) => (await q(`SELECT id FROM users WHERE school_id = $1 AND role = 'admin' AND active AND id <> $2`, [user.school_id, user.id])).map(x => x.id);
const others = (user, ...ids) => ids.filter(id => id && id !== user.id);

/** Lock the report, check it's visible, then make the change. Two people can't overwrite each other. */
function change(user, number, ability, work) {
  return tx(async q => {
    const [r] = await q('SELECT * FROM reports WHERE school_id = $1 AND number = $2 FOR UPDATE', [user.school_id, number]);
    if (!r || !canSee(user, r)) throw notFound();
    const can = abilities(user, r);
    if (!can[ability]) {
      // Often the page is simply out of date, because someone else got there first.
      if (admin(user) || r.assignee_id === user.id || r.reporter_id === user.id) throw new Problem(`Report #${r.number} is now ${STATUSES[r.status].toLowerCase()}, so that can’t be done. Open it again to see the latest.`, 409);
      throw notAllowed();
    }
    return work(q, r);
  });
}

async function create(user, data, file, slip = false) {
  if (slip && !(admin(user) || user.role === 'teacher' || user.can_enter_slips)) throw notAllowed();
  const photo = await photos.prepare(file);
  return tx(async q => {
    const [place] = await q(`SELECT id, name FROM locations WHERE school_id = $1 AND active AND ${slip ? 'code' : 'id'} = $2`, [user.school_id, slip ? data.location_code : data.location_id]);
    if (!place) throw new Problem(slip ? 'No place has that code. Check the slip.' : 'Choose a place from the list.', 400, slip ? 'location_code' : 'location_id');
    const [category] = await q('SELECT id FROM categories WHERE school_id = $1 AND active AND id = $2', [user.school_id, data.category_id]);
    if (!category) throw new Problem('Choose a type of problem from the list.', 400, 'category_id');
    const [{ number }] = await q('UPDATE schools SET next_report = next_report + 1 WHERE id = $1 RETURNING next_report - 1 AS number', [user.school_id]);
    const [r] = await q(`INSERT INTO reports (school_id, number, title, description, location_id, category_id, reporter_id, source, reported_for) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [user.school_id, number, data.title, data.description, place.id, category.id, user.id, slip ? 'slip' : 'online', data.reported_for || '']);
    if (photo) await photos.save(q, user, r.id, 'problem', photo);
    await event(q, user, r, 'created', slip ? 'Entered from a paper slip' : '');
    if (!slip) await notify(q, r, [user.id], `We received your report #${number}: ${r.title}.`);
    await notify(q, r, await admins(q, user), `New report #${number}: ${r.title}, ${place.name}.`);
    return r;
  });
}

const assign = (user, number, data) => change(user, number, 'manage', async (q, r) => {
  const [worker] = await q(`SELECT id, full_name FROM users WHERE school_id = $1 AND id = $2 AND active AND role IN ('maintenance', 'admin')`, [user.school_id, data.assignee_id]);
  if (!worker) throw new Problem('Choose someone from the maintenance team.', 400, 'assignee_id');
  await q('UPDATE reports SET assignee_id = $2, priority = $3, due_on = $4, first_assigned_at = COALESCE(first_assigned_at, now()) WHERE id = $1', [r.id, worker.id, data.priority, data.due_on || null]);
  if (data.priority !== r.priority) await event(q, user, r, 'priority', PRIORITIES[data.priority]);
  if (worker.id !== r.assignee_id) {
    await event(q, user, r, 'assigned', worker.full_name);
    await notify(q, r, others(user, worker.id), `You have a new task, #${number}: ${r.title}.`);
    await notify(q, r, others(user, r.assignee_id), `Report #${number} was given to someone else.`);
    await notify(q, r, others(user, r.reporter_id === worker.id ? null : r.reporter_id), `Someone has been chosen to fix your report #${number}: ${r.title}.`);
  } else if (data.priority !== r.priority) await notify(q, r, others(user, worker.id), `Task #${number} is now ${PRIORITIES[data.priority].toLowerCase()} priority.`);
});

const start = (user, number) => change(user, number, 'start', async (q, r) => {
  await q(`UPDATE reports SET status = 'in_progress' WHERE id = $1`, [r.id]);
  await event(q, user, r, 'status', STATUSES.in_progress);
  await notify(q, r, others(user, r.reporter_id), `Work has started on your report #${number}: ${r.title}.`);
});

async function resolve(user, number, data, file) {
  const photo = await photos.prepare(file);
  return change(user, number, 'resolve', async (q, r) => {
    await q(`UPDATE reports SET status = 'resolved', resolved_at = now(), outcome = 'fixed', assignee_id = COALESCE(assignee_id, $2), first_assigned_at = COALESCE(first_assigned_at, now()) WHERE id = $1`, [r.id, user.id]);
    if (photo) await photos.save(q, user, r.id, 'repair', photo);
    await event(q, user, r, 'status', 'Resolved: fixed', data.note);
    await notify(q, r, others(user, r.reporter_id), `Your report #${number} is fixed: ${r.title}. If it isn’t, open it and tell us.`);
    if (!admin(user)) await notify(q, r, (await admins(q, user)).filter(id => id !== r.reporter_id), `Report #${number} was fixed: ${r.title}.`);
  });
}

/** Close without a repair: a duplicate, or not a real problem. */
const closeWithout = (user, number, data) => change(user, number, 'manage', async (q, r) => {
  let original = null;
  if (data.outcome === 'duplicate') {
    const n = Number(data.duplicate_number.replace('#', ''));
    [original] = Number.isInteger(n) && n > 0 && n < 2 ** 31 ? await q('SELECT id, number, outcome FROM reports WHERE school_id = $1 AND number = $2', [user.school_id, n]) : [];
    if (!original || original.id === r.id || original.outcome === 'duplicate') throw new Problem('Enter the number of the original report.', 400, 'duplicate_number');
  }
  await q(`UPDATE reports SET status = 'resolved', resolved_at = now(), outcome = $2, duplicate_of = $3 WHERE id = $1`, [r.id, data.outcome, original?.id || null]);
  const why = OUTCOMES[data.outcome] + (original ? ` as #${original.number}` : '');
  await event(q, user, r, 'status', `Resolved: ${why.toLowerCase()}`, data.note);
  await notify(q, r, others(user, r.reporter_id), `Your report #${number} was closed: ${why.toLowerCase()}.`);
  await notify(q, r, others(user, r.assignee_id === r.reporter_id ? null : r.assignee_id), `Task #${number} was closed: ${why.toLowerCase()}.`);
});

const reopen = (user, number, data) => change(user, number, 'reopen', async (q, r) => {
  await q(`UPDATE reports SET status = 'pending', resolved_at = NULL, outcome = NULL, duplicate_of = NULL WHERE id = $1`, [r.id]);
  await event(q, user, r, 'reopened', '', data.note);
  await notify(q, r, [...others(user, r.assignee_id, r.reporter_id), ...await admins(q, user)], `Report #${number} was reopened: ${r.title}.`);
});

async function comment(user, number, data, file) {
  const photo = await photos.prepare(file);
  return change(user, number, 'comment', async (q, r) => {
    if (photo) await photos.save(q, user, r.id, 'problem', photo);
    await event(q, user, r, 'comment', photo ? 'Added a photo' : '', data.note);
    const staff = r.assignee_id || admin(user) ? [r.assignee_id] : await admins(q, user);
    await notify(q, r, others(user, r.reporter_id, ...staff), `New comment on report #${number}: ${r.title}.`);
  });
}

/* ---------- lists for forms, and notifications ---------- */
const places = user => query('SELECT id, code, name, type FROM locations WHERE school_id = $1 AND active ORDER BY type, name', [user.school_id]);
const categories = user => query(`SELECT id, name FROM categories WHERE school_id = $1 AND active ORDER BY (name = 'Other'), name`, [user.school_id]);
const workers = user => query(`SELECT id, full_name, role FROM users WHERE school_id = $1 AND active AND role IN ('maintenance', 'admin') ORDER BY role DESC, full_name`, [user.school_id]);
const updates = user => query(`SELECT n.*, r.number FROM notifications n JOIN reports r ON r.id = n.report_id WHERE n.user_id = $1 ORDER BY n.id DESC LIMIT 60`, [user.id]);
const markRead = user => query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [user.id]);

module.exports = { list, get, canSee, openAt, create, assign, start, resolve, closeWithout, reopen, comment, places, categories, workers, updates, markRead };
