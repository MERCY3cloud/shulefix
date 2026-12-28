const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helper'), { demoSchool } = require('../src/db/seed-demo');
let t, real;
const count = async (table, id) => (await t.db.one(`SELECT count(*)::int AS n FROM ${table} WHERE school_id = $1`, [id])).n;
const signIn = async (username, password) => { const b = t.browser(), r = await b.post('/sign-in', { code: 'DEMO', username, password }); return Object.assign(b, { status: r.status }); };
before(async () => { t = await start(); real = await t.school('KISIMA'); });
after(() => t.stop());

test('two copies of the app starting together add one demo school', async () => {
  const results = await Promise.allSettled([demoSchool('first-demo-password'), demoSchool('first-demo-password')]);
  assert.ok(results.some(r => r.value === 'created'));
  const demo = await t.db.one(`SELECT id, is_demo FROM schools WHERE code = 'DEMO'`);
  assert.equal(demo.is_demo, true); assert.equal(await count('reports', demo.id), 22); assert.equal(await count('users', demo.id), 7);
  assert.equal(await count('reports', real.id), 0, 'real schools are untouched');
});
test('every demo account works and says the school is invented', async () => {
  for (const [name, page] of [['ruth', '/admin'], ['halima', '/reports'], ['hassan', '/tasks'], ['mercy', '/tasks'], ['brian', '/reports'], ['ian', '/reports'], ['sharon', '/reports/slips']]) {
    const b = await signIn(name, 'first-demo-password'), r = await b.get(page);
    assert.equal(b.status, 302, name); assert.equal(r.status, 200, name); assert.match(r.text, /Every name and report here is invented/);
  }
});
test('a restart keeps reports and lets the next visitor in again', async () => {
  const ruth = await signIn('ruth', 'first-demo-password'), demo = await t.db.one(`SELECT id FROM schools WHERE code = 'DEMO'`);
  const brian = await t.db.one(`SELECT id FROM users WHERE school_id = $1 AND username = 'brian'`, [demo.id]);
  await ruth.post(`/admin/people/${brian.id}/off`);
  assert.equal((await signIn('brian', 'first-demo-password')).status, 401);
  assert.equal(await demoSchool('second-demo-password'), 'ready');
  assert.equal((await signIn('brian', 'second-demo-password')).status, 302);
  assert.equal((await signIn('ruth', 'first-demo-password')).status, 401, 'the old demo password stops working');
  assert.equal(await count('reports', demo.id), 22);
  assert.equal((await real.admin.get('/admin')).status, 200);
});
test('a half-made demo school is finished', async () => {
  const demo = await t.db.one(`SELECT id FROM schools WHERE code = 'DEMO'`);
  for (const x of ['report_events', 'notifications', 'photos', 'reports', 'locations']) await t.db.query(`DELETE FROM ${x} WHERE school_id = $1`, [demo.id]);
  await t.db.query(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE school_id = $1)`, [demo.id]);
  await t.db.query(`DELETE FROM users WHERE school_id = $1 AND username <> 'ruth'`, [demo.id]);
  assert.equal(await demoSchool('second-demo-password'), 'created'); assert.equal(await count('reports', demo.id), 22);
});
test('weak passwords and a real school called DEMO are refused', async () => {
  await assert.rejects(demoSchool('short'), /8 characters/);
  await t.db.query(`UPDATE schools SET is_demo = false WHERE code = 'DEMO'`);
  await assert.rejects(demoSchool('second-demo-password'), /real school/);
});
