const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helper');
let t; before(async () => { t = await start(); await t.school('KISIMA'); }); after(() => t.stop());

test('setup needs the right code, and school codes are unique', async () => {
  const b = t.browser(), form = { setup_code: 'wrong', school: 'Another School', code: 'other', full_name: 'Someone', username: 'someone', password: t.PASSWORD };
  assert.equal((await b.post('/setup', form)).status, 403);
  assert.match((await b.post('/setup', { ...form, setup_code: 'test-setup-code', code: 'kisima' })).text, /school code is taken/);
});
test('sign-in: right details work in any letter case, wrong ones all give the same answer', async () => {
  const b = t.browser();
  const wrong = [{ code: 'KISIMA', username: 'head', password: 'nope' }, { code: 'KISIMA', username: 'ghost', password: 'nope' }, { code: 'NOWHERE', username: 'head', password: t.PASSWORD }];
  for (const w of wrong) { const r = await b.post('/sign-in', w); assert.equal(r.status, 401); assert.match(r.text, /isn’t right/); }
  const r = await b.post('/sign-in', { code: 'kisima', username: 'HEAD', password: t.PASSWORD });
  assert.equal(r.to, '/');
  assert.equal((await b.get('/')).to, '/admin');
});
test('shared computer: remembers the school but not the student, and never caches pages', async () => {
  const s = await t.person('KISIMA', 'amina', 'student');
  const page = await s.get('/account');
  assert.match(page.text, /data-idle="180"/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const token = s.jar.shulefix;
  await s.post('/sign-out');
  assert.equal(s.jar.shulefix, undefined);
  s.jar.shulefix = token; // an old copy of the cookie is useless after signing out
  assert.equal((await s.get('/account')).to, '/sign-in');
  const next = await s.get('/sign-in');
  assert.match(next.text, /School: <b>KISIMA/);
  assert.doesNotMatch(next.text, /amina/i);
});
test('students get shared-computer rules even if they tick "own device"; staff can stay signed in', async () => {
  for (const [name, role, own] of [['brian', 'student', false], ['njeri', 'teacher', true]]) {
    const b = await t.person('KISIMA', name, role);
    const r = await b.post('/sign-in', { code: 'KISIMA', username: name, password: t.PASSWORD, own_device: '1' });
    assert.equal(/shulefix=[^;]+; Max-Age/.test(r.headers.getSetCookie().join('\n')), own);
    const row = await t.db.one('SELECT own_device, expires_at > now() + interval \'1 day\' AS long FROM sessions WHERE user_id = $1 ORDER BY expires_at DESC', [b.id]);
    assert.deepEqual([row.own_device, row.long], [own, own]);
  }
});
test('eight wrong passwords lock the account for a while', async () => {
  await t.person('KISIMA', 'locked', 'student');
  const b = t.browser();
  for (let i = 0; i < 8; i++) assert.equal((await b.post('/sign-in', { code: 'KISIMA', username: 'locked', password: 'guess' })).status, 401);
  assert.equal((await b.post('/sign-in', { code: 'KISIMA', username: 'locked', password: t.PASSWORD })).status, 429);
});
test('a temporary password must be changed before anything else', async () => {
  const s = await t.person('KISIMA', 'newbie', 'student');
  await t.db.query('UPDATE users SET must_change_password = true WHERE id = $1', [s.id]);
  assert.equal((await s.get('/reports')).to, '/account');
  assert.match((await s.post('/account', { current: 'bad', password: 'brand new one', again: 'brand new one' })).text, /isn’t your current password/);
  assert.match((await s.post('/account', { current: t.PASSWORD, password: 'brand new one', again: 'different' })).text, /don’t match/);
  assert.equal((await s.post('/account', { current: t.PASSWORD, password: 'brand new one', again: 'brand new one' })).to, '/');
  assert.equal((await t.browser().post('/sign-in', { code: 'KISIMA', username: 'newbie', password: 'brand new one' })).status, 302);
});
test('forms sent from other websites are refused; a switched-off account is signed out', async () => {
  const s = await t.person('KISIMA', 'target', 'student');
  assert.equal((await s.post('/sign-out', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.post('/sign-out', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await s.get('/account')).status, 200);
  await t.db.query('UPDATE users SET active = false WHERE id = $1', [s.id]);
  assert.equal((await s.get('/account')).to, '/sign-in');
});
test('passwords and session cookies are never stored as they are', async () => {
  const s = await t.person('KISIMA', 'secret', 'student');
  const u = await t.db.one('SELECT password_hash FROM users WHERE id = $1', [s.id]);
  assert.match(u.password_hash, /^\$argon2id\$/);
  assert.equal((await t.db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [s.jar.shulefix])).length, 0);
});
