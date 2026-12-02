// ============================================================
//  RED SEGURA - Persistencia de puntajes en SQLite
//  Un archivo .db local, sin servidor externo. Se puede abrir
//  con cualquier cliente SQL (DB Browser, DBeaver, sqlite3...).
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');

const DB_FILE = process.env.DB_FILE
  ? path.resolve(process.env.DB_FILE)
  : path.join(__dirname, '..', 'datos', 'red-segura.db');
const DISABLED = process.env.DB_DISABLED === '1';

let _db = null;
let _error = null;
let _lastSave = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub     TEXT NOT NULL UNIQUE,
  method         TEXT NOT NULL DEFAULT 'google',
  username       TEXT,
  email          TEXT,
  name           TEXT NOT NULL,
  picture        TEXT,
  totp_secret    TEXT,
  totp_confirmed INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  last_login     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  name_key       TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  games          INTEGER NOT NULL DEFAULT 0,
  wins           INTEGER NOT NULL DEFAULT 0,
  total_points   INTEGER NOT NULL DEFAULT 0,
  best_points    INTEGER NOT NULL DEFAULT 0,
  tasks_done     INTEGER NOT NULL DEFAULT 0,
  first_seen     TEXT NOT NULL,
  last_seen      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code         TEXT,
  winner            TEXT NOT NULL,
  reason            TEXT,
  players_count     INTEGER NOT NULL,
  duration_seconds  INTEGER,
  played_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_players (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id      INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name_key      TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL,
  alive         INTEGER NOT NULL DEFAULT 0,
  tasks_done    INTEGER NOT NULL DEFAULT 0,
  quiz_correct  INTEGER NOT NULL DEFAULT 0,
  infections    INTEGER NOT NULL DEFAULT 0,
  correct_votes INTEGER NOT NULL DEFAULT 0,
  points        INTEGER NOT NULL DEFAULT 0,
  win           INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_players_points ON players(total_points DESC);
CREATE INDEX IF NOT EXISTS idx_matches_date ON matches(played_at DESC);
CREATE INDEX IF NOT EXISTS idx_match_players_name ON match_players(name_key);
CREATE INDEX IF NOT EXISTS idx_match_players_match ON match_players(match_id);
`;

function nameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 40);
}

// Las cuentas usan una clave estable e independiente del nombre del robot.
function accountKey(userId) {
  return 'user:' + Number(userId);
}

// Agrega columnas nuevas a bases de datos creadas con versiones anteriores.
function migrate(db) {
  const columns = (table) => db.prepare('PRAGMA table_info(' + table + ')').all().map((c) => c.name);
  if (!columns('users').includes('session_version')) {
    db.exec('ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns('users').includes('method')) {
    db.exec("ALTER TABLE users ADD COLUMN method TEXT NOT NULL DEFAULT 'google'");
  }
  if (!columns('users').includes('username')) {
    db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  }
  if (!columns('users').includes('totp_secret')) {
    db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');
  }
  if (!columns('users').includes('totp_confirmed')) {
    db.exec('ALTER TABLE users ADD COLUMN totp_confirmed INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns('players').includes('user_id')) {
    db.exec('ALTER TABLE players ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  }
  if (!columns('match_players').includes('user_id')) {
    db.exec('ALTER TABLE match_players ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_players_user ON players(user_id);
    CREATE INDEX IF NOT EXISTS idx_match_players_user ON match_players(user_id);
  `);
}

function open() {
  if (DISABLED) {
    _error = 'Base de datos desactivada con DB_DISABLED=1.';
    return null;
  }
  if (_db) return _db;

  let Database;
  try {
    Database = require('better-sqlite3');
  } catch (err) {
    _error = 'Falta el paquete better-sqlite3. Ejecuta: npm install';
    console.warn('[puntajes] ' + _error);
    return null;
  }

  try {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    _db = new Database(DB_FILE);
    _db.pragma('journal_mode = WAL');
    _db.pragma('foreign_keys = ON');
    _db.exec(SCHEMA);
    migrate(_db);
    _error = null;
    console.log('[puntajes] SQLite listo: ' + DB_FILE);
  } catch (err) {
    _error = err.message;
    _db = null;
    console.warn('[puntajes] no se pudo abrir la base de datos: ' + err.message);
  }
  return _db;
}

function enabled() {
  return !!open();
}

function file() {
  return DB_FILE;
}

function error() {
  return _error;
}

/**
 * Guarda una partida completa y actualiza el acumulado de cada robot.
 * @returns {{saved:boolean, matchId:number|null, error?:string}}
 */
function saveMatch({ roomCode, winner, reason, durationSeconds, scores }) {
  const db = open();
  if (!db) return { saved: false, matchId: null, error: _error || 'Base de datos no disponible.' };

  const playedAt = new Date().toISOString();
  const rows = Array.isArray(scores) ? scores : [];
  const insertMatch = db.prepare(`
    INSERT INTO matches (room_code, winner, reason, players_count, duration_seconds, played_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertPlayer = db.prepare(`
    INSERT INTO match_players
      (match_id, user_id, name_key, name, role, alive, tasks_done, quiz_correct,
       infections, correct_votes, points, win)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const upsertPlayer = db.prepare(`
    INSERT INTO players
      (name_key, name, user_id, games, wins, total_points, best_points, tasks_done, first_seen, last_seen)
    VALUES
      (@key, @name, @userId, 1, @win, @points, @points, @tasks, @now, @now)
    ON CONFLICT(name_key) DO UPDATE SET
      name = @name,
      user_id = COALESCE(excluded.user_id, user_id),
      games = games + 1,
      wins = wins + @win,
      total_points = total_points + @points,
      best_points = MAX(best_points, @points),
      tasks_done = tasks_done + @tasks,
      last_seen = @now
  `);

  const transaction = db.transaction(() => {
    const info = insertMatch.run(
      roomCode || null,
      winner,
      reason || '',
      rows.length,
      Math.max(0, Math.round(Number(durationSeconds) || 0)),
      playedAt
    );
    const matchId = Number(info.lastInsertRowid);

    for (const s of rows) {
      const userId = Number(s.userId) > 0 ? Number(s.userId) : null;
      const key = userId ? accountKey(userId) : nameKey(s.name);
      insertPlayer.run(
        matchId, userId, key, s.name, s.role || 'defender',
        s.alive ? 1 : 0, Number(s.tasksDone) || 0, Number(s.quizCorrect) || 0,
        Number(s.infections) || 0, Number(s.correctVotes) || 0,
        Number(s.points) || 0, s.win ? 1 : 0
      );
      upsertPlayer.run({
        key,
        name: s.name,
        userId,
        win: s.win ? 1 : 0,
        points: Number(s.points) || 0,
        tasks: Number(s.tasksDone) || 0,
        now: playedAt,
      });
    }

    return matchId;
  });

  try {
    const matchId = transaction();
    _lastSave = playedAt;
    return { saved: true, matchId };
  } catch (err) {
    console.error('[puntajes] no se pudo guardar la partida: ' + err.message);
    return { saved: false, matchId: null, error: err.message };
  }
}

function leaderboard(limit = 10) {
  const db = open();
  if (!db) return [];
  const n = Math.min(50, Math.max(1, Number(limit) || 10));
  return db.prepare(`
    SELECT
      name,
      games,
      wins,
      total_points AS points,
      best_points AS best,
      tasks_done AS tasks,
      last_seen AS lastSeen
    FROM players
    ORDER BY total_points DESC, wins DESC, games ASC, name COLLATE NOCASE ASC
    LIMIT ?
  `).all(n);
}

function playerStats(name) {
  const db = open();
  if (!db) return null;
  const key = nameKey(name);
  const player = db.prepare(`
    SELECT
      name, games, wins,
      total_points AS points,
      best_points AS best,
      tasks_done AS tasks,
      first_seen AS firstSeen,
      last_seen AS lastSeen
    FROM players
    WHERE name_key = ?
  `).get(key);
  if (!player) return null;

  const history = db.prepare(`
    SELECT
      m.id,
      m.played_at AS playedAt,
      m.winner,
      m.players_count AS playersCount,
      m.duration_seconds AS duration,
      mp.role,
      mp.alive,
      mp.tasks_done AS tasksDone,
      mp.points,
      mp.win
    FROM match_players mp
    JOIN matches m ON m.id = mp.match_id
    WHERE mp.name_key = ?
    ORDER BY m.id DESC
    LIMIT 10
  `).all(key).map((r) => ({ ...r, alive: !!r.alive, win: !!r.win }));

  return { ...player, history };
}

function upsertUser({ googleSub, email, name, picture }) {
  const db = open();
  if (!db) return null;
  const now = new Date().toISOString();
  const sub = String(googleSub || '').trim();
  if (!sub) return null;
  const display = String(name || (email || '').split('@')[0] || 'Jugador').slice(0, 80);

  const existing = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(sub);
  if (existing) {
    db.prepare(`
      UPDATE users
      SET email = ?, name = ?, picture = ?, last_login = ?, method = 'google'
      WHERE id = ?
    `).run(email || null, display, picture || null, now, existing.id);
    return userById(existing.id);
  }

  const info = db.prepare(`
    INSERT INTO users (google_sub, method, email, name, picture, created_at, last_login)
    VALUES (?, 'google', ?, ?, ?, ?, ?)
  `).run(sub, email || null, display, picture || null, now, now);
  return userById(Number(info.lastInsertRowid));
}

/**
 * Crea (o reinicia) una cuenta pendiente de Google Authenticator.
 * El secreto llega ya cifrado desde server/auth.js.
 */
function createTotpUser({ username, secret, name }) {
  const db = open();
  if (!db) return { error: 'Base de datos no disponible.' };
  const key = String(username || '').trim().toLowerCase();
  if (!key) return { error: 'Usuario inválido.' };
  const now = new Date().toISOString();
  const display = String(name || key).slice(0, 80);

  const existing = db.prepare('SELECT id, totp_confirmed FROM users WHERE username = ?').get(key);
  if (existing) {
    if (existing.totp_confirmed) {
      return { error: 'Ese usuario ya tiene una cuenta con Authenticator.' };
    }
    db.prepare(`
      UPDATE users
      SET totp_secret = ?, method = 'totp', name = ?, last_login = ?
      WHERE id = ?
    `).run(secret, display, now, existing.id);
    return { user: userById(existing.id) };
  }

  const info = db.prepare(`
    INSERT INTO users
      (google_sub, method, username, name, totp_secret, totp_confirmed, created_at, last_login)
    VALUES (?, 'totp', ?, ?, ?, 0, ?, ?)
  `).run('totp:' + key, key, display, secret, now, now);
  return { user: userById(Number(info.lastInsertRowid)) };
}

function findTotpUser(username) {
  const db = open();
  if (!db) return null;
  const key = String(username || '').trim().toLowerCase();
  if (!key) return null;
  return db.prepare(`
    SELECT
      id,
      google_sub AS googleSub,
      method,
      username,
      email,
      name,
      picture,
      totp_secret AS totpSecret,
      totp_confirmed AS totpConfirmed,
      session_version AS sessionVersion,
      created_at AS createdAt,
      last_login AS lastLogin
    FROM users
    WHERE username = ?
  `).get(key) || null;
}

function confirmTotpUser(id) {
  const db = open();
  if (!db) return false;
  const now = new Date().toISOString();
  const info = db.prepare(`
    UPDATE users
    SET totp_confirmed = 1, last_login = ?
    WHERE id = ?
  `).run(now, Number(id));
  return info.changes > 0;
}

function userById(id) {
  const db = open();
  if (!db) return null;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  const row = db.prepare(`
    SELECT
      id,
      google_sub AS googleSub,
      method,
      username,
      email,
      name,
      picture,
      totp_secret AS totpSecret,
      totp_confirmed AS totpConfirmed,
      session_version AS sessionVersion,
      created_at AS createdAt,
      last_login AS lastLogin
    FROM users
    WHERE id = ?
  `).get(n);
  return row || null;
}

function bumpSessionVersion(userId) {
  const db = open();
  if (!db) return false;
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return false;
  const info = db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(n);
  return info.changes > 0;
}

function accountStats(userId) {
  const db = open();
  if (!db) return null;
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return null;
  return db.prepare(`
    SELECT
      name, games, wins,
      total_points AS points,
      best_points AS best,
      tasks_done AS tasks,
      first_seen AS firstSeen,
      last_seen AS lastSeen
    FROM players
    WHERE user_id = ?
  `).get(n) || null;
}

function accountHistory(userId, limit = 10) {
  const db = open();
  if (!db) return [];
  const n = Number(userId);
  if (!Number.isInteger(n) || n <= 0) return [];
  const max = Math.min(50, Math.max(1, Number(limit) || 10));
  return db.prepare(`
    SELECT
      m.id,
      m.played_at AS playedAt,
      m.winner,
      m.players_count AS playersCount,
      m.duration_seconds AS duration,
      mp.role,
      mp.alive,
      mp.tasks_done AS tasksDone,
      mp.points,
      mp.win
    FROM match_players mp
    JOIN matches m ON m.id = mp.match_id
    WHERE mp.user_id = ?
    ORDER BY m.id DESC
    LIMIT ?
  `).all(n, max).map((r) => ({ ...r, alive: !!r.alive, win: !!r.win }));
}

function recentMatches(limit = 10) {
  const db = open();
  if (!db) return [];
  const n = Math.min(50, Math.max(1, Number(limit) || 10));
  return db.prepare(`
    SELECT
      id,
      room_code AS roomCode,
      winner,
      reason,
      players_count AS playersCount,
      duration_seconds AS duration,
      played_at AS playedAt
    FROM matches
    ORDER BY id DESC
    LIMIT ?
  `).all(n);
}

function info() {
  const db = open();
  if (!db) return { enabled: false, file: DB_FILE, error: _error };
  const players = db.prepare('SELECT COUNT(*) AS n FROM players').get().n;
  const matches = db.prepare('SELECT COUNT(*) AS n FROM matches').get().n;
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  return { enabled: true, file: DB_FILE, players, matches, users, lastSave: _lastSave };
}

function close() {
  if (_db) {
    try { _db.close(); } catch (_) { /* ignorar */ }
    _db = null;
  }
}

module.exports = {
  DB_FILE,
  nameKey,
  accountKey,
  enabled,
  file,
  error,
  saveMatch,
  leaderboard,
  playerStats,
  recentMatches,
  upsertUser,
  createTotpUser,
  findTotpUser,
  confirmTotpUser,
  userById,
  bumpSessionVersion,
  accountStats,
  accountHistory,
  info,
  close,
};
