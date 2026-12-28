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
test('demo buttons open each role without a password, and only the demo school', async () => {
  const config = require('../src/config'), ROLES = { student: ['/reports', 'Brian Kiptoo'], teacher: ['/reports', 'Halima Noor'], maintenance: ['/tasks', 'Hassan Abdi'], admin: ['/admin', 'Ruth Kemunto'] };
  config.demo = false;
  assert.doesNotMatch((await t.browser().get('/sign-in')).text, /Try the demo/);
  assert.equal((await t.browser().post('/demo/admin')).status, 404, 'closed unless switched on');
  config.demo = true;
  try {
    const page = (await t.browser().get('/sign-in')).text;
    for (const [role, [home, name]] of Object.entries(ROLES)) {
      assert.match(page, new RegExp(`action="/demo/${role}"`));
      const b = t.browser(); assert.equal((await b.post('/demo/' + role)).status, 302);
      assert.equal((await b.get('/')).to, home); assert.match((await b.get(home)).text, new RegExp(name));
      if (role !== 'admin') assert.equal((await b.get('/admin')).status, 403);
    }
    const demo = t.browser(); await demo.post('/demo/admin');
    const head = await t.db.one(`SELECT id FROM users WHERE school_id = $1 LIMIT 1`, [real.id]);
    assert.equal((await demo.get(`/admin/people/${head.id}`)).status, 404, 'real schools stay closed');
    for (const bad of ['head', 'ruth', 'constructor', '__proto__']) assert.equal((await t.browser().post('/demo/' + bad)).status, 404, bad);
    assert.equal((await t.browser().get('/demo/admin')).to, '/sign-in', 'a link can’t sign anyone in');
    assert.equal((await t.browser().post('/demo/admin', {}, { origin: 'https://example.com' })).status, 403);
    // One visitor breaks an account; the next can still use it.
    const id = (await t.db.one(`SELECT u.id FROM users u JOIN schools s ON s.id = u.school_id WHERE s.code = 'DEMO' AND username = 'brian'`)).id;
    await demo.post(`/admin/people/${id}`, { full_name: 'Brian Kiptoo', role: 'admin' }); await demo.post(`/admin/people/${id}/off`);
    const next = t.browser(); await next.post('/demo/student');
    assert.equal((await next.get('/reports')).status, 200); assert.equal((await next.get('/admin')).status, 403);
    // A real school's computer remembers its own school and shows no demo.
    const office = t.browser(); await office.post('/sign-in', { code: 'KISIMA', username: 'head', password: t.PASSWORD }); await office.post('/sign-out');
    assert.doesNotMatch((await office.get('/sign-in')).text, /Try the demo/);
  } finally { config.demo = false; }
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
