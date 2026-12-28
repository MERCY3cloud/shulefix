const { timingSafeEqual, createHash } = require('node:crypto');
const router = require('express').Router();
const accounts = require('../services/accounts'), session = require('../middleware/session'), config = require('../config');
const { check } = require('../validation'), { Problem } = require('../errors');

const HOME = { student: '/reports', teacher: '/reports', maintenance: '/tasks', admin: '/admin' };

router.get('/', (req, res) => res.redirect(req.user ? HOME[req.user.role] : '/sign-in'));

// A computer that belongs to a real school never offers the demo.
const showDemo = req => config.demo && ['', 'DEMO'].includes(req.schoolCode);

router.get('/sign-in', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('sign-in', { title: 'Sign in', values: { code: req.query.change ? '' : req.schoolCode }, errors: {}, known: req.query.change ? '' : req.schoolCode, idle: Boolean(req.query.idle), demo: showDemo(req) });
});
router.post('/sign-in', async (req, res) => {
  const { data, errors } = check('signIn', req.body);
  const again = (status, errs) => res.status(status).render('sign-in', { title: 'Sign in', values: req.body || {}, errors: errs, known: '', idle: false, demo: showDemo(req) });
  if (errors) return again(400, errors);
  try {
    if (req.user) await session.end(req, res);
    session.begin(res, await accounts.signIn(data, req.ip), data.code);
    res.redirect('/');
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    again(e.status, { form: e.message });
  }
});
router.post('/demo/:role', async (req, res) => {
  const started = await accounts.demoSignIn(req.params.role);
  if (req.user) await session.end(req, res);
  session.begin(res, started, 'DEMO');
  res.redirect('/');
});
router.post('/sign-out', async (req, res) => {
  await session.end(req, res);
  res.redirect(req.query.idle ? '/sign-in?idle=1' : '/sign-in');
});

router.get('/account', needUser, (req, res) => res.render('account', { title: 'Your account', errors: {} }));
router.post('/account', needUser, async (req, res) => {
  const { data, errors } = check('password', req.body);
  const again = (status, errs) => res.status(status).render('account', { title: 'Your account', errors: errs });
  if (errors) return again(400, errors);
  try { await accounts.changePassword(req.user, data, req.token); }
  catch (e) { if (e instanceof Problem) return again(e.status, { [e.field || 'form']: e.message }); throw e; }
  await session.flash(req, 'Password changed.');
  res.redirect('/');
});
function needUser(req, res, next) { return session.signedIn(req, res, next); }

/* A new school needs the setup code held by whoever runs this installation. */
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
let setupTries = [];
router.get('/setup', (req, res) => res.render('setup', { title: 'Set up a school', values: {}, errors: config.setupCode ? {} : { form: 'Setup is closed. Add SETUP_CODE to the server settings to open it.' } }));
router.post('/setup', async (req, res) => {
  const { data, errors } = check('setup', req.body);
  const again = (status, errs) => res.status(status).render('setup', { title: 'Set up a school', values: req.body || {}, errors: errs });
  if (errors) return again(400, errors);
  setupTries = setupTries.filter(t => t > Date.now() - 15 * 60e3);
  if (setupTries.length >= 10) return again(429, { form: 'Too many wrong setup codes. Wait 15 minutes.' });
  if (!config.setupCode || !same(data.setup_code, config.setupCode)) { setupTries.push(Date.now()); return again(403, { setup_code: 'That setup code isn’t right.' }); }
  try {
    const { userId } = await accounts.createSchool(data);
    session.begin(res, await accounts.startSession(userId, false), data.code);
    res.redirect('/admin/places');
  } catch (e) { if (e instanceof Problem) return again(e.status, { [e.field || 'form']: e.message }); throw e; }
});
module.exports = router;
