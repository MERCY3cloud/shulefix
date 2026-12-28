const config = require('./config'), db = require('./db'), { createApp } = require('./app');
(async () => {
  await db.connect();
  const server = createApp().listen(config.port, () => console.log(`ShuleFix is running: http://localhost:${config.port}`));
  // The demo school is optional, so a problem with it must never stop real schools from using the site.
  if (process.env.DEMO_PASSWORD) require('./db/seed-demo').demoSchool(process.env.DEMO_PASSWORD).then(r => console.log(`Demo school ${r}.`), e => console.error('Demo school problem:', e.message));
  const stop = () => server.close(async () => { await db.close(); process.exit(0); });
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})().catch(e => { console.error('ShuleFix could not start:', e.message); process.exit(1); });
