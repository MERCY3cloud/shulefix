const router = require('express').Router();
const reports = require('../services/reports'), photos = require('../services/photos'), upload = require('../middleware/uploads');
const { flash, only } = require('../middleware/session'), { check } = require('../validation'), { Problem, notFound, notAllowed } = require('../errors');

const canSlip = u => ['admin', 'teacher'].includes(u.role) || u.can_enter_slips;
const number = req => { if (!/^\d{1,9}$/.test(req.params.number)) throw notFound(); return Number(req.params.number); };

router.get('/reports', async (req, res) => {
  if (req.user.role === 'admin') return res.redirect('/admin');
  const view = req.query.view === 'school' && req.user.role === 'teacher' ? 'open' : 'own';
  res.render('reports', { title: 'Reports', view, found: await reports.list(req.user, view, req.query), query: req.query });
});
router.get('/tasks', only('maintenance'), async (req, res) => {
  const show = req.query.done ? 'resolved' : 'open';
  res.render('tasks', { title: 'My tasks', found: await reports.list(req.user, 'tasks', { status: show, page: req.query.page }), show, query: req.query });
});

async function showForm(req, res, values, errors, status = 200) {
  const [places, categories] = await Promise.all([reports.places(req.user), reports.categories(req.user)]);
  res.status(status).render('new', { title: 'Report a problem', places, categories, values, errors });
}
router.get('/reports/new', (req, res) => showForm(req, res, { location_id: req.query.place }, {}));
router.post('/reports', upload, async (req, res) => {
  const { data, errors } = check('report', req.body);
  if (errors || req.photoError) return showForm(req, res, req.body || {}, { ...errors, ...(req.photoError && { photo: req.photoError }) }, 400);
  let r;
  try { r = await reports.create(req.user, data, req.file); }
  catch (e) { if (e instanceof Problem && e.field) return showForm(req, res, req.body, { [e.field]: e.message }, e.status); throw e; }
  res.redirect(`/reports/${r.number}/sent`);
});
router.get('/reports/open', async (req, res) => {
  if (!/^\d{1,9}$/.test(req.query.location)) return res.json([]);
  res.json((await reports.openAt(req.user, Number(req.query.location))).map(r => ({ title: r.title, status: r.status === 'pending' ? 'waiting' : 'being fixed' })));
});

/* Paper slips: one after another, without leaving the page. */
async function slipForm(req, res, values, errors, status = 200) {
  const [places, categories] = await Promise.all([reports.places(req.user), reports.categories(req.user)]);
  res.status(status).render('slips', { title: 'Enter slips', places, categories, values, errors });
}
router.use('/reports/slips', (req, res, next) => next(canSlip(req.user) ? undefined : notAllowed()));
router.get('/reports/slips', (req, res) => slipForm(req, res, {}, {}));
router.post('/reports/slips', async (req, res) => {
  const { data, errors } = check('slip', req.body);
  if (errors) return slipForm(req, res, req.body || {}, errors, 400);
  let r;
  try { r = await reports.create(req.user, data, null, true); }
  catch (e) { if (e instanceof Problem && e.field) return slipForm(req, res, req.body, { [e.field]: e.message }, e.status); throw e; }
  await flash(req, `Saved as #${r.number}. Write that number on the slip, then enter the next one.`);
  res.redirect('/reports/slips');
});

router.get('/reports/:number/sent', async (req, res) => res.render('sent', { title: 'Report sent', r: await reports.get(req.user, number(req)) }));

async function showReport(req, res, errors = {}, values = {}, status = 200) {
  const r = await reports.get(req.user, number(req));
  res.status(status).render('report', { title: `Report ${r.number}`, r, errors, values, workers: r.can.manage ? await reports.workers(req.user) : [] });
}
router.get('/reports/:number', (req, res) => showReport(req, res));

const actions = {
  assign: { form: 'assign', run: (u, n, d) => reports.assign(u, n, d), done: 'Saved.' },
  start: { run: (u, n) => reports.start(u, n), done: 'Work started.' },
  resolve: { form: 'resolve', run: (u, n, d, f) => reports.resolve(u, n, d, f), done: 'Marked as fixed. The person who reported it has been told.' },
  close: { form: 'close', run: (u, n, d) => reports.closeWithout(u, n, d), done: 'Report closed.' },
  reopen: { form: 'reopen', run: (u, n, d) => reports.reopen(u, n, d), done: 'Report reopened.' },
  comment: { form: 'comment', run: (u, n, d, f) => reports.comment(u, n, d, f), done: 'Comment added.' }
};
router.post('/reports/:number/:action', upload, async (req, res) => {
  const name = req.params.action, action = Object.hasOwn(actions, name) ? actions[name] : null;
  if (!action) throw notFound();
  const { data, errors } = action.form ? check(action.form, req.body) : { data: {}, errors: null };
  const tag = e => Object.fromEntries(Object.entries(e).map(([k, v]) => [`${name}.${k}`, v]));
  if (errors || req.photoError) return showReport(req, res, tag({ ...errors, ...(req.photoError && { photo: req.photoError }) }), req.body || {}, 400);
  try { await action.run(req.user, number(req), data, req.file); }
  catch (e) { if (e instanceof Problem && e.field) return showReport(req, res, tag({ [e.field]: e.message }), req.body, e.status); throw e; }
  await flash(req, action.done);
  // Giving a job to someone else can hide it from the person who did it.
  res.redirect(`/reports/${req.params.number}`);
});

router.get('/photos/:id', async (req, res) => {
  const p = /^\d{1,9}$/.test(req.params.id) && await photos.find(req.user, Number(req.params.id));
  if (!p) throw notFound();
  await reports.get(req.user, p.number); // only people who may see the report may see its photos
  res.type('jpeg').send(Buffer.from(p.data));
});

router.get('/notifications', async (req, res) => res.render('notifications', { title: 'Updates', items: await reports.updates(req.user) }));
router.post('/notifications/read', async (req, res) => { await reports.markRead(req.user); res.redirect('/notifications'); });
module.exports = router;
