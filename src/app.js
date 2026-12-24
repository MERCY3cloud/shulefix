const path = require('node:path'), express = require('express'), helmet = require('helmet');
const config = require('./config'), db = require('./db'), session = require('./middleware/session');
const { Problem, notFound } = require('./errors'), labels = require('./validation'), format = require('./format');

function createApp() {
  const app = express();
  app.set('view engine', 'ejs').set('views', path.join(__dirname, '..', 'views'));
  if (config.production) app.set('trust proxy', 1);
  Object.assign(app.locals, { labels, format });

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"] } },
    strictTransportSecurity: config.secureCookies, referrerPolicy: { policy: 'same-origin' }
  }));
  app.use('/public', express.static(path.join(__dirname, '..', 'public'), { maxAge: config.production ? '1h' : 0 }));
  app.get('/health', async (req, res) => { await db.one('SELECT 1 AS ok'); res.json({ ok: true }); });

  app.use(session.sameSite, express.urlencoded({ extended: false, limit: '600kb' }), session.load);
  app.use(require('./routes/auth'));
  app.use('/admin', session.signedIn, require('./routes/admin'));
  app.use(session.signedIn, require('./routes/reports'));

  app.use((req, res, next) => next(notFound()));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const known = err instanceof Problem, status = known ? err.status : err.status === 413 ? 413 : err.status && err.status < 500 ? 400 : 500;
    if (status >= 500) console.error(err);
    const message = known ? err.message : status === 413 ? 'That is too large to send.' : status === 400 ? 'That request didn’t make sense.' : 'Something went wrong on our side. Nothing was saved. Please try again.';
    if (!('user' in res.locals)) res.locals.user = null;
    res.status(status).render('error', { title: 'Problem', message });
  });
  return app;
}
module.exports = { createApp };
