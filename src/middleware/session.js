const accounts = require('../services/accounts'), config = require('../config');
const { notAllowed, Problem } = require('../errors');

const COOKIE = 'shulefix', SCHOOL = 'shulefix_school';
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c.length === 2).map(([k, v]) => { try { return [k, decodeURIComponent(v)]; } catch { return [k, '']; } }));
const base = { httpOnly: true, sameSite: 'lax', secure: config.secureCookies, path: '/' };

/** Who is signed in? Runs on every page. */
async function load(req, res, next) {
  const c = cookies(req);
  req.token = c[COOKIE] || '';
  req.schoolCode = /^[A-Z0-9-]{2,20}$/.test(c[SCHOOL] || '') ? c[SCHOOL] : '';
  req.user = req.token ? await accounts.findSession(req.token) || null : null;
  res.locals.user = req.user;
  res.locals.path = req.path;
  // Nothing may stay in the browser's memory for the next person on a shared computer.
  res.set('Cache-Control', 'no-store');
  if (req.user && req.user.flash && req.method === 'GET' && req.accepts(['html', 'json']) === 'html') {
    res.locals.flash = req.user.flash;
    await accounts.setFlash(req.token, '');
  }
  next();
}
/** The browser closes shared-computer cookies on exit; a personal device keeps its cookie for 14 days. */
function begin(res, { token, own }, code) {
  res.cookie(COOKIE, token, own ? { ...base, maxAge: 14 * 864e5 } : base);
  // Remember only which school this computer belongs to, so students don't retype it.
  res.cookie(SCHOOL, code, { ...base, maxAge: 365 * 864e5 });
}
async function end(req, res) {
  if (req.token) await accounts.endSession(req.token);
  res.clearCookie(COOKIE, base);
}
const flash = (req, text) => accounts.setFlash(req.token, text);

function signedIn(req, res, next) {
  if (!req.user) return req.method === 'GET' ? res.redirect('/sign-in') : next(new Problem('You were signed out. Sign in and try again.', 401));
  if (req.user.must_change_password && !req.originalUrl.startsWith('/account')) return res.redirect('/account');
  next();
}
const only = (...roles) => (req, res, next) => next(roles.includes(req.user.role) ? undefined : notAllowed());

/** Refuse forms sent from other websites. Browsers state where a form came from and pages can't fake it. */
function sameSite(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const site = req.get('Sec-Fetch-Site');
  let ok = site === 'same-origin' || site === 'none';
  if (!site) { try { ok = new URL(req.get('Origin')).host === req.get('Host'); } catch { ok = false; } }
  next(ok ? undefined : new Problem('This form came from somewhere else, so it was refused.', 403));
}
module.exports = { load, begin, end, flash, signedIn, only, sameSite };
