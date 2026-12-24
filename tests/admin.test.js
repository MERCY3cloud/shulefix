const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helper');
let t, k, o, admin, fundi, second, student, teacher, cat, loc, foreign;
before(async () => {
  t = await start(); k = await t.school('KISIMA'); o = await t.school('OTHER'); admin = k.admin;
  [student, teacher, fundi, second] = [await t.person('KISIMA', 'amina', 'student'), await t.person('KISIMA', 'njeri', 'teacher'), await t.person('KISIMA', 'fundi', 'maintenance', { name: 'Fundi Otieno' }), await t.person('KISIMA', 'pili', 'maintenance', { name: 'Fundi Pili' })];
  foreign = await t.person('OTHER', 'stranger', 'student');
  cat = Object.fromEntries((await t.db.query('SELECT id, name FROM categories WHERE school_id = $1', [k.id])).map(c => [c.name, c.id]));
});
after(() => t.stop());

test('every administrator page is closed to everyone else', async () => {
  for (const p of ['/admin', '/admin/analytics', '/admin/reports.csv', '/admin/people', '/admin/people/1', '/admin/places', '/admin/print', '/admin/print/noticeboard', '/admin/print/slips', '/admin/print/labels']) {
    for (const who of [student, teacher, fundi]) assert.equal((await who.get(p)).status, 403, p);
    assert.equal((await t.browser().get(p)).to, '/sign-in', p);
    assert.equal((await admin.get(p)).status, 200, p);
  }
  for (const p of ['/admin/people', '/admin/places', '/admin/categories', `/admin/people/${student.id}/reset`, `/admin/people/${fundi.id}/off`]) assert.equal((await student.post(p)).status, 403, p);
});
test('places: many at once, all or nothing, codes never repeat', async () => {
  assert.match((await admin.post('/admin/places', { lines: 'LAB-1, Chemistry lab, laboratory\nX' })).text, /Line 2/);
  assert.match((await admin.post('/admin/places', { lines: 'LAB-1, Chemistry lab, spaceship' })).text, /Choose a type of place/);
  assert.equal((await t.db.one('SELECT count(*)::int AS n FROM locations')).n, 0);
  assert.equal((await admin.post('/admin/places', { lines: 'lab-1, Chemistry lab, laboratory\nWASH-1, Girls’ washroom, Washroom\nDH, Dining hall, dining hall' })).status, 302);
  assert.match((await admin.post('/admin/places', { lines: 'LAB-1, Again, other' })).text, /already used/);
  loc = Object.fromEntries((await t.db.query('SELECT id, code FROM locations WHERE school_id = $1', [k.id])).map(l => [l.code, l.id]));
  assert.match((await student.get('/reports/new')).text, /Chemistry lab \(LAB-1\)/);
  await admin.post(`/admin/places/${loc.DH}/toggle`);
  assert.doesNotMatch((await student.get('/reports/new')).text, /Dining hall \(DH\)/);
  assert.equal((await o.admin.post(`/admin/places/${loc.DH}/toggle`)).status, 404, 'another school can’t touch it');
});
test('people: import a class, then sign in with the printed slip', async () => {
  const file = text => { const f = new FormData(); f.append('file', new Blob([text], { type: 'text/csv' }), 'class.csv'); return f; };
  assert.match((await admin.post('/admin/people/import', file('Name,Class,Role\nGrace Mutua,Form 4 East,\nX,Form 4,pilot'))).text, /Nobody was added.*Row 3/s);
  const r = await admin.post('/admin/people/import', file('Name,Class,Role\nGrace Mutua,Form 4 East,\nGrace Mutua,Grade 10 West,Student\n"Kamau, Peter",,Maintenance'));
  assert.equal(r.status, 200, r.text);
  const slips = [...r.text.matchAll(/Username<\/dt><dd>([^<]+)<\/dd><dt>Password<\/dt><dd>([^<]+)/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(slips.map(s => s[0]), ['grace.mutua', 'grace.mutua2', 'kamau.peter']);
  const b = t.browser();
  assert.equal((await b.post('/sign-in', { code: 'KISIMA', username: slips[0][0], password: slips[0][1] })).status, 302);
  assert.equal((await b.get('/reports')).to, '/account', 'must choose their own password');
});
test('people: safe changes only', async () => {
  const me = await t.db.one(`SELECT id FROM users WHERE school_id = $1 AND username = 'head'`, [k.id]);
  assert.equal((await admin.post(`/admin/people/${me.id}/off`)).status, 400);
  assert.match((await admin.post(`/admin/people/${me.id}`, { full_name: 'Head', role: 'student' })).text, /own administrator role/);
  assert.equal((await admin.get(`/admin/people/${foreign.id}`)).status, 404);
  assert.equal((await admin.post(`/admin/people/${foreign.id}/reset`)).status, 404);
  assert.equal((await admin.post(`/admin/people/${student.id}`, { full_name: 'Amina Yusuf', role: 'student', class_name: 'Form 4', slips: '1' })).status, 302);
  assert.equal((await student.get('/reports/slips')).status, 200);
  assert.match((await admin.post('/admin/people', { full_name: 'Copy', role: 'student', username: 'amina' })).text, /username amina is taken/);
});

/** Put a report straight into the database with known times, so the right answers can be worked out by hand. */
let next = 1000;
const put = (x = {}) => { const v = { loc: 'LAB-1', cat: 'Electrical', ago: 5, status: 'pending', ...x }; return t.db.one(`INSERT INTO reports (school_id, number, title, location_id, category_id, reporter_id, status, assignee_id, due_on, created_at, first_assigned_at, resolved_at, outcome, source)
  VALUES ($1, $2, 'Known report', $3, $4, $5, $6, $7, $8, now() - $9::interval, now() - $9::interval + $10::interval, now() - $9::interval + $11::interval, $12, $13) RETURNING *`,
  [k.id, next++, loc[v.loc], cat[v.cat], student.id, v.status, v.who || null, v.due || null, `${v.ago} days`, v.assigned ? `${v.assigned} hours` : null, v.fixed ? `${v.fixed} hours` : null, v.status === 'resolved' ? 'fixed' : null, v.source || 'online']); };
const tiles = html => Object.fromEntries([...html.matchAll(/<b>([^<]+)<\/b> ([A-Z][a-z ]+)/g)].map(m => [m[2].trim(), m[1]]));

test('analytics start empty, with no invented numbers', async () => {
  const page = (await admin.get('/admin/analytics')).text;
  assert.match(page, /No reports in this period/); assert.doesNotMatch(page, /<rect/);
});
test('analytics match answers worked out by hand', async () => {
  await put({ status: 'resolved', who: fundi.id, assigned: 2, fixed: 10 });
  await put({ status: 'resolved', who: fundi.id, assigned: 4, fixed: 20 });
  await put({ status: 'resolved', who: second.id, assigned: 6, fixed: 60, cat: 'Plumbing', loc: 'WASH-1' });
  await put({ status: 'in_progress', who: fundi.id, assigned: 8, due: '2020-01-01' });
  await put({ cat: 'Plumbing', loc: 'WASH-1' });
  await put({ ago: 60, cat: 'Furniture' });                                 // outside 30 days
  const month = tiles((await admin.get('/admin/analytics?range=30')).text);
  assert.deepEqual(month, { Reported: '5', Resolved: '3', Outstanding: '2', Overdue: '1', 'Typical time to assign': '5 hours', 'Typical time to fix': '20 hours' });
  const { text } = await admin.get('/admin/analytics?range=90');
  assert.equal(tiles(text).Reported, '6');
  assert.match(text, /Electrical: 1 open, 2 resolved/); assert.match(text, /Plumbing: 1 open, 1 resolved/);
  assert.match(text, /Chemistry lab<\/a><\/td><td>Electrical<\/td><td>3</); assert.match(text, /washroom<\/a><\/td><td>Plumbing<\/td><td>2</);
  assert.match(text, /Fundi Otieno<\/td><td>2<\/td><td>1<\/td><td>15 hours<\/td><td>0</);
  assert.match(text, /Fundi Pili<\/td><td>1<\/td><td>0<\/td><td>2.5 days</);
  const { overTime } = require('../src/services/analytics'), time = await overTime(k.id, '90');
  assert.equal(time.rows.reduce((n, r) => n + r.reported, 0), 6); assert.equal(time.rows.reduce((n, r) => n + r.resolved, 0), 3);
  assert.ok(time.rows.length >= 9, 'quiet weeks are shown');
  assert.match((await o.admin.get('/admin/analytics')).text, /No reports in this period/, 'schools don’t mix');
});
test('figures change as soon as reports are sent and resolved through the site', async () => {
  const read = async () => tiles((await admin.get('/admin/analytics?range=30')).text), a = await read();
  const f = new FormData(); for (const [x, y] of Object.entries({ location_id: loc['LAB-1'], category_id: cat.Furniture, title: 'Bench is broken' })) f.append(x, y);
  const n = (await student.post('/reports', f)).to.match(/\d+/)[0], b = await read();
  assert.deepEqual([+b.Reported, +b.Outstanding, +b.Resolved], [+a.Reported + 1, +a.Outstanding + 1, +a.Resolved]);
  await admin.post(`/reports/${n}/assign`, { assignee_id: fundi.id, priority: 'low' }); await fundi.post(`/reports/${n}/resolve`, { note: 'New leg fitted' });
  const c = await read();
  assert.deepEqual([+c.Reported, +c.Outstanding, +c.Resolved], [+b.Reported, +b.Outstanding - 1, +b.Resolved + 1]);
});
test('dashboard filters and search', async () => {
  const count = async q => Number((await admin.get('/admin?' + q)).text.match(/(\d+) reports?<\/h2>/)[1]);
  assert.equal(await count('status=in_progress'), 1); assert.equal(await count('late=1'), 1);
  assert.equal(await count('status=&q=bench'), 1); assert.equal(await count('status=&q=%25'), 0, '% is ordinary text');
  assert.equal(await count(`status=&category=${cat.Plumbing}`), 2); assert.equal(await count(`status=&worker=${second.id}`), 1);
  assert.equal(await count(`status=&priority=low`), 1);
  assert.equal(await count('worker=none'), 2);
  for (const odd of ['page=-4', 'page=abc', 'status=zzz&priority=1', 'category=1;DROP', 'q[]=1&q[]=2']) assert.equal((await admin.get('/admin?' + odd)).status, 200, odd);
});
test('a forgotten slip box is noticed', async () => {
  assert.doesNotMatch((await admin.get('/admin')).text, /emptied the box/);
  await put({ source: 'slip', ago: 4.5 });
  assert.match((await admin.get('/admin')).text, /entered for 4 days/);
});
test('someone with open tasks can’t be switched off by accident', async () => {
  assert.match((await admin.post(`/admin/people/${fundi.id}/off`)).text, /still has 1 open task/);
  assert.equal((await admin.post(`/admin/people/${second.id}/off`)).status, 302);
  assert.equal((await second.get('/tasks')).to, '/sign-in');
});
test('CSV download holds every report and can’t run formulas', async () => {
  await t.db.query(`UPDATE reports SET title = '=HYPERLINK("x")' WHERE number = 1000`);
  const { text, headers } = await admin.get('/admin/reports.csv');
  assert.match(headers.get('content-disposition'), /shulefix-kisima-/);
  assert.equal(text.trim().split('\r\n').length, 1 + (await t.db.one('SELECT count(*)::int AS n FROM reports WHERE school_id = $1', [k.id])).n);
  assert.match(text, /"'=HYPERLINK\(""x""\)"/);
});
test('noticeboard shows progress without naming students', async () => {
  const { text } = await admin.get('/admin/print/noticeboard');
  assert.match(text, /Bench is broken/); assert.match(text, /Being fixed/); assert.doesNotMatch(text, /Amina/);
});
