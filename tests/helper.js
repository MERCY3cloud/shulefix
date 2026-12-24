/* Starts the real app on an empty in-memory PostgreSQL, and acts like browsers using it. */
process.env.SETUP_CODE = 'test-setup-code';
process.env.DATABASE_URL = '';
const db = require('../src/db'), { createApp } = require('../src/app');
const PASSWORD = 'a long test password';

async function start() {
  // Set TEST_DATABASE_URL to run the same tests on a real PostgreSQL server. Each file gets its own new database.
  const real = process.env.TEST_DATABASE_URL;
  if (real) {
    const name = `shulefix_test_${process.pid}_${Date.now()}`, c = new (require('pg').Client)({ connectionString: real });
    await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end();
    const u = new URL(real); u.pathname = '/' + name; require('../src/config').databaseUrl = u.href;
  }
  await db.connect({ memory: !real });
  const server = await new Promise(ok => { const s = createApp().listen(0, () => ok(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const stop = async () => { server.closeAllConnections(); await new Promise(ok => server.close(ok)); await db.close(); };

  function browser() {
    const jar = {};
    async function send(method, path, body, headers = {}) {
      const form = body instanceof FormData ? body : body ? new URLSearchParams(body) : undefined;
      const r = await fetch(url + path, { method, body: form, redirect: 'manual', headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), accept: 'text/html', ...(method === 'POST' ? { origin: url } : {}), ...headers } });
      for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar[k] = v; else delete jar[k]; }
      const text = /image/.test(r.headers.get('content-type') || '') ? '' : await r.clone().text();
      return { status: r.status, to: r.headers.get('location'), text, headers: r.headers, raw: r };
    }
    return { jar, get: (p, h) => send('GET', p, undefined, h), post: (p, b, h) => send('POST', p, b || {}, h) };
  }
  async function school(code) {
    const admin = browser();
    const r = await admin.post('/setup', { setup_code: 'test-setup-code', school: code + ' School', code, full_name: 'Head ' + code, username: 'head', password: PASSWORD });
    if (r.status !== 302) throw new Error(r.text);
    return { admin, id: (await db.one('SELECT id FROM schools WHERE code = $1', [code])).id };
  }
  /** Add someone directly, then sign in through the real page. */
  async function person(code, username, role, extra = {}) {
    const { hashPassword } = require('../src/services/accounts');
    const s = await db.one('SELECT id FROM schools WHERE code = $1', [code]);
    const u = await db.one('INSERT INTO users (school_id, full_name, username, password_hash, role, can_enter_slips, must_change_password) VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id',
      [s.id, extra.name || username + ' ' + role, username, await hashPassword(PASSWORD), role, Boolean(extra.slips)]);
    const b = browser(), r = await b.post('/sign-in', { code, username, password: PASSWORD });
    if (r.status !== 302) throw new Error('sign in failed: ' + r.status);
    return Object.assign(b, { id: u.id });
  }
  return { url, stop, browser, school, person, db, PASSWORD };
}
module.exports = { start, PASSWORD };
