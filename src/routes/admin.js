const router = require('express').Router(), multer = require('multer');
const school = require('../services/school'), reports = require('../services/reports'), analytics = require('../services/analytics'), csv = require('../csv');
const { only, flash } = require('../middleware/session'), { check } = require('../validation'), { Problem } = require('../errors'), format = require('../format');
router.use(only('admin'));

router.get('/', async (req, res) => {
  const [now, found, categories, places, workers] = await Promise.all([analytics.attention(req.user.school_id), reports.list(req.user, 'all', { ...req.query, status: req.query.status ?? 'open' }), reports.categories(req.user), reports.places(req.user), reports.workers(req.user)]);
  res.render('admin', { title: 'Dashboard', now, found, categories, places, workers, query: { ...req.query, status: req.query.status ?? 'open' } });
});

router.get('/analytics', async (req, res) => {
  const range = Object.hasOwn(analytics.RANGES, req.query.range) ? String(req.query.range) : '90', id = req.user.school_id;
  const [summary, byCategory, byPlace, time, recurring, team] = await Promise.all([analytics.summary(id, range), analytics.byCategory(id, range), analytics.byPlace(id, range), analytics.overTime(id, range), analytics.recurring(id), analytics.performance(id, range)]);
  res.render('analytics', { title: 'Analytics', range, ranges: analytics.RANGES, recurringDays: analytics.RECURRING_DAYS, summary, byCategory, byPlace, time, recurring, team });
});
router.get('/reports.csv', async (req, res) => {
  const { STATUSES, OUTCOMES, PRIORITIES } = require('../validation'), rows = await analytics.everything(req.user.school_id);
  res.attachment(`shulefix-${req.user.school_code.toLowerCase()}-${format.today()}.csv`).type('text/csv').send(csv.write([['Number', 'Problem', 'Details', 'Place code', 'Place', 'Type', 'Status', 'Outcome', 'Priority', 'Assigned to', 'Came from', 'Due', 'Reported', 'Assigned', 'Resolved'],
    ...rows.map(r => [r.number, r.title, r.description, r.code, r.place, r.category, STATUSES[r.status], OUTCOMES[r.outcome] || '', PRIORITIES[r.priority], r.assignee, r.source === 'slip' ? 'Paper slip' : 'Online', r.due_on, r.reported, r.assigned, r.resolved])]));
});

/* People */
const showPeople = async (req, res, errors = {}, values = {}, status = 200) => res.status(status).render('people', { title: 'People', found: await school.people(req.user, req.query), query: req.query, errors, values });
router.get('/people', (req, res) => showPeople(req, res));
router.post('/people', async (req, res) => {
  const { data, errors } = check('person', req.body);
  if (errors) return showPeople(req, res, errors, req.body || {}, 400);
  try { res.render('credentials', { title: 'Sign-in slips', list: await school.addPeople(req.user, [data]) }); }
  catch (e) { if (e instanceof Problem && e.field) return showPeople(req, res, { [e.field]: e.message }, req.body, e.status); throw e; }
});
const sheet = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } }).single('file');
router.post('/people/import', (req, res, next) => sheet(req, res, e => { req.fileError = e; next(); }), async (req, res) => {
  if (req.fileError || !req.file) return showPeople(req, res, { file: req.fileError ? 'Choose one CSV file under 1 MB.' : 'Choose a CSV file.' }, {}, 400);
  try { res.render('credentials', { title: 'Sign-in slips', list: await school.importPeople(req.user, req.file.buffer.toString('utf8')) }); }
  catch (e) { if (e instanceof Problem && e.field) return showPeople(req, res, { file: e.message }, {}, e.status); throw e; }
});
const showPerson = async (req, res, errors = {}, values = {}, status = 200) => res.status(status).render('person', { title: 'Edit person', p: await school.person(req.user, req.params.id), errors, values });
router.get('/people/:id', (req, res) => showPerson(req, res));
router.post('/people/:id', async (req, res) => {
  const { data, errors } = check('person', { ...req.body, username: '' });
  if (errors) return showPerson(req, res, errors, req.body || {}, 400);
  try { await school.updatePerson(req.user, req.params.id, { ...data, slips: Boolean(req.body.slips) }); }
  catch (e) { if (e instanceof Problem && e.status === 400) return showPerson(req, res, { [e.field || 'form']: e.message }, req.body, 400); throw e; }
  await flash(req, `Saved ${data.full_name}.`); res.redirect('/admin/people');
});
router.post('/people/:id/reset', async (req, res) => res.render('credentials', { title: 'Sign-in slip', list: await school.resetPassword(req.user, req.params.id) }));
for (const on of [true, false]) router.post(`/people/:id/${on ? 'on' : 'off'}`, async (req, res) => {
  try { await school.setActive(req.user, req.params.id, on); }
  catch (e) { if (e instanceof Problem && e.status === 400) return showPerson(req, res, { form: e.message }, {}, 400); throw e; }
  await flash(req, on ? 'Account switched on.' : 'Account switched off.'); res.redirect('/admin/people/' + req.params.id);
});

/* Places and types of problem */
const showPlaces = async (req, res, errors = {}, values = {}, status = 200) => { const [places, categories] = await Promise.all([school.places(req.user), school.categories(req.user)]); res.status(status).render('places', { title: 'Places', places, categories, errors, values }); };
router.get('/places', (req, res) => showPlaces(req, res));
router.post('/places', async (req, res) => {
  let n;
  try { n = await school.addPlaces(req.user, req.body?.lines); }
  catch (e) { if (e instanceof Problem && e.field) return showPlaces(req, res, { [e.field]: e.message }, req.body || {}, 400); throw e; }
  await flash(req, `Added ${format.plural(n, 'place')}.`); res.redirect('/admin/places');
});
router.post('/categories', async (req, res) => {
  const { data, errors } = check('category', req.body);
  if (errors) return showPlaces(req, res, errors, req.body || {}, 400);
  try { await school.addCategory(req.user, data.name); }
  catch (e) { if (e instanceof Problem && e.field) return showPlaces(req, res, { [e.field]: e.message }, req.body, 400); throw e; }
  await flash(req, `Added ${data.name}.`); res.redirect('/admin/places');
});
for (const table of ['places', 'categories']) router.post(`/${table}/:id/toggle`, async (req, res) => { await school.toggle(req.user, table, req.params.id); res.redirect('/admin/places'); });

/* Sheets for schools where students have no phones */
router.get('/print', (req, res) => res.render('print', { title: 'Print' }));
router.get('/print/noticeboard', async (req, res) => res.render('print-noticeboard', { title: 'Noticeboard', items: await school.noticeboard(req.user) }));
router.get('/print/slips', async (req, res) => res.render('print-slips', { title: 'Report slips', categories: await reports.categories(req.user) }));
router.get('/print/labels', async (req, res) => res.render('print-labels', { title: 'Place labels', places: await reports.places(req.user) }));
module.exports = router;
