// Tangkap Segarnya! CMS — admin UI + API. Local SQLite database (node:sqlite, Node 22.5+), no dependencies.
// Model: many themes (assets, texts, rules) → each theme has share links → each link is opened on any number of billboards.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 4000;
// BASE_PATH: serve the CMS under a sub-path behind a reverse proxy (e.g. /minigame-cms). Requests without
// the prefix still work, so the game server can call the container directly.
const BASE = (() => { let b = (process.env.BASE_PATH || '').trim().replace(/\/+$/, ''); if (b && !b.startsWith('/')) b = '/' + b; return b; })();
const COOKIE_PATH = BASE || '/';
const GAME_URL = (process.env.GAME_URL || 'http://localhost:3000').replace(/\/+$/, '');
const DATA = path.join(__dirname, 'data');
const PUB = path.join(__dirname, 'public');
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(__dirname, 'defaults.json'), 'utf8')); // Tangkap Segarnya!
const DEFAULTS_TEBAS = JSON.parse(fs.readFileSync(path.join(__dirname, 'defaults-tebas.json'), 'utf8'));
const MAX_UPLOAD = 8 * 1024 * 1024;
const KEEP_VERSIONS = 50;
fs.mkdirSync(DATA, { recursive: true });

// ---------- admin password ----------
let PASSWORD = process.env.CMS_PASSWORD;
if (!PASSWORD) {
  const pf = path.join(DATA, 'admin-password.txt');
  try { PASSWORD = fs.readFileSync(pf, 'utf8').trim(); } catch {}
  if (!PASSWORD) { PASSWORD = crypto.randomBytes(6).toString('base64url'); fs.writeFileSync(pf, PASSWORD + '\n'); }
  console.log('Password admin ada di data/admin-password.txt');
}

// ---------- database ----------
const db = new DatabaseSync(path.join(DATA, 'cms.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS themes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS config_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE, label TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, expires_on TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`);
const now = () => new Date().toISOString();
// migration from the single-config version: attach existing versions to a first theme
if (!db.prepare('PRAGMA table_info(config_versions)').all().some(c => c.name === 'theme_id')) {
  db.exec('ALTER TABLE config_versions ADD COLUMN theme_id INTEGER REFERENCES themes(id) ON DELETE CASCADE');
}
db.exec('CREATE INDEX IF NOT EXISTS cv_theme ON config_versions (theme_id, id)');
// multi-game: every theme belongs to one game (existing themes are Tangkap Segarnya!)
// a billboard link can offer more games than its own theme's: extra = {"<game>": <themeId>}
if (!db.prepare('PRAGMA table_info(links)').all().some(c => c.name === 'extra')) db.exec('ALTER TABLE links ADD COLUMN extra TEXT');
if (!db.prepare('PRAGMA table_info(themes)').all().some(c => c.name === 'game')) {
  db.exec("ALTER TABLE themes ADD COLUMN game TEXT NOT NULL DEFAULT 'tangkap'");
}
if (!db.prepare('SELECT 1 FROM themes LIMIT 1').get()) {
  const id = Number(db.prepare('INSERT INTO themes (name, created_at) VALUES (?, ?)').run(DEFAULTS.texts.title, now()).lastInsertRowid);
  db.prepare('UPDATE config_versions SET theme_id = ? WHERE theme_id IS NULL').run(id);
  if (!db.prepare('SELECT 1 FROM config_versions WHERE theme_id = ?').get(id)) {
    db.prepare('INSERT INTO config_versions (theme_id, data, note, created_at) VALUES (?, ?, ?, ?)').run(id, JSON.stringify(DEFAULTS), 'Config bawaan', now());
  }
}

const q = {
  themes: db.prepare(`SELECT t.id, t.name, t.game, t.created_at, (SELECT created_at FROM config_versions WHERE theme_id = t.id ORDER BY id DESC LIMIT 1) AS updated_at,
    (SELECT COUNT(*) FROM links WHERE theme_id = t.id) AS links FROM themes t ORDER BY t.game, t.id`),
  theme: db.prepare('SELECT id, name, game FROM themes WHERE id = ?'),
  firstTheme: db.prepare('SELECT id FROM themes WHERE game = ? ORDER BY id LIMIT 1'),
  addTheme: db.prepare('INSERT INTO themes (name, game, created_at) VALUES (?, ?, ?)'),
  renameTheme: db.prepare('UPDATE themes SET name = ? WHERE id = ?'),
  delTheme: db.prepare('DELETE FROM themes WHERE id = ?'),
  latest: db.prepare('SELECT id, data, created_at FROM config_versions WHERE theme_id = ? ORDER BY id DESC LIMIT 1'),
  allLatest: db.prepare('SELECT data FROM config_versions WHERE id IN (SELECT MAX(id) FROM config_versions GROUP BY theme_id)'),
  version: db.prepare('SELECT id, data FROM config_versions WHERE id = ? AND theme_id = ?'),
  versions: db.prepare('SELECT id, note, created_at FROM config_versions WHERE theme_id = ? ORDER BY id DESC LIMIT ?'),
  addVersion: db.prepare('INSERT INTO config_versions (theme_id, data, note, created_at) VALUES (?, ?, ?, ?)'),
  pruneVersions: db.prepare('DELETE FROM config_versions WHERE theme_id = ? AND id NOT IN (SELECT id FROM config_versions WHERE theme_id = ? ORDER BY id DESC LIMIT ?)'),
  links: db.prepare('SELECT token, label, active, expires_on, created_at, extra FROM links WHERE theme_id = ? ORDER BY created_at'),
  link: db.prepare('SELECT token, theme_id, label, active, expires_on, extra FROM links WHERE token = ?'),
  setExtra: db.prepare('UPDATE links SET extra = ? WHERE token = ?'),
  addLink: db.prepare('INSERT INTO links (token, theme_id, label, active, expires_on, created_at) VALUES (?, ?, ?, 1, ?, ?)'),
  updLink: db.prepare('UPDATE links SET label = ?, active = ?, expires_on = ? WHERE token = ?'),
  delLink: db.prepare('DELETE FROM links WHERE token = ?'),
  asset: db.prepare('SELECT mime, data FROM assets WHERE id = ?'),
  assets: db.prepare('SELECT id, name, mime, size, created_at FROM assets ORDER BY created_at DESC'),
  addAsset: db.prepare('INSERT OR IGNORE INTO assets (id, name, mime, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
  delAsset: db.prepare('DELETE FROM assets WHERE id = ?'),
  addSession: db.prepare('INSERT INTO sessions (token, expires) VALUES (?, ?)'),
  session: db.prepare('SELECT expires FROM sessions WHERE token = ?'),
  delSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  delOtherSessions: db.prepare('DELETE FROM sessions WHERE token != ?'),
  pruneSessions: db.prepare('DELETE FROM sessions WHERE expires < ?'),
};
function saveVersion(themeId, data, note) {
  const id = Number(q.addVersion.run(themeId, data, note || null, now()).lastInsertRowid);
  q.pruneVersions.run(themeId, themeId, KEEP_VERSIONS);
  return id;
}
// games a link offers: its own theme's game first, then the extra games (theme must still exist and match)
function linkGames(l) {
  const own = q.theme.get(l.theme_id), out = own ? [{ game: own.game, themeId: own.id }] : [];
  let extra = {}; try { extra = JSON.parse(l.extra || '{}') || {}; } catch {}
  for (const [g, id] of Object.entries(extra)) {
    const t = q.theme.get(Number(id));
    if (t && t.game === g && !out.some((x) => x.game === g)) out.push({ game: g, themeId: t.id });
  }
  return out;
}
function themeConfig(themeId) {
  const row = q.latest.get(themeId), t = q.theme.get(themeId);
  return row && { ...JSON.parse(row.data), game: t?.game || 'tangkap', version: row.id, updatedAt: row.created_at };
}
// a link is usable while active and not past its last day (inclusive, server local time)
function linkState(l) {
  if (!l) return 'missing';
  if (!l.active) return 'inactive';
  if (l.expires_on && Date.now() > new Date(l.expires_on + 'T23:59:59.999').getTime()) return 'expired';
  return 'ok';
}

// ---------- config validation ----------
const MIMES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a' };
const ASSET_RE = /^[a-f0-9]{32}\.(png|jpg|webp|gif|svg|mp3|ogg|wav|m4a)$/;
const SPRITES = ['', 'water', 'flavor', 'orange', 'straw', 'apple', 'grape', 'bomb', 'lychee', 'peach', 'lime', 'mint', 'bottleLP', 'bottleLM'];
const RULES = { // [min, max]
  roundSeconds: [10, 600], resultsSeconds: [3, 120], autoStartDelay: [0, 30], stunSeconds: [0, 10], catcherSpeed: [200, 4000], leaderboard: [0, 1],
  spawnStart: [0.1, 5], spawnEnd: [0.1, 5], fallStart: [50, 3000], fallEnd: [50, 3000],
};
const str = (v, max, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def);
const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== null ? Math.min(max, Math.max(min, n)) : def; };
const assetUrl = (v) => { const s = str(v, 200); return s.startsWith('/uploads/') && ASSET_RE.test(s.slice(9)) ? s : ''; };
const dateOrNull = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v)) ? v : null);

// Tebas Segar!: texts, rules and which modes the menu offers
const TEBAS_TEXTS = { title1: 20, title2: 20, tagline: 160, scanTitle: 40, hint: 80, thanks: 80, rewardText: 120 };
const TEBAS_ASSETS = ['logo', 'background', 'jeruk', 'apel', 'stroberi', 'anggur', 'semangka', 'botol', 'rasa', 'landak'];
const TEBAS_SOUNDS = ['cut', 'pop', 'hit', 'combo', 'skill', 'music'];
const TEBAS_RULES = { roundSeconds: [10, 600], resultsSeconds: [3, 120], ptsFruit: [-1000, 1000], ptsBotol: [-1000, 1000], ptsRasa: [-1000, 1000],
  ptsLandak: [-1000, 1000], cutSpeed: [2, 20], chanceBotol: [0, 60], chanceRasa: [0, 60], chanceLandak: [0, 60], leaderboard: [0, 1] };
function cleanTebas(c) {
  if (!c || typeof c !== 'object') return { errors: ['Config tidak valid'] };
  const t = c.texts || {}, r = c.rules || {}, md = c.modes || {}, D = DEFAULTS_TEBAS;
  const out = { texts: {}, rules: {}, modes: {}, assets: {}, sounds: {}, style: c.style === 'fresho' ? 'fresho' : 'plaza' };
  const as = c.assets || {}, so = c.sounds || {};
  for (const k of TEBAS_ASSETS) out.assets[k] = assetUrl(as[k]);
  for (const k of TEBAS_SOUNDS) out.sounds[k] = assetUrl(so[k]);
  for (const [k, max] of Object.entries(TEBAS_TEXTS)) out.texts[k] = k === 'rewardText' ? str(t[k], max) : str(t[k], max) || D.texts[k];
  for (const [k, [min, max]] of Object.entries(TEBAS_RULES)) out.rules[k] = num(r[k], min, max, D.rules[k]);
  for (const k of ['ptsFruit', 'ptsBotol', 'ptsRasa', 'ptsLandak']) out.rules[k] = Math.round(out.rules[k]);
  out.rules.leaderboard = out.rules.leaderboard ? 1 : 0;
  for (const k of Object.keys(D.modes)) out.modes[k] = md[k] === undefined ? D.modes[k] : (md[k] && md[k] !== '0' ? 1 : 0);
  const errors = [];
  if (!out.modes.twoPlayer && !out.modes.cpu && !out.modes.online) errors.push('Minimal satu mode harus aktif.');
  if (out.rules.chanceBotol + out.rules.chanceRasa + out.rules.chanceLandak > 90) errors.push('Total peluang botol, Botol Rasa, dan landak maksimal 90% (sisanya buah).');
  return { config: out, errors };
}
const GAMES = {
  tangkap: { name: 'Tangkap Segarnya!', alias: 'Catch-A-Fruit', defaults: DEFAULTS, clean: (c) => cleanConfig(c) },
  tebas: { name: 'Tebas Segar!', alias: 'Fresho Slash', defaults: DEFAULTS_TEBAS, clean: (c) => cleanTebas(c) },
};
const gameOf = (g) => (GAMES[g] ? g : 'tangkap');
// "Isi awal" when creating a theme: built-in defaults, or the AQUA Fruity Fresho look of the proposal
const REWARD = 'Menangkan merchandise eksklusif & produk AQUA Fruity Fresho!';
// AQUA Fruity Fresho art (seed/fresho, exported from the game's sprites.js): added to the File library on
// start so it shows in the CMS and can be picked or replaced like any upload. The id is the content hash.
const FRESHO_FILES = {
  bgL: ['fresho-latar-landscape.svg', 'Fresho · Latar layar landscape'], bgP: ['fresho-latar-portrait.svg', 'Fresho · Latar layar portrait'],
  lychee: ['fresho-leci.svg', 'Fresho · Leci'], peach: ['fresho-persik.svg', 'Fresho · Persik'], lime: ['fresho-jeruk-nipis.svg', 'Fresho · Jeruk nipis'],
  bottleLM: ['fresho-botol-lime-mint.svg', 'Fresho · Botol Lime Mint'], bottleLP: ['fresho-botol-lychee-peach.svg', 'Fresho · Botol Lychee Peach'],
  urchin: ['fresho-landak-laut.svg', 'Fresho · Landak laut'],
  // sounds (seed/make-sounds.js)
  sCut: ['fresho-suara-tebas.wav', 'Fresho · Suara tebas'], sPop: ['fresho-suara-pecah-botol.wav', 'Fresho · Suara pecah botol'],
  sHit: ['fresho-suara-kena-landak.wav', 'Fresho · Suara kena landak'], sCombo: ['fresho-suara-combo.wav', 'Fresho · Suara combo'],
  sSkill: ['fresho-suara-skill.wav', 'Fresho · Suara skill'], sCatch: ['fresho-suara-tangkap.wav', 'Fresho · Suara tangkap'],
  sBonus: ['fresho-suara-bonus.wav', 'Fresho · Suara bonus'], sBomb: ['fresho-suara-bom.wav', 'Fresho · Suara bom'],
  music: ['fresho-musik.wav', 'Fresho · Musik latar'],
};
const FRESHO = {};
for (const [k, [file, name]] of Object.entries(FRESHO_FILES)) {
  try {
    const data = fs.readFileSync(path.join(__dirname, 'seed', 'fresho', file));
    const ext = path.extname(file).slice(1), mime = ext === 'wav' ? 'audio/wav' : 'image/svg+xml';
    const id = crypto.createHash('sha256').update(data).digest('hex').slice(0, 32) + '.' + ext;
    q.addAsset.run(id, name, mime, data.length, data, now());
    FRESHO[k] = '/uploads/' + id;
  } catch (e) { FRESHO[k] = ''; console.warn('seed', file, e.message); }
}
const TEMPLATES = {
  tangkap: { fresho: () => ({ ...DEFAULTS, style: 'tunnel',
    texts: { ...DEFAULTS.texts, title: 'Catch-A-Fruit', lobbySubtitle: 'Tangkap buah sebanyak mungkin! Scan QR dengan HP kamu', botName: 'Fresho Bot', rewardText: REWARD },
    items: [
      { id: 'limemint', name: 'Botol Lime Mint', sprite: 'bottleLM', image: FRESHO.bottleLM, type: 'normal', group: 'Botol', points: 10, weight: 30, size: 130, color: '#5fdc94' },
      { id: 'lychee', name: 'Leci', sprite: 'lychee', image: FRESHO.lychee, type: 'normal', group: 'Buah', points: 5, weight: 14, size: 110, color: '#ff8fa6' },
      { id: 'peach', name: 'Persik', sprite: 'peach', image: FRESHO.peach, type: 'normal', group: 'Buah', points: 5, weight: 14, size: 110, color: '#ffb07a' },
      { id: 'lime', name: 'Jeruk nipis', sprite: 'lime', image: FRESHO.lime, type: 'normal', group: 'Buah', points: 5, weight: 14, size: 110, color: '#a6e25a' },
      { id: 'lycheepeach', name: 'Botol Lychee Peach', sprite: 'bottleLP', image: FRESHO.bottleLP, type: 'bonus', group: 'Botol Rasa', points: 20, weight: 8, size: 130, color: '#ff5a8a' },
      { id: 'bomb', name: 'Bom', sprite: 'bomb', image: '', type: 'bomb', group: 'Bom', points: -15, weight: 18, size: 120, color: '#2b2f3a' },
    ],
    assets: { ...DEFAULTS.assets, background: FRESHO.bgL, backgroundPortrait: FRESHO.bgP, phoneBackground: FRESHO.bgP },
    sounds: { normal: FRESHO.sCatch, bonus: FRESHO.sBonus, bomb: FRESHO.sBomb, music: FRESHO.music } }) },
  tebas: { fresho: () => ({ ...DEFAULTS_TEBAS, style: 'fresho',
    texts: { ...DEFAULTS_TEBAS.texts, title1: 'Fresho', title2: 'Slash!', tagline: 'Mainkan kesegaran buah di dalam tunnel! Tebas leci, persik & jeruk nipis pakai HP kamu.', scanTitle: 'Scan & jadi pedang', hint: 'Tebas buahnya · hindari landak laut', rewardText: REWARD },
    assets: { ...DEFAULTS_TEBAS.assets, background: FRESHO.bgL, jeruk: FRESHO.lime, apel: FRESHO.peach, stroberi: FRESHO.lychee, botol: FRESHO.bottleLM, rasa: FRESHO.bottleLP, landak: FRESHO.urchin },
    sounds: { cut: FRESHO.sCut, pop: FRESHO.sPop, hit: FRESHO.sHit, combo: FRESHO.sCombo, skill: FRESHO.sSkill, music: FRESHO.music } }) },
};

function cleanConfig(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return { errors: ['Config tidak valid'] };
  const t = c.texts || {}, r = c.rules || {}, a = c.assets || {}, s = c.sounds || {};
  const out = {
    texts: {
      title: str(t.title, 60) || DEFAULTS.texts.title,
      lobbySubtitle: str(t.lobbySubtitle, 120),
      thanks: str(t.thanks, 80) || DEFAULTS.texts.thanks,
      botName: str(t.botName, 14) || DEFAULTS.texts.botName,
      rewardText: str(t.rewardText, 120),
    },
    rules: {},
    items: [],
    assets: { background: assetUrl(a.background), backgroundPortrait: assetUrl(a.backgroundPortrait), phoneBackground: assetUrl(a.phoneBackground), catcher1: assetUrl(a.catcher1), catcher2: assetUrl(a.catcher2), logo: assetUrl(a.logo) },
    style: c.style === 'tunnel' ? 'tunnel' : 'sky',
    sounds: { normal: assetUrl(s.normal), bonus: assetUrl(s.bonus), bomb: assetUrl(s.bomb), music: assetUrl(s.music) },
  };
  for (const [k, [min, max]] of Object.entries(RULES)) out.rules[k] = num(r[k], min, max, DEFAULTS.rules[k]);
  out.rules.leaderboard = out.rules.leaderboard ? 1 : 0;
  const items = Array.isArray(c.items) ? c.items.slice(0, 30) : [];
  const ids = new Set();
  items.forEach((it, i) => {
    if (!it || typeof it !== 'object') return;
    let id = str(it.id, 40).replace(/[^a-z0-9_-]/gi, '') || 'item' + (i + 1);
    while (ids.has(id)) id += '_';
    ids.add(id);
    const item = {
      id,
      name: str(it.name, 40) || 'Item ' + (i + 1),
      sprite: SPRITES.includes(it.sprite) ? it.sprite : '',
      image: assetUrl(it.image),
      type: ['normal', 'bonus', 'bomb'].includes(it.type) ? it.type : 'normal',
      group: str(it.group, 30) || 'Lainnya',
      points: Math.round(num(it.points, -1000, 1000, 0)),
      weight: num(it.weight, 0, 1000, 10),
      size: Math.round(num(it.size, 40, 300, 110)),
      color: /^#[0-9a-f]{6}$/i.test(it.color) ? it.color : '#ffb347',
    };
    if (!item.image && !item.sprite) errors.push(`Item "${item.name}" belum punya gambar.`);
    out.items.push(item);
  });
  if (!out.items.some(it => it.weight > 0)) errors.push('Minimal satu item harus punya peluang muncul lebih dari 0.');
  if (out.items.filter(it => it.weight > 0 && it.type !== 'bomb').length === 0) errors.push('Minimal satu item yang bukan bom harus bisa muncul.');
  return { config: out, errors };
}

// ---------- http helpers ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function json(res, status, data, extra = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(data)); }
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function cookies(req) { const out = {}; for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } return out; }
function authed(req) { const t = cookies(req).cms_session; if (!t) return false; const s = q.session.get(t); return !!s && s.expires > Date.now(); }
const fails = new Map(); // ip -> { n, until }
function referencedAssets() {
  const set = new Set();
  for (const { data } of q.allLatest.all()) for (const m of data.matchAll(/"\/uploads\/([^"]+)"/g)) set.add(m[1]);
  return set;
}
const PUBLIC = { 'Access-Control-Allow-Origin': '*' };

// ---------- routes ----------
async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  let mm;

  // ----- public: read by the game server -----
  if ((mm = p.match(/^\/api\/links\/([A-Za-z0-9_-]{8,40})\/config$/)) && m === 'GET') {
    const l = q.link.get(mm[1]); const st = linkState(l);
    if (st === 'missing') return json(res, 404, { error: 'Link tidak ditemukan.', state: st }, PUBLIC);
    if (st !== 'ok') return json(res, 410, { error: st === 'expired' ? 'Masa berlaku link sudah habis.' : 'Link sedang dinonaktifkan.', state: st }, PUBLIC);
    // ?game=<game>: that game's theme for this link (billboard menu with several games); default = the link's own theme
    const games = linkGames(l), want = url.searchParams.get('game'), pick = games.find((g) => g.game === want) || games[0];
    if (want && !games.some((g) => g.game === want)) return json(res, 404, { error: 'Game ini tidak ada di link ini.', state: 'missing' }, PUBLIC);
    return json(res, 200, { ...themeConfig(pick.themeId), link: { label: l.label }, games: games.map((g) => g.game) }, PUBLIC);
  }
  // billboard menu: the games of a link with what the menu shows for each
  if ((mm = p.match(/^\/api\/links\/([A-Za-z0-9_-]{8,40})\/hub$/)) && m === 'GET') {
    const l = q.link.get(mm[1]); const st = linkState(l);
    if (st === 'missing') return json(res, 404, { error: 'Link tidak ditemukan.', state: st }, PUBLIC);
    if (st !== 'ok') return json(res, 410, { error: st === 'expired' ? 'Masa berlaku link sudah habis.' : 'Link sedang dinonaktifkan.', state: st }, PUBLIC);
    const games = linkGames(l).map(({ game, themeId }) => {
      const c = themeConfig(themeId) || {}, t = c.texts || {}, a = c.assets || {};
      return { game, name: GAMES[game].name, title: game === 'tebas' ? `${t.title1 || ''} ${t.title2 || ''}`.trim() : t.title, tagline: game === 'tebas' ? t.tagline : t.lobbySubtitle,
        style: c.style, logo: a.logo || '', background: a.background || '', rewardText: t.rewardText || '' };
    });
    return json(res, 200, { link: { label: l.label }, games }, PUBLIC);
  }
  if (p === '/api/config' && m === 'GET') { // a game opened without a billboard link: its first theme, or its defaults
    const game = gameOf(url.searchParams.get('game')), first = q.firstTheme.get(game);
    return json(res, 200, first ? themeConfig(first.id) : { ...GAMES[game].defaults, game }, PUBLIC);
  }

  if (p === '/api/session' && m === 'GET') return json(res, 200, { loggedIn: authed(req), gameUrl: GAME_URL });
  if (p === '/api/login' && m === 'POST') {
    const ip = req.socket.remoteAddress; const f = fails.get(ip);
    if (f && f.until > Date.now()) return json(res, 429, { error: 'Terlalu banyak percobaan. Coba lagi sebentar.' });
    const body = await readBody(req, 4096);
    const a = Buffer.from(String(body.password || '')), b = Buffer.from(PASSWORD);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const n = (f?.n || 0) + 1; fails.set(ip, { n, until: n >= 5 ? Date.now() + 30000 : 0 });
      return json(res, 401, { error: 'Password salah.' });
    }
    fails.delete(ip);
    const token = crypto.randomBytes(24).toString('base64url');
    q.pruneSessions.run(Date.now()); q.addSession.run(token, Date.now() + 7 * 864e5);
    return json(res, 200, { ok: true }, { 'Set-Cookie': `cms_session=${token}; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=${7 * 86400}` });
  }
  if (p === '/api/logout' && m === 'POST') {
    const t = cookies(req).cms_session; if (t) q.delSession.run(t);
    return json(res, 200, { ok: true }, { 'Set-Cookie': `cms_session=; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=0` });
  }

  // ----- admin only; JSON content type blocks simple cross-site form posts -----
  if (!authed(req)) return json(res, 401, { error: 'Silakan masuk dulu.' });
  if (m !== 'GET' && !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'Harus JSON.' });

  if (p === '/api/defaults' && m === 'GET') return json(res, 200, GAMES[gameOf(url.searchParams.get('game'))].defaults);
  if (p === '/api/games' && m === 'GET') return json(res, 200, Object.entries(GAMES).map(([id, g]) => ({ id, name: g.name, alias: g.alias })));
  // change the admin password from the UI (stored in data/admin-password.txt; other sessions are signed out)
  if (p === '/api/password' && m === 'POST') {
    if (process.env.CMS_PASSWORD) return json(res, 409, { error: 'Password diatur lewat variabel CMS_PASSWORD di server, jadi tidak bisa diganti dari sini.' });
    const body = await readBody(req, 4096);
    const a = Buffer.from(String(body.current || '')), b = Buffer.from(PASSWORD);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 403, { error: 'Password sekarang salah.' });
    const next = typeof body.next === 'string' ? body.next.trim() : '';
    if (next.length < 8 || next.length > 128) return json(res, 422, { error: 'Password baru minimal 8 karakter.' });
    fs.writeFileSync(path.join(DATA, 'admin-password.txt'), next + '\n', { mode: 0o600 });
    PASSWORD = next;
    q.delOtherSessions.run(cookies(req).cms_session || '');
    return json(res, 200, { ok: true });
  }

  // themes
  if (p === '/api/themes' && m === 'GET') return json(res, 200, q.themes.all());
  if (p === '/api/themes' && m === 'POST') {
    const body = await readBody(req, 4096);
    const src = body.copyFrom ? q.latest.get(Number(body.copyFrom)) : null;
    if (body.copyFrom && !src) return json(res, 404, { error: 'Tema sumber tidak ditemukan.' });
    const game = src ? q.theme.get(Number(body.copyFrom)).game : gameOf(body.game); // a copy stays in its game
    const name = str(body.name, 60) || 'Tema baru';
    const id = Number(q.addTheme.run(name, game, now()).lastInsertRowid);
    const tpl = !src && TEMPLATES[game]?.[body.template];
    saveVersion(id, src ? src.data : JSON.stringify(tpl ? tpl() : GAMES[game].defaults), src ? `Disalin dari tema #${body.copyFrom}` : tpl ? 'Template AQUA Fruity Fresho' : 'Config bawaan');
    return json(res, 200, { id, name, game });
  }
  if ((mm = p.match(/^\/api\/themes\/(\d+)(\/.*)?$/))) {
    const themeId = Number(mm[1]), sub = mm[2] || '';
    const theme = q.theme.get(themeId);
    if (!theme) return json(res, 404, { error: 'Tema tidak ditemukan.' });
    if (sub === '' && m === 'PATCH') {
      const body = await readBody(req, 4096); const name = str(body.name, 60);
      if (!name) return json(res, 422, { error: 'Nama tema wajib diisi.' });
      q.renameTheme.run(name, themeId); return json(res, 200, { id: themeId, name });
    }
    if (sub === '' && m === 'DELETE') {
      if (q.themes.all().length <= 1) return json(res, 409, { error: 'Tema terakhir tidak bisa dihapus.' });
      q.delTheme.run(themeId); return json(res, 200, { ok: true });
    }
    if (sub === '/config' && m === 'GET') return json(res, 200, themeConfig(themeId));
    if (sub === '/config' && m === 'PUT') {
      const body = await readBody(req, 512 * 1024);
      const { config, errors } = GAMES[gameOf(theme.game)].clean(body.config);
      if (errors.length) return json(res, 422, { error: errors.join(' '), errors });
      saveVersion(themeId, JSON.stringify(config), str(body.note, 120));
      return json(res, 200, themeConfig(themeId));
    }
    if (sub === '/versions' && m === 'GET') return json(res, 200, q.versions.all(themeId, KEEP_VERSIONS));
    if ((mm = sub.match(/^\/versions\/(\d+)\/restore$/)) && m === 'POST') {
      const row = q.version.get(Number(mm[1]), themeId);
      if (!row) return json(res, 404, { error: 'Versi tidak ditemukan.' });
      saveVersion(themeId, row.data, `Dikembalikan dari versi #${row.id}`);
      return json(res, 200, themeConfig(themeId));
    }
    if (sub === '/links' && m === 'GET') return json(res, 200, q.links.all(themeId).map(l => { let extra = {}; try { extra = JSON.parse(l.extra || '{}') || {}; } catch {} return { ...l, extra, active: !!l.active, state: linkState(l) }; }));
    if (sub === '/links' && m === 'POST') {
      const body = await readBody(req, 4096);
      const label = str(body.label, 80);
      if (!label) return json(res, 422, { error: 'Isi nama perusahaan atau keterangan link.' });
      const token = crypto.randomBytes(9).toString('base64url');
      q.addLink.run(token, themeId, label, dateOrNull(body.expiresOn), now());
      return json(res, 200, { token });
    }
  }
  if ((mm = p.match(/^\/api\/links\/([A-Za-z0-9_-]{8,40})$/))) {
    const l = q.link.get(mm[1]);
    if (!l) return json(res, 404, { error: 'Link tidak ditemukan.' });
    if (m === 'PATCH') {
      const body = await readBody(req, 4096);
      const label = body.label !== undefined ? str(body.label, 80) : l.label;
      if (!label) return json(res, 422, { error: 'Keterangan link wajib diisi.' });
      q.updLink.run(label, body.active !== undefined ? (body.active ? 1 : 0) : l.active, body.expiresOn !== undefined ? dateOrNull(body.expiresOn) : l.expires_on, l.token);
      if (body.extra !== undefined) { // {"<game>": themeId | null}: other games this billboard link offers
        const own = q.theme.get(l.theme_id); let extra = {}; try { extra = JSON.parse(l.extra || '{}') || {}; } catch {}
        for (const [g, id] of Object.entries(body.extra || {})) {
          if (!GAMES[g] || g === own?.game) continue;
          if (!id) { delete extra[g]; continue; }
          const t = q.theme.get(Number(id));
          if (!t || t.game !== g) return json(res, 422, { error: 'Tema tidak cocok dengan game.' });
          extra[g] = t.id;
        }
        q.setExtra.run(JSON.stringify(extra), l.token);
      }
      return json(res, 200, { ok: true });
    }
    if (m === 'DELETE') { q.delLink.run(l.token); return json(res, 200, { ok: true }); }
  }

  // assets (shared by all themes)
  if (p === '/api/assets' && m === 'GET') {
    const used = referencedAssets();
    return json(res, 200, q.assets.all().map(a => ({ ...a, url: '/uploads/' + a.id, used: used.has(a.id) })));
  }
  if (p === '/api/assets' && m === 'POST') {
    const body = await readBody(req, Math.ceil(MAX_UPLOAD * 1.4) + 4096);
    const ext = MIMES[body.type];
    if (!ext) return json(res, 415, { error: 'Format file tidak didukung. Pakai PNG, JPG, WEBP, GIF, SVG, MP3, OGG, WAV, atau M4A.' });
    const data = Buffer.from(String(body.data || ''), 'base64');
    if (!data.length) return json(res, 400, { error: 'File kosong.' });
    if (data.length > MAX_UPLOAD) return json(res, 413, { error: 'File terlalu besar (maks 8 MB).' });
    const id = crypto.createHash('sha256').update(data).digest('hex').slice(0, 32) + '.' + ext;
    q.addAsset.run(id, str(body.name, 120) || id, body.type.replace('x-', ''), data.length, data, now());
    return json(res, 200, { id, url: '/uploads/' + id });
  }
  if ((mm = p.match(/^\/api\/assets\/([a-f0-9]{32}\.[a-z0-9]+)$/)) && m === 'DELETE') {
    if (referencedAssets().has(mm[1])) return json(res, 409, { error: 'File ini masih dipakai oleh salah satu tema.' });
    q.delAsset.run(mm[1]);
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'Tidak ditemukan.' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (BASE && url.pathname === BASE) { res.writeHead(301, { Location: BASE + '/' + url.search }); return res.end(); }
  if (BASE && url.pathname.startsWith(BASE + '/')) url.pathname = url.pathname.slice(BASE.length);
  try {
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/uploads/')) {
      const id = url.pathname.slice(9);
      const row = ASSET_RE.test(id) && q.asset.get(id);
      if (!row) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        'Content-Type': row.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
      });
      return res.end(Buffer.from(row.data));
    }
    const p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.normalize(path.join(PUB, p));
    if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Tidak ditemukan'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY' });
      if (path.extname(file) === '.html') data = data.toString('utf8').replace('<head>', `<head><script>window.CMS_BASE=${JSON.stringify(BASE)}</script>`);
      res.end(data);
    });
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { error: e.status === 413 ? 'File terlalu besar (maks 8 MB).' : e.status === 400 ? 'Data tidak valid.' : 'Terjadi kesalahan di server.' });
    if (!e.status) console.error(e);
  }
});
server.listen(PORT, () => console.log(`CMS Tangkap Segarnya! jalan di http://localhost:${PORT}${BASE}/  (game: ${GAME_URL})`));
