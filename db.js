// Database layer of the CMS: PostgreSQL when DATABASE_URL is set (the VPS), otherwise a local SQLite file
// (development without a Postgres server). Both expose the same small async API, and the queries in server.js
// are written in SQL that both understand: `?` placeholders, RETURNING, ON CONFLICT DO NOTHING.
//   const s = db.prepare(sql); await s.get(...args); await s.all(...args); await s.run(...args)
const fs = require('fs');
const path = require('path');

const SCHEMA_PG = `
  CREATE TABLE IF NOT EXISTS themes (id SERIAL PRIMARY KEY, name TEXT NOT NULL, game TEXT NOT NULL DEFAULT 'tangkap', created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS config_versions (id SERIAL PRIMARY KEY, theme_id INTEGER REFERENCES themes(id) ON DELETE CASCADE, data TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS cv_theme ON config_versions (theme_id, id);
  CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE, label TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, expires_on TEXT, created_at TEXT NOT NULL, extra TEXT);
  CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BYTEA NOT NULL, created_at TEXT NOT NULL);
  -- games a file belongs to, e.g. ',tangkap,tebas,' (the File tab of a theme lists only its game's files)
  ALTER TABLE assets ADD COLUMN IF NOT EXISTS games TEXT NOT NULL DEFAULT '';
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS scores (id BIGSERIAL PRIMARY KEY, game TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
    score INTEGER NOT NULL, day TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS scores_board ON scores (link, game, day, score DESC);
`;
const SCHEMA_SQLITE = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS themes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS config_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE, label TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, expires_on TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
    score INTEGER NOT NULL, day TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS scores_board ON scores (link, game, day, score DESC);
`;
// columns added to the SQLite file over time (older cms.db files get them on start)
function upgradeSqlite(db) {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('config_versions').includes('theme_id')) db.exec('ALTER TABLE config_versions ADD COLUMN theme_id INTEGER REFERENCES themes(id) ON DELETE CASCADE');
  db.exec('CREATE INDEX IF NOT EXISTS cv_theme ON config_versions (theme_id, id)');
  if (!cols('links').includes('extra')) db.exec('ALTER TABLE links ADD COLUMN extra TEXT');
  if (!cols('themes').includes('game')) db.exec("ALTER TABLE themes ADD COLUMN game TEXT NOT NULL DEFAULT 'tangkap'");
  if (!cols('assets').includes('games')) db.exec("ALTER TABLE assets ADD COLUMN games TEXT NOT NULL DEFAULT ''");
}

function openSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec(SCHEMA_SQLITE); upgradeSqlite(db);
  return {
    kind: 'sqlite', raw: db,
    prepare(sql) {
      const s = db.prepare(sql);
      return { get: async (...a) => s.get(...a), all: async (...a) => s.all(...a), run: async (...a) => s.run(...a) };
    },
    async exec(sql) { db.exec(sql); },
    async close() { db.close(); },
  };
}

async function openPg(url, log) {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (v) => Number(v)); // BIGINT (counts, session expiry) as a JS number
  const pool = new Pool({ connectionString: url, max: 6, idleTimeoutMillis: 30000 });
  pool.on('error', (e) => log('postgres: ' + e.message));
  // the database container may still be starting
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); break; } catch (e) { if (i >= 30) throw e; log(`menunggu PostgreSQL (${e.code || e.message})…`); await new Promise((r) => setTimeout(r, 2000)); }
  }
  await pool.query(SCHEMA_PG);
  const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + ++i); };
  return {
    kind: 'pg', pool,
    prepare(sql) {
      const s = conv(sql);
      return {
        get: async (...a) => (await pool.query(s, a)).rows[0],
        all: async (...a) => (await pool.query(s, a)).rows,
        run: async (...a) => ({ changes: (await pool.query(s, a)).rowCount }),
      };
    },
    async exec(sql) { await pool.query(sql); },
    async close() { await pool.end(); },
  };
}

// One-time copy of an existing SQLite cms.db into an empty Postgres database (same ids, so every link,
// theme and /uploads/ address keeps working). The SQLite file is left in place as a backup.
async function importSqlite(pg, file, log) {
  if (!fs.existsSync(file)) return false;
  const has = await pg.prepare('SELECT COUNT(*) AS n FROM themes').get();
  if (Number(has.n) > 0) return false;
  const src = openSqlite(file).raw;
  const client = await pg.pool.connect();
  const counts = {};
  try {
    await client.query('BEGIN');
    const copy = async (table, cols) => {
      const rows = src.prepare(`SELECT ${cols.join(', ')} FROM ${table}`).all();
      const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) ON CONFLICT DO NOTHING`;
      for (const r of rows) await client.query(sql, cols.map((c) => (r[c] instanceof Uint8Array ? Buffer.from(r[c]) : r[c])));
      counts[table] = rows.length;
    };
    await copy('themes', ['id', 'name', 'game', 'created_at']);
    await copy('config_versions', ['id', 'theme_id', 'data', 'note', 'created_at']);
    await copy('links', ['token', 'theme_id', 'label', 'active', 'expires_on', 'created_at', 'extra']);
    await copy('assets', ['id', 'name', 'mime', 'size', 'data', 'created_at', 'games']);
    await copy('sessions', ['token', 'expires']);
    await copy('scores', ['id', 'game', 'link', 'name', 'score', 'day', 'created_at']);
    for (const t of ['themes', 'config_versions', 'scores']) {
      await client.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM ${t}), 0), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); src.close(); }
  log('data SQLite dipindah ke PostgreSQL: ' + Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', '));
  return true;
}

async function openDb({ url, dataDir, log = console.log }) {
  const file = path.join(dataDir, 'cms.db');
  if (!url) return openSqlite(file);
  const pg = await openPg(url, log);
  await importSqlite(pg, file, log);
  return pg;
}

module.exports = { openDb };
