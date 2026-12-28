/* Schools, people, passwords and sessions. */
const crypto = require('node:crypto'), argon2 = require('argon2');
const { query, one, tx } = require('../db');
const { Problem, notFound } = require('../errors'), config = require('../config');

const CATEGORIES = ['Plumbing', 'Electrical', 'Furniture', 'Doors and windows', 'Roof and walls', 'Toilets and drains', 'Other'];
const hashPassword = p => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
const fingerprint = token => crypto.createHash('sha256').update(token).digest('hex');
const decoy = hashPassword('nobody has this password');

/** Easy to read from a printed slip, hard to guess: two words and four digits. */
const WORDS = 'simba chui twiga kifaru nyati punda swara korongo tausi mbuni jua mwezi nyota mvua upepo mto ziwa bahari mlima msitu maembe ndizi chungwa nazi papai asali maziwa chai kitabu kalamu darasa shule ngoma wimbo rangi kijani bluu dhahabu fedha shaba'.split(' ');
function temporaryPassword() {
  const pick = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${pick()}-${pick()}-${String(crypto.randomInt(1e4)).padStart(4, '0')}`;
}

async function createSchool({ school, county, code, full_name, username, password }, { demo = false } = {}) {
  const hash = await hashPassword(password);
  return tx(async q => {
    if ((await q('SELECT 1 FROM schools WHERE code = $1', [code])).length) throw new Problem('That school code is taken. Choose another.', 400, 'code');
    const [s] = await q('INSERT INTO schools (name, county, code, is_demo) VALUES ($1, $2, $3, $4) RETURNING *', [school, county, code, demo]);
    const [u] = await q(`INSERT INTO users (school_id, full_name, username, password_hash, role, must_change_password) VALUES ($1, $2, $3, $4, 'admin', false) RETURNING id`, [s.id, full_name, username, hash]);
    for (const c of CATEGORIES) await q('INSERT INTO categories (school_id, name) VALUES ($1, $2)', [s.id, c]);
    return { school: s, userId: u.id };
  });
}

/* Guessing is slowed per account and per address. The address limit is high because a whole school may share one. */
const tries = new Map(), WINDOW = 15 * 60e3;
function blocked(key, limit) {
  const t = tries.get(key);
  if (t && t.until < Date.now()) { tries.delete(key); return false; }
  return Boolean(t && t.count >= limit);
}
function failed(...keys) {
  if (tries.size > 20000) for (const [k, t] of tries) if (t.until < Date.now()) tries.delete(k);
  for (const key of keys) { const t = tries.get(key) || { count: 0, until: Date.now() + WINDOW }; t.count++; tries.set(key, t); }
}

async function signIn({ code, username, password, own_device }, address) {
  const account = `u:${code}/${username}`, place = `a:${address}`;
  if (blocked(account, 8) || blocked(place, 200)) throw new Problem('Too many wrong tries. Wait 15 minutes, or ask an administrator to reset your password.', 429);
  const user = await one('SELECT u.* FROM users u JOIN schools s ON s.id = u.school_id WHERE s.code = $1 AND u.username = $2', [code, username]);
  // Do the same work when the username doesn't exist, so timing doesn't reveal who has an account.
  const ok = await argon2.verify(user ? user.password_hash : await decoy, password);
  if (!user || !ok || !user.active) {
    failed(account, place);
    throw new Problem('That school code, username or password isn’t right.', 401);
  }
  tries.delete(account);
  // Students always use shared-computer rules, whatever was ticked.
  return startSession(user.id, Boolean(own_device) && user.role !== 'student');
}

const life = own => own ? '14 days' : '30 minutes';
/** Open a demo account without a password. Only ever the invented school, and only the four accounts named here.
 * A visitor may have switched the account off or changed its role, so put that right first. */
const DEMO = { student: 'brian', teacher: 'halima', maintenance: 'hassan', admin: 'ruth' };
async function demoSignIn(role) {
  if (!config.demo || !Object.hasOwn(DEMO, role)) throw notFound();
  const user = await one(`UPDATE users u SET active = true, role = $2, must_change_password = false FROM schools s
    WHERE s.id = u.school_id AND s.code = 'DEMO' AND s.is_demo AND u.username = $1 RETURNING u.id`, [DEMO[role], role]);
  if (!user) throw new Problem('The demo school is still being prepared. Try again in a minute.', 503);
  return startSession(user.id, false);
}
async function startSession(userId, own) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query('DELETE FROM sessions WHERE expires_at < now()');
  await query('INSERT INTO sessions (token_hash, user_id, own_device, expires_at) VALUES ($1, $2, $3, now() + $4::interval)', [fingerprint(token), userId, own, life(own)]);
  return { token, own };
}
async function findSession(token) {
  const row = await one(`SELECT u.id, u.school_id, u.full_name, u.username, u.role, u.class_name, u.can_enter_slips, u.must_change_password,
      s.name AS school_name, s.code AS school_code, s.is_demo, x.own_device, x.flash,
      (SELECT count(*)::int FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread
    FROM sessions x JOIN users u ON u.id = x.user_id JOIN schools s ON s.id = u.school_id
    WHERE x.token_hash = $1 AND x.expires_at > now() AND u.active`, [fingerprint(token)]);
  if (row) await query('UPDATE sessions SET expires_at = now() + $2::interval WHERE token_hash = $1', [fingerprint(token), life(row.own_device)]);
  return row;
}
const endSession = token => query('DELETE FROM sessions WHERE token_hash = $1', [fingerprint(token)]);
const setFlash = (token, text) => query('UPDATE sessions SET flash = $2 WHERE token_hash = $1', [fingerprint(token), text]);

async function changePassword(user, { current, password }, token) {
  const key = `p:${user.id}`;
  if (blocked(key, 8)) throw new Problem('Too many wrong tries. Wait 15 minutes.', 429, 'current');
  const row = await one('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  if (!await argon2.verify(row.password_hash, current)) { failed(key); throw new Problem('That isn’t your current password.', 400, 'current'); }
  await query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [user.id, await hashPassword(password)]);
  await query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [user.id, fingerprint(token)]);
}

module.exports = { createSchool, signIn, demoSignIn, startSession, findSession, endSession, setFlash, changePassword, hashPassword, temporaryPassword };
