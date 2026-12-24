const config = require('./config'), db = require('./db'), { createApp } = require('./app');
(async () => {
  await db.connect();
  const server = createApp().listen(config.port, () => console.log(`ShuleFix is running: http://localhost:${config.port}`));
  const stop = () => server.close(async () => { await db.close(); process.exit(0); });
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})().catch(e => { console.error('ShuleFix could not start:', e.message); process.exit(1); });
