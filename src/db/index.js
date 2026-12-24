/* One small database layer over two engines: a PostgreSQL server (DATABASE_URL), or PGlite,
 * which is PostgreSQL running inside this program, for development and tests. */
const fs = require('node:fs'), path = require('node:path');
const config = require('../config');

let engine;

async function connect({ memory = false } = {}) {
  if (config.databaseUrl && !memory) {
    const { Pool } = require('pg');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(config.databaseUrl);
    const pool = new Pool({ connectionString: config.databaseUrl, max: 10, ssl: local || !config.databaseSsl ? false : { rejectUnauthorized: true } });
    pool.on('error', e => console.error('Database connection lost:', e.message));
    engine = {
      query: (text, params) => pool.query(text, params),
      exec: text => pool.query(text),
      async tx(work) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await work((text, params) => client.query(text, params).then(r => r.rows));
          await client.query('COMMIT');
          return result;
        } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
      },
      close: () => pool.end()
    };
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    if (!memory) fs.mkdirSync(config.dataDir, { recursive: true });
    const lite = memory ? new PGlite() : new PGlite(path.join(config.dataDir, 'pg'));
    await lite.waitReady;
    engine = {
      query: (text, params) => lite.query(text, params),
      exec: text => lite.exec(text),
      tx: work => lite.transaction(t => work((text, params) => t.query(text, params).then(r => r.rows))),
      close: () => lite.close()
    };
  }
  await migrate();
}

/** Run each numbered SQL file once, in order. */
async function migrate() {
  await engine.exec('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, run_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await query('SELECT name FROM migrations')).map(r => r.name));
  const dir = path.join(__dirname, 'migrations');
  for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    await engine.exec(`BEGIN; ${fs.readFileSync(path.join(dir, name), 'utf8')}; INSERT INTO migrations (name) VALUES ('${name}'); COMMIT;`);
  }
}

const query = (text, params) => engine.query(text, params).then(r => r.rows);
const one = async (text, params) => (await query(text, params))[0];
/** Everything inside `work` is saved together, or not at all. */
const tx = work => engine.tx(work);
const close = () => engine.close();

module.exports = { connect, query, one, tx, close };
