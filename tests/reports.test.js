const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), sharp = require('sharp');
const { start } = require('./helper');
let t, kisima, other, student, second, teacher, fundi, rep, place, category, foreign;
before(async () => {
  t = await start();
  kisima = await t.school('KISIMA'); other = await t.school('OTHER');
  [student, second, teacher, fundi, rep] = [await t.person('KISIMA', 'amina', 'student', { name: 'Amina Yusuf' }), await t.person('KISIMA', 'brian', 'student'), await t.person('KISIMA', 'njeri', 'teacher'), await t.person('KISIMA', 'fundi', 'maintenance', { name: 'Fundi Otieno' }), await t.person('KISIMA', 'rep', 'student', { slips: true })];
  const add = async (school, code) => (await t.db.one(`INSERT INTO locations (school_id, code, name, type) VALUES ($1, $2, $3, 'washroom') RETURNING id`, [school, code, 'Block ' + code])).id;
  place = await add(kisima.id, 'WASH-1'); foreign = await add(other.id, 'FAR-1');
  category = (await t.db.one(`SELECT id FROM categories WHERE school_id = $1 AND name = 'Plumbing'`, [kisima.id])).id;
});
after(() => t.stop());

const form = (fields, photo, type = 'image/jpeg') => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); if (photo) f.append('photo', new Blob([photo], { type }), 'x.jpg'); return f; };
const picture = (w = 3000, h = 2000) => sharp({ create: { width: w, height: h, channels: 3, background: '#4488aa' } }).withExif({ IFD0: { Copyright: 'SECRET-PLACE' } }).jpeg().toBuffer();
const send = async (who, title = 'Tap is broken', photo) => { const r = await who.post('/reports', form({ location_id: place, category_id: category, title }, photo)); assert.equal(r.status, 302, r.text); return Number(r.to.match(/\d+/)[0]); };
const row = n => t.db.one('SELECT * FROM reports WHERE school_id = $1 AND number = $2', [kisima.id, n]);
const inbox = async who => (await t.db.query('SELECT message FROM notifications WHERE user_id = $1 ORDER BY id', [who.id])).map(x => x.message).join('\n');

test('a student sends a report with a photo, and it is really saved', async () => {
  const n = await send(student, 'Tap won’t close', await picture());
  const r = await row(n);
  assert.deepEqual([r.title, r.location_id, r.category_id, r.reporter_id, r.status, r.source], ['Tap won’t close', place, category, student.id, 'pending', 'online']);
  const p = await t.db.one('SELECT * FROM photos WHERE report_id = $1', [r.id]);
  assert.deepEqual([p.width, p.height, p.kind], [1280, 853, 'problem']);
  assert.ok(!Buffer.from(p.data).includes('SECRET-PLACE'), 'hidden photo data is removed');
  const got = await student.get('/photos/' + p.id);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.equal((await sharp(Buffer.from(await got.raw.arrayBuffer())).metadata()).width, 1280);
  assert.match((await student.get('/reports/' + n)).text, new RegExp(`/photos/${p.id}`));
  assert.match(await inbox(student), /We received your report/);
});
test('no photo is needed', async () => { assert.equal((await row(await send(student))).status, 'pending'); });
test('mistakes are explained beside the field, and nothing is saved', async () => {
  const count = async () => (await t.db.one('SELECT count(*)::int AS n FROM reports')).n, was = await count();
  let r = await student.post('/reports', form({ location_id: '', category_id: '', title: 'x', description: 'keep me' }));
  assert.equal(r.status, 400);
  for (const m of [/Choose a place/, /Choose a type of problem/, /at least 5 characters/, /keep me/]) assert.match(r.text, m);
  r = await student.post('/reports', form({ location_id: place, category_id: category, title: 'Good title' }, Buffer.from('not a picture')));
  assert.equal(r.status, 400); assert.match(r.text, /couldn’t read that photo/); assert.match(r.text, /Good title/);
  r = await student.post('/reports', form({ location_id: place, category_id: category, title: 'Good title' }, Buffer.alloc(9 * 1024 * 1024)));
  assert.equal(r.status, 400); assert.match(r.text, /over 8 MB/); assert.match(r.text, /Good title/);
  r = await student.post('/reports', form({ location_id: foreign, category_id: category, title: 'Other school place' }));
  assert.equal(r.status, 400); assert.match(r.text, /Choose a place from the list/);
  assert.equal(await count(), was);
});
test('text typed by students can’t run as code on the page', async () => {
  const n = await send(student, '<script>alert(1)</script>');
  const page = (await kisima.admin.get('/reports/' + n)).text;
  assert.ok(!page.includes('<script>alert')); assert.match(page, /&lt;script&gt;alert/);
});
test('who can see what', async () => {
  const n = await send(student, 'Private to Amina', await picture(50, 50));
  const p = (await t.db.one('SELECT p.id FROM photos p JOIN reports r ON r.id = p.report_id WHERE r.number = $1 AND r.school_id = $2', [n, kisima.id])).id;
  const seen = async who => [(await who.get('/reports/' + n)).status, (await who.get('/photos/' + p)).status];
  assert.deepEqual(await seen(student), [200, 200]);
  assert.deepEqual(await seen(teacher), [200, 200]);
  assert.deepEqual(await seen(kisima.admin), [200, 200]);
  assert.deepEqual(await seen(second), [404, 404]);
  assert.deepEqual(await seen(fundi), [404, 404]);
  assert.deepEqual(await seen(other.admin), [404, 404]);
  assert.deepEqual((await t.browser().get('/reports/' + n)).to, '/sign-in');
  assert.doesNotMatch((await teacher.get("/reports/" + n)).text, /Amina Yusuf/, 'teachers don’t see which student reported');
  assert.match((await kisima.admin.get('/reports/' + n)).text, /Amina Yusuf/);
});
test('only administrators can assign or close; only the worker or an administrator can resolve', async () => {
  const n = await send(student);
  for (const who of [student, teacher, second, fundi, other.admin]) {
    for (const [a, body] of [['assign', { assignee_id: fundi.id, priority: 'high' }], ['close', { outcome: 'not_an_issue' }], ['resolve', { note: 'done it' }], ['start', {}]])
      assert.ok([403, 404, 409].includes((await who.post(`/reports/${n}/${a}`, body)).status), a);
  }
  assert.equal((await row(n)).status, 'pending');
  assert.equal((await kisima.admin.post(`/reports/${n}/assign`, { assignee_id: student.id, priority: 'high' })).status, 400, 'a student can’t be given repairs');
  assert.equal((await kisima.admin.post(`/reports/${n}/start`)).status, 409, 'work needs a worker first');
});
test('the whole journey: report, assign, start, fix, reopen, fix again, with everyone told', async () => {
  const n = await send(student, 'Window is cracked');
  assert.equal((await kisima.admin.post(`/reports/${n}/assign`, { assignee_id: fundi.id, priority: 'urgent', due_on: '2020-01-01' })).status, 302);
  assert.match((await fundi.get('/tasks')).text, /Window is cracked[\s\S]*Overdue/);
  assert.equal((await fundi.post(`/reports/${n}/start`)).status, 302);
  assert.equal((await row(n)).status, 'in_progress');
  assert.equal((await fundi.post(`/reports/${n}/start`)).status, 409, 'can’t start twice');
  assert.equal((await fundi.post(`/reports/${n}/resolve`, form({ note: 'New glass fitted' }, await picture(400, 300)))).status, 302);
  let r = await row(n);
  assert.deepEqual([r.status, r.outcome, r.priority], ['resolved', 'fixed', 'urgent']);
  assert.ok(r.first_assigned_at && r.resolved_at);
  assert.equal((await t.db.one(`SELECT count(*)::int AS n FROM photos WHERE report_id = $1 AND kind = 'repair'`, [r.id])).n, 1);
  for (const m of [/Someone has been chosen/, /Work has started/, /is fixed: Window/]) assert.match(await inbox(student), m);
  assert.match(await inbox(fundi), /You have a new task/);
  assert.equal((await student.post(`/reports/${n}/reopen`, { note: 'Still lets rain in' })).status, 302);
  r = await row(n);
  assert.deepEqual([r.status, r.outcome, r.resolved_at], ['pending', null, null]);
  assert.match(await inbox(fundi), /was reopened/);
  assert.equal((await fundi.post(`/reports/${n}/resolve`, { note: 'Sealed the edge' })).status, 302);
  const types = (await t.db.query('SELECT type FROM report_events WHERE report_id = $1 ORDER BY id', [r.id])).map(e => e.type);
  assert.deepEqual(types, ['created', 'priority', 'assigned', 'status', 'status', 'reopened', 'status']);
  await t.db.query(`UPDATE reports SET resolved_at = now() - interval '15 days' WHERE id = $1`, [r.id]);
  assert.equal((await student.post(`/reports/${n}/reopen`, { note: 'Too late now' })).status, 409);
});
test('duplicates link to the original', async () => {
  const a = await send(student), b = await send(second);
  for (const bad of ['', '99999', String(b)]) assert.equal((await kisima.admin.post(`/reports/${b}/close`, { outcome: 'duplicate', duplicate_number: bad })).status, 400);
  assert.equal((await kisima.admin.post(`/reports/${b}/close`, { outcome: 'duplicate', duplicate_number: '#' + a })).status, 302);
  assert.equal((await row(b)).duplicate_of, (await row(a)).id);
  assert.match(await inbox(second), /already reported as #/);
});
test('paper slips: allowed people only, matched by place code', async () => {
  const slip = { location_code: 'wash-1', category_id: category, title: 'Door has no lock', reported_for: 'Form 4 East' };
  assert.equal((await student.post('/reports/slips', slip)).status, 403);
  assert.equal((await student.get('/reports/slips')).status, 403);
  assert.equal((await rep.post('/reports/slips', slip)).to, '/reports/slips');
  const r = await t.db.one(`SELECT * FROM reports WHERE source = 'slip'`);
  assert.deepEqual([r.location_id, r.reported_for, r.reporter_id], [place, 'Form 4 East', rep.id]);
  assert.match((await rep.get('/reports/slips')).text, new RegExp(`Saved as #${r.number}`));
  assert.match((await rep.post('/reports/slips', { ...slip, location_code: 'FAR-1' })).text, /No place has that code/);
});
test('the "already reported here" list shows open problems without names', async () => {
  const list = JSON.parse((await second.get('/reports/open?location=' + place)).text);
  assert.ok(list.length && list.every(x => Object.keys(x).join() === 'title,status'));
  assert.deepEqual(JSON.parse((await second.get('/reports/open?location=' + foreign)).text), []);
});
test('report numbers stay unique when many arrive at once', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, () => send(student)));
  assert.equal(new Set(all).size, 12);
});
test('the database refuses impossible records even if the code is wrong', async () => {
  const n = await send(student), r = await row(n);
  for (const sql of [`UPDATE reports SET status = 'resolved' WHERE id = $1`, `UPDATE reports SET status = 'in_progress' WHERE id = $1`, `UPDATE reports SET location_id = ${foreign} WHERE id = $1`, `UPDATE reports SET status = 'done' WHERE id = $1`])
    await assert.rejects(t.db.query(sql, [r.id]));
});
