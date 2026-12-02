// ============================================================
//  RED SEGURA - Servidor multijugador
//  El servidor es el "árbitro": decide los roles, valida las
//  acciones y decide quién gana. Los navegadores solo dibujan.
// ============================================================
'use strict';
require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const MAP = require('./public/shared/map.js');
const ROBOT_COLORS = require('./public/shared/colors.js');
const QUIZ = require('./server/quiz.js');
const Scores = require('./server/scores.js');
const DB = require('./server/db.js');
const Auth = require('./server/auth.js');

// ---------------- Configuración ----------------
const PORT = process.env.PORT || 3000;
const TEST_MODE = process.argv.includes('--prueba'); // npm run prueba → permite jugar con 1 o 2 personas
const MIN_PLAYERS = TEST_MODE ? 1 : 3;
const MAX_PLAYERS = 6;
const TASKS_PER_PLAYER = 5;
const BOT_COUNT = 4; // Si juega una sola persona, se rellenan 4 bots.
const BOT_NAMES = ['ByteBot', 'CifraBot', 'NeónBot', 'PixelBot', 'NodoBot', 'ProxyBot'];
const BOT_CELL = 40;
const BOT_SPEED = MAP.SPEED * 0.72;

// Login del modo desarrollador (solo en modo prueba).
// Se puede cambiar con: DEV_USER=otro DEV_PASS=otra npm run prueba
const DEV_USER = String(process.env.DEV_USER || 'user').trim().toLowerCase();
const DEV_PASS = String(process.env.DEV_PASS || '1234');
const DEV_PASS_HASH = crypto.createHash('sha256').update(DEV_PASS).digest();
const DEV_MAX_ATTEMPTS = 5;
const DEV_LOCK_MS = 60 * 1000;

const USE_RANGE = 95;           // distancia para usar una estación
const INFECT_RANGE = 95;        // distancia para infectar
const REPORT_RANGE = 130;       // distancia para reportar
const PORT_RANGE = 70;          // distancia para usar un puerto abierto
const INFECT_COOLDOWN = 25000;  // ms entre infecciones
const FIRST_COOLDOWN = 15000;   // ms antes de la primera infección / después de reunión
const SABOTAGE_COOLDOWN = 35000;
const RANSOM_TIME = 45000;      // tiempo para detener el ransomware
const QUIZ_TIME = 20000;
const VOTE_TIME = 60000;
const RESULT_TIME = 6500;

const TASK_IDS = Object.keys(MAP.STATIONS);
const VARIANTS = 6; // estilos de robot (ver public/js/robots.js)
const COLORS = ROBOT_COLORS;
const BAD_WORDS = ['idiota', 'estupido', 'estúpido', 'tonto', 'tonta', 'mierda', 'puta', 'puto', 'marica', 'malparido', 'malparida', 'gonorrea', 'imbecil', 'imbécil', 'pendejo', 'pendeja', 'hijueputa', 'hp'];

// ---------------- Servidor web ----------------
const app = express();
app.use(express.json({ limit: '16kb' }));

// ---------------- Cuentas de Google (puntajes por cuenta) ----------------
const authAttempts = new Map(); // IP → { count, reset }
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 20;

function authAttemptAllowed(ip) {
  const now = Date.now();
  const key = String(ip || 'desconocida');
  const rec = authAttempts.get(key);
  if (!rec || now > rec.reset) {
    authAttempts.set(key, { count: 1, reset: now + AUTH_WINDOW_MS });
    return true;
  }
  rec.count++;
  if (authAttempts.size > 2000) {
    for (const [k, v] of authAttempts) if (now > v.reset) authAttempts.delete(k);
  }
  return rec.count <= AUTH_MAX_ATTEMPTS;
}

function cleanUsername(value) {
  const username = String(value || '').trim().toLowerCase();
  return /^[a-z0-9._-]{3,24}$/.test(username) ? username : null;
}

app.get('/api/auth/config', (req, res) => {
  res.json({ ok: true, enabled: Auth.enabled, clientId: Auth.enabled ? Auth.clientId : null });
});

app.post('/api/auth/google', async (req, res) => {
  if (!Auth.enabled) {
    return res.status(503).json({
      ok: false,
      error: 'El login con Google no está configurado. Define GOOGLE_CLIENT_ID en el archivo .env.',
    });
  }
  if (!authAttemptAllowed(req.ip)) {
    return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera unos minutos.' });
  }
  try {
    const profile = await Auth.verifyGoogleCredential(req.body && req.body.credential);
    const user = DB.upsertUser(profile);
    if (!user) throw new Error('No se pudo guardar la cuenta.');
    const token = await Auth.createSession(user);
    Auth.setSessionCookie(req, res, token);
    res.json({
      ok: true,
      user: Auth.publicUser(user),
      stats: DB.accountStats(user.id),
    });
  } catch (err) {
    console.warn('[auth] login rechazado: ' + err.message);
    res.status(401).json({ ok: false, error: 'No se pudo verificar la cuenta de Google.' });
  }
});

// ---------------- Google Authenticator (TOTP) ----------------
// Registro: genera un secreto, lo muestra como QR y espera el primer código.
app.post('/api/auth/totp/register', async (req, res) => {
  if (!authAttemptAllowed(req.ip)) {
    return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera unos minutos.' });
  }
  const username = cleanUsername(req.body && req.body.username);
  if (!username) {
    return res.status(400).json({
      ok: false,
      error: 'El usuario debe tener entre 3 y 24 caracteres: letras, números, punto, guion o guion bajo.',
    });
  }

  try {
    const secret = Auth.generateTotpSecret();
    const created = DB.createTotpUser({
      username,
      secret: Auth.encryptTotpSecret(secret),
      name: username,
    });
    if (created.error) return res.status(409).json({ ok: false, error: created.error });

    const otpauth = Auth.totpUri(username, secret);
    const qr = await QRCode.toDataURL(otpauth, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#111111', light: '#ffffff' },
    });
    res.json({ ok: true, username, secret, otpauth, qr });
  } catch (err) {
    console.error('[auth] no se pudo crear la cuenta TOTP: ' + err.message);
    res.status(500).json({ ok: false, error: 'No se pudo generar el código QR.' });
  }
});

// Confirmación inicial: valida el código del QR y abre la sesión.
app.post('/api/auth/totp/confirm', async (req, res) => {
  if (!authAttemptAllowed(req.ip)) {
    return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera unos minutos.' });
  }
  const username = cleanUsername(req.body && req.body.username);
  const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
  const user = username ? DB.findTotpUser(username) : null;
  if (!user) return res.status(401).json({ ok: false, error: 'Usuario o código incorrecto.' });
  if (user.totpConfirmed) {
    return res.status(409).json({ ok: false, error: 'Esa cuenta ya está activa. Inicia sesión con tu código.' });
  }

  try {
    const secret = Auth.decryptTotpSecret(user.totpSecret);
    if (!Auth.verifyTotp(secret, code)) {
      return res.status(401).json({ ok: false, error: 'Código incorrecto. Revisa la hora de tu teléfono e inténtalo otra vez.' });
    }
    DB.confirmTotpUser(user.id);
    const fresh = DB.userById(user.id);
    const token = await Auth.createSession(fresh);
    Auth.setSessionCookie(req, res, token);
    res.json({ ok: true, user: Auth.publicUser(fresh), stats: DB.accountStats(fresh.id) });
  } catch (err) {
    console.warn('[auth] confirmación TOTP rechazada: ' + err.message);
    res.status(401).json({ ok: false, error: 'No se pudo verificar el código.' });
  }
});

// Inicio de sesión normal con usuario + código de 6 dígitos.
app.post('/api/auth/totp/login', async (req, res) => {
  if (!authAttemptAllowed(req.ip)) {
    return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera unos minutos.' });
  }
  const username = cleanUsername(req.body && req.body.username);
  const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
  const user = username ? DB.findTotpUser(username) : null;
  if (!user || !user.totpConfirmed) {
    return res.status(401).json({ ok: false, error: 'Usuario o código incorrecto.' });
  }

  try {
    const secret = Auth.decryptTotpSecret(user.totpSecret);
    if (!Auth.verifyTotp(secret, code)) {
      return res.status(401).json({ ok: false, error: 'Usuario o código incorrecto.' });
    }
    DB.confirmTotpUser(user.id); // actualiza last_login
    const fresh = DB.userById(user.id);
    const token = await Auth.createSession(fresh);
    Auth.setSessionCookie(req, res, token);
    res.json({ ok: true, user: Auth.publicUser(fresh), stats: DB.accountStats(fresh.id) });
  } catch (err) {
    console.warn('[auth] login TOTP rechazado: ' + err.message);
    res.status(401).json({ ok: false, error: 'No se pudo verificar el código.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const user = await Auth.readSession(req);
    if (!user) return res.json({ ok: true, user: null, stats: null, history: [] });
    res.json({
      ok: true,
      user: Auth.publicUser(user),
      stats: DB.accountStats(user.id),
      history: DB.accountHistory(user.id, 5),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const user = await Auth.readSession(req);
    if (user) DB.bumpSessionVersion(user.id);
  } catch (_) { /* la cookie se borra igual */ }
  Auth.clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------------- API de puntajes (SQLite) ----------------
app.get('/api/leaderboard', (req, res) => {
  try {
    res.json({ ok: true, enabled: DB.enabled(), players: DB.leaderboard(req.query.limit || 10) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/players/:name', (req, res) => {
  try {
    const player = DB.playerStats(req.params.name);
    if (!player) return res.status(404).json({ ok: false, error: 'Jugador no encontrado.' });
    res.json({ ok: true, player });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/matches', (req, res) => {
  try {
    res.json({ ok: true, matches: DB.recentMatches(req.query.limit || 10) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, db: DB.info() });
});

app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map(); // código → sala

// ---------------- Utilidades ----------------
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function lanAddresses(port) {
  const list = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) list.push('http://' + n.address + ':' + port);
    }
  }
  return list;
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
  } while (rooms.has(code));
  return code;
}
function cleanName(name) {
  let n = String(name || '').replace(/[<>&"'`]/g, '').trim().slice(0, 14);
  return n || 'Jugador';
}
function cleanChat(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  for (const w of BAD_WORDS) {
    const re = new RegExp('\\b' + w + '\\b', 'gi');
    t = t.replace(re, '***');
  }
  return t;
}
function getCtx(socket) {
  const room = rooms.get(socket.data.room);
  if (!room) return {};
  return { room, p: room.players.get(socket.id) };
}
function playersArr(room) { return [...room.players.values()]; }
function publicPlayers(room) {
  return playersArr(room).map((p) => ({ id: p.id, name: p.name, color: p.color, variant: p.variant, alive: p.alive }));
}

// ---------------- Bots (relleno para jugar solo) ----------------
// Los bots son jugadores virtuales sin socket. Se mueven por el mapa y
// usan las mismas reglas que una persona: misiones, infecciones, reportes
// y votaciones. Sus puntajes no se guardan en SQLite.
function addBots(room, count) {
  const used = new Set(playersArr(room).map((p) => p.color));
  const order = room.colorOrder || COLORS;
  const names = new Set(playersArr(room).map((p) => p.name.toLowerCase()));
  for (let i = 0; i < count && room.players.size < MAX_PLAYERS; i++) {
    const freeName = BOT_NAMES.find((n) => !names.has(n.toLowerCase()));
    const name = freeName || ('Bot' + (i + 2));
    names.add(name.toLowerCase());
    const color = order.find((c) => !used.has(c.hex)) || COLORS[i % COLORS.length].hex;
    used.add(color);
    const id = 'bot-' + ((room.botSeq = (room.botSeq || 0) + 1));
    room.players.set(id, {
      id, name, color, variant: i % VARIANTS, x: MAP.SPAWN.x, y: MAP.SPAWN.y,
      floor: MAP.DEFAULT_FLOOR, alive: true, role: 'defender', tasks: [], lastChat: 0,
      userId: null, bot: true, holding: null,
      stats: { quizCorrect: 0, infections: 0, correctVotes: 0 },
      botState: { path: [], goal: null, mode: null, targetId: null, key: null, actAt: 0, nextThink: 0, lastTick: 0 },
    });
  }
}

const botGrids = new Map();

// Rejilla caminable del mapa para calcular rutas con BFS.
function botGrid(floorId) {
  if (botGrids.has(floorId)) return botGrids.get(floorId);
  const floor = MAP.getFloor(floorId);
  const cols = Math.ceil(floor.world.w / BOT_CELL);
  const rows = Math.ceil(floor.world.h / BOT_CELL);
  const cells = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * BOT_CELL + BOT_CELL / 2;
      const y = gy * BOT_CELL + BOT_CELL / 2;
      if (x < floor.world.w && y < floor.world.h && MAP.isWalkableOn(floorId, x, y)) {
        cells[gy * cols + gx] = 1;
      }
    }
  }
  const grid = { cols, rows, cells };
  botGrids.set(floorId, grid);
  return grid;
}

function botNearestCell(grid, x, y) {
  const cx = Math.max(0, Math.min(grid.cols - 1, Math.floor(x / BOT_CELL)));
  const cy = Math.max(0, Math.min(grid.rows - 1, Math.floor(y / BOT_CELL)));
  const walkable = (gx, gy) => gx >= 0 && gx < grid.cols && gy >= 0 && gy < grid.rows &&
    grid.cells[gy * grid.cols + gx] === 1;
  if (walkable(cx, cy)) return { gx: cx, gy: cy };
  for (let r = 1; r <= 14; r++) {
    let best = null, bestD = Infinity;
    for (let gy = cy - r; gy <= cy + r; gy++) {
      for (let gx = cx - r; gx <= cx + r; gx++) {
        if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== r) continue;
        if (!walkable(gx, gy)) continue;
        const px = gx * BOT_CELL + BOT_CELL / 2;
        const py = gy * BOT_CELL + BOT_CELL / 2;
        const d = Math.hypot(px - x, py - y);
        if (d < bestD) { bestD = d; best = { gx, gy }; }
      }
    }
    if (best) return best;
  }
  return null;
}

function botWalkLine(floorId, a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(d / 14));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!MAP.isWalkableOn(floorId, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
  }
  return true;
}

function botSmooth(floorId, pts) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !botWalkLine(floorId, pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

function botPath(floorId, from, to) {
  const grid = botGrid(floorId);
  const s = botNearestCell(grid, from.x, from.y);
  const g = botNearestCell(grid, to.x, to.y);
  if (!s || !g) return null;
  const cols = grid.cols;
  const total = cols * grid.rows;
  const start = s.gy * cols + s.gx;
  const goal = g.gy * cols + g.gx;
  const prev = new Int32Array(total).fill(-1);
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  queue[tail++] = start;
  seen[start] = 1;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (head < tail) {
    const cur = queue[head++];
    if (cur === goal) break;
    const gx = cur % cols;
    const gy = (cur - gx) / cols;
    for (const [dx, dy] of dirs) {
      const nx = gx + dx, ny = gy + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= grid.rows) continue;
      const ni = ny * cols + nx;
      if (seen[ni] || grid.cells[ni] !== 1) continue;
      seen[ni] = 1;
      prev[ni] = cur;
      queue[tail++] = ni;
    }
  }
  if (!seen[goal]) return null;
  const cellsPath = [];
  for (let cur = goal; cur !== -1; cur = prev[cur]) cellsPath.push(cur);
  cellsPath.reverse();
  const pts = [{ x: from.x, y: from.y }];
  for (const idx of cellsPath) {
    pts.push({
      x: (idx % cols) * BOT_CELL + BOT_CELL / 2,
      y: Math.floor(idx / cols) * BOT_CELL + BOT_CELL / 2,
    });
  }
  return botSmooth(floorId, pts);
}

function botClearGoal(bot) {
  const st = bot.botState;
  if (!st) return;
  st.path = [];
  st.goal = null;
  st.mode = null;
  st.targetId = null;
  st.key = null;
  st.actAt = 0;
}

function botGoTo(room, bot, x, y, mode, targetId) {
  const st = bot.botState;
  if (!st) return;
  const same = st.mode === mode && (st.targetId || null) === (targetId || null);
  const moved = !st.goal || Math.hypot(st.goal.x - x, st.goal.y - y) > 50;
  if (same && !moved && ((st.path && st.path.length) || st.actAt)) return;
  st.mode = mode;
  st.targetId = targetId || null;
  st.goal = { x, y };
  st.actAt = 0;
  const path = botPath(bot.floor, bot, { x, y });
  st.path = path && path.length ? path.slice(1) : [];
  if (!st.path.length) st.nextThink = Date.now() + 1200;
}

function botMove(bot, dt) {
  const st = bot.botState;
  if (!st || !st.path || !st.path.length) return;
  let remaining = BOT_SPEED * dt;
  while (remaining > 0 && st.path.length) {
    const pt = st.path[0];
    const dx = pt.x - bot.x, dy = pt.y - bot.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) { st.path.shift(); continue; }
    const step = Math.min(d, remaining);
    bot.x += (dx / d) * step;
    bot.y += (dy / d) * step;
    remaining -= step;
    if (step >= d - 0.001) st.path.shift();
  }
}

function botInfect(room, bot, target) {
  target.alive = false;
  if (bot.stats) bot.stats.infections++;
  releaseKey(room, target);
  room.bodies.push({
    id: ++room.bodyCounter, name: target.name, color: target.color, variant: target.variant,
    x: Math.round(target.x), y: Math.round(target.y), floor: target.floor,
  });
  io.to(room.code).emit('fx', { type: 'infect', x: target.x, y: target.y, floor: target.floor });
  bot.infectReadyAt = Date.now() + INFECT_COOLDOWN;
  io.to(target.id).emit('youWereInfected', {
    byName: bot.name, byColor: bot.color, byVariant: bot.variant,
    myVariant: target.variant, myColor: target.color,
  });
  checkWin(room);
}

function botWander(room, bot) {
  const st = bot.botState;
  if (!st || (st.mode === 'wander' && st.goal)) return;
  const r = MAP.ROOMS[Math.floor(Math.random() * MAP.ROOMS.length)];
  const x = r.x + 60 + Math.random() * Math.max(1, r.w - 120);
  const y = r.y + 60 + Math.random() * Math.max(1, r.h - 120);
  botGoTo(room, bot, x, y, 'wander');
}

function botArrive(room, bot, now) {
  const st = bot.botState;
  if (!st || !st.goal) return;
  const d = dist(bot, st.goal);
  if (st.mode === 'task') {
    if (d > 80) return;
    if (!st.actAt) { st.actAt = now + 900 + Math.random() * 1500; return; }
    if (now < st.actAt) return;
    const t = bot.tasks.find((q) => q.id === st.targetId && !q.done);
    if (t) {
      t.done = true;
      const stn = MAP.STATIONS[t.id];
      if (stn) io.to(room.code).emit('fx', { type: 'task', x: stn.x, y: stn.y, floor: bot.floor });
      checkWin(room);
    }
    botClearGoal(bot);
    return;
  }
  if (st.mode === 'ddos') {
    if (d > USE_RANGE + 40) return;
    if (room.sabotage && room.sabotage.type === 'ddos') clearSabotage(room, true);
    if (room.botDdosFixer === bot.id) room.botDdosFixer = null;
    botClearGoal(bot);
    return;
  }
  if (st.mode === 'key') {
    if (d > USE_RANGE + 20) return;
    const s = room.sabotage;
    const key = st.key;
    if (s && s.type === 'ransomware' && key && !s.keys[key]) {
      s.keys[key] = bot.id;
      bot.holding = key;
      st.key = null;
      io.to(room.code).emit('keysUpdate', sabotageInfo(room).keys);
      if (s.keys.A && s.keys.B && s.keys.A !== s.keys.B) clearSabotage(room, true);
    }
    botClearGoal(bot);
    return;
  }
  if (st.mode === 'wander' && d < 50) botClearGoal(bot);
}

function botThink(room, bot, now) {
  const st = bot.botState;
  if (!st) return;
  st.nextThink = now + 800 + Math.random() * 700;
  if (room.phase !== 'playing' || !bot.alive) return;

  // Un defensor que ve un cuerpo cercano lo reporta.
  if (bot.role !== 'malware' && room.bodies.length && Math.random() < 0.7) {
    const body = room.bodies.find((b) => b.floor === bot.floor && dist(bot, b) <= REPORT_RANGE);
    if (body) {
      startMeeting(room, { reason: 'report', caller: bot, body });
      return;
    }
  }

  // Sabotajes: ayudar a repararlos.
  if (room.sabotage) {
    if (room.sabotage.type === 'ddos' && bot.role !== 'malware') {
      if (!room.botDdosFixer || room.botDdosFixer === bot.id) {
        room.botDdosFixer = bot.id;
        botGoTo(room, bot, MAP.SPECIAL.ddos.x, MAP.SPECIAL.ddos.y, 'ddos');
      } else {
        botWander(room, bot);
      }
      return;
    }
    if (room.sabotage.type === 'ransomware' && bot.role !== 'malware') {
      const s = room.sabotage;
      const taken = (key) => playersArr(room).some((q) =>
        q !== bot && q.alive && q.bot && q.botState && q.botState.mode === 'key' && q.botState.key === key);
      let key = null;
      if (!s.keys.A && !taken('A')) key = 'A';
      else if (!s.keys.B && !taken('B')) key = 'B';
      if (key) {
        st.key = key;
        const pt = key === 'A' ? MAP.SPECIAL.keyA : MAP.SPECIAL.keyB;
        botGoTo(room, bot, pt.x, pt.y, 'key');
        return;
      }
    }
  } else if (room.botDdosFixer === bot.id) {
    room.botDdosFixer = null;
  }

  if (bot.role === 'malware') {
    // Ataque DDoS de vez en cuando (los bots no usan ransomware).
    if (!room.sabotage && now >= room.sabotageReadyAt && Math.random() < 0.18) {
      startSabotage(room, 'ddos');
    }
    const prey = playersArr(room)
      .filter((q) => q.alive && q.role !== 'malware' && q.floor === bot.floor)
      .sort((a, b) => dist(bot, a) - dist(bot, b))[0];
    if (!prey) { botWander(room, bot); return; }
    if (dist(bot, prey) <= INFECT_RANGE && now >= (bot.infectReadyAt || 0)) {
      botInfect(room, bot, prey);
      if (room.phase !== 'playing') return;
    }
    botGoTo(room, bot, prey.x, prey.y, 'hunt', prey.id);
    return;
  }

  const pending = bot.tasks.find((t) => !t.done);
  if (pending) {
    const stn = MAP.STATIONS[pending.id];
    if (stn) { botGoTo(room, bot, stn.x, stn.y, 'task', pending.id); return; }
  }
  botWander(room, bot);
}

function updateBots(room, now) {
  const bots = playersArr(room).filter((p) => p.bot);
  if (!bots.length) return;
  for (const bot of bots) {
    const st = bot.botState;
    if (!st) continue;
    const dt = st.lastTick ? Math.min(0.2, (now - st.lastTick) / 1000) : 0;
    st.lastTick = now;
    if (!bot.alive) continue;
    if (st.path && st.path.length) botMove(bot, dt);
    if (now >= st.nextThink) botThink(room, bot, now);
    if (room.phase !== 'playing') return;
    botArrive(room, bot, now);
    if (room.phase !== 'playing') return;
  }
}

// ---------------- Sala de espera ----------------
function lobbyInfo(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    testMode: TEST_MODE,
    players: playersArr(room).map((p) => ({ id: p.id, name: p.name, color: p.color, variant: p.variant })),
  };
}
function sendLobby(room) { io.to(room.code).emit('lobby', lobbyInfo(room)); }

function addPlayer(room, socket, name) {
  const used = new Set(playersArr(room).map((p) => p.color));
  const order = room.colorOrder || COLORS;
  const color = (order.find((c) => !used.has(c.hex)) || COLORS[0]).hex;
  let finalName = cleanName(name);
  const names = new Set(playersArr(room).map((p) => p.name.toLowerCase()));
  let i = 2;
  const base = finalName;
  while (names.has(finalName.toLowerCase())) finalName = base.slice(0, 12) + i++;
  const variant = Math.floor(Math.random() * VARIANTS);
  const account = socket.data.user;
  room.players.set(socket.id, {
    id: socket.id, name: finalName, color, variant, x: MAP.SPAWN.x, y: MAP.SPAWN.y,
    floor: MAP.DEFAULT_FLOOR, alive: true, role: 'defender', tasks: [], lastChat: 0,
    userId: account ? account.id : null,
    stats: { quizCorrect: 0, infections: 0, correctVotes: 0 },
  });
  socket.join(room.code);
  socket.data.room = room.code;
}

function leaveCurrent(socket) {
  const room = rooms.get(socket.data.room);
  socket.data.room = null;
  if (!room) return;
  const p = room.players.get(socket.id);
  socket.leave(room.code);
  if (!p) return;
  releaseKey(room, p);
  room.players.delete(socket.id);

  const humansLeft = playersArr(room).filter((q) => !q.bot);
  if (!humansLeft.length) {
    // Sin personas, la sala se cierra y los bots desaparecen con ella.
    clearRoomTimers(room);
    room.phase = 'ended';
    room.meeting = null;
    room.sabotage = null;
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === socket.id) room.hostId = humansLeft[0].id;

  if (room.phase === 'lobby' || room.phase === 'ended') {
    sendLobby(room);
    return;
  }
  io.to(room.code).emit('playerLeft', { id: p.id, name: p.name });
  if (room.meeting) {
    room.meeting.votes.delete(p.id);
    room.meeting.answers.delete(p.id);
  }
  if (!checkWin(room) && room.phase === 'meeting' && room.meeting) {
    if (room.meeting.stage === 'vote' && allVoted(room)) endMeeting(room);
  }
}

function clearRoomTimers(room) {
  if (room.meeting && room.meeting.timer) clearTimeout(room.meeting.timer);
  if (room.sabotage && room.sabotage.timer) clearTimeout(room.sabotage.timer);
  if (room.resultTimer) clearTimeout(room.resultTimer);
  room.resultTimer = null;
}

// ---------------- Inicio de partida ----------------
function startGame(room) {
  // Quitar bots de una partida anterior y decidir si hay que rellenar.
  for (const p of playersArr(room)) if (p.bot) room.players.delete(p.id);
  const humans = playersArr(room);
  if (!room.devMode) {
    if (humans.length === 1) addBots(room, BOT_COUNT);
    else if (humans.length < MIN_PLAYERS) return false;
  }

  const list = shuffle(playersArr(room));
  let nMal = list.length >= 8 ? 2 : (list.length >= 2 ? 1 : 0);
  if (room.devRole === 'malware') nMal = Math.max(1, nMal);
  if (room.devRole === 'defender') nMal = 0;
  list.forEach((p, i) => { p.role = i < nMal ? 'malware' : 'defender'; });

  const now = Date.now();
  playersArr(room).forEach((p, i, all) => {
    const a = (i / all.length) * Math.PI * 2;
    p.x = MAP.SPAWN.x + Math.cos(a) * 80;
    p.y = MAP.SPAWN.y + Math.sin(a) * 45;
    p.floor = MAP.DEFAULT_FLOOR;
    if (room.devFloor && MAP.FLOORS[room.devFloor]) {
      const sp = MAP.FLOORS[room.devFloor].spawn;
      p.floor = room.devFloor; p.x = sp.x; p.y = sp.y;
    }
    p.alive = true;
    p.tasks = shuffle(TASK_IDS.slice()).slice(0, TASKS_PER_PLAYER).map((id) => ({ id, done: false }));
    p.emergencyUsed = false;
    p.infectReadyAt = now + FIRST_COOLDOWN;
    p.lastMove = now;
    p.moveBudget = 0;
    p.holding = null;
    p.portReadyAt = 0;
    p.stats = { quizCorrect: 0, infections: 0, correctVotes: 0 };
    if (p.bot) {
      p.botState = { path: [], goal: null, mode: null, targetId: null, key: null, actAt: 0, nextThink: 0, lastTick: 0 };
    }
  });

  room.phase = 'playing';
  room.startedAt = now;
  room.scoreSaved = false;
  room.bodies = [];
  room.bodyCounter = 0;
  room.sabotage = null;
  room.sabotageReadyAt = now + 20000;
  room.meeting = null;
  room.malwareTotal = nMal;
  room.botDdosFixer = null;
  // Con bots la partida es válida aunque solo haya una persona.
  const hasBots = playersArr(room).some((p) => p.bot);
  room.small = humans.length < 3 && !hasBots; // solo partidas de prueba sin bots

  const pub = playersArr(room).map((q) => ({ id: q.id, name: q.name, color: q.color, variant: q.variant }));
  for (const p of playersArr(room)) {
    if (p.bot) continue; // los bots no tienen navegador
    io.to(p.id).emit('gameStart', {
      role: p.role,
      fellowMalware: p.role === 'malware' ? playersArr(room).filter((q) => q.role === 'malware' && q.id !== p.id).map((q) => q.id) : [],
      tasks: p.tasks.map((t) => t.id),
      players: pub,
      x: p.x, y: p.y, floor: p.floor,
      malwareCount: nMal,
      devMode: !!room.devMode,
    });
  }
  return true;
}

// ---------------- Progreso y victoria ----------------
function taskProgress(room) {
  let total = 0, done = 0;
  for (const p of room.players.values()) {
    if (p.role === 'malware') continue; // las tareas del malware son falsas
    total += p.tasks.length;
    done += p.tasks.filter((t) => t.done).length;
  }
  return { total, done };
}

function checkWin(room) {
  if (room.phase === 'lobby' || room.phase === 'ended') return true;
  if (room.devMode) return false; // en pruebas no queremos que la partida termine sola
  const ps = playersArr(room);
  const malAlive = ps.filter((p) => p.alive && p.role === 'malware').length;
  const defAlive = ps.filter((p) => p.alive && p.role !== 'malware').length;
  const prog = taskProgress(room);

  if (room.malwareTotal > 0 && malAlive === 0)
    return endGame(room, 'defenders', '¡El malware fue expulsado de la red!');
  if (prog.total > 0 && prog.done >= prog.total)
    return endGame(room, 'defenders', '¡Completaron todas las tareas de seguridad!');
  if (room.small ? defAlive === 0 : malAlive >= defAlive)
    return endGame(room, 'malware', 'El malware infectó a casi todos: ya no hay suficientes defensores.');
  return false;
}

function endGame(room, winner, reason) {
  clearRoomTimers(room);
  room.phase = 'ended';
  room.meeting = null;
  room.sabotage = null;
  const scores = saveMatchScores(room, winner, reason);
  io.to(room.code).emit('gameOver', {
    winner, reason,
    roles: playersArr(room).map((p) => ({ name: p.name, color: p.color, variant: p.variant, role: p.role, alive: p.alive })),
    scores,
    hostId: room.hostId,
  });
  return true;
}

// Calcula y guarda los puntajes al terminar. Las salas de prueba no se guardan.
function saveMatchScores(room, winner, reason) {
  // devMode: entradas directas del modo desarrollador.
  // room.small: partidas de 1–2 personas sin bots, solo posibles con `npm run prueba`.
  if (room.devMode || room.small || room.scoreSaved) return null;
  const all = playersArr(room);
  const humans = all.filter((p) => !p.bot);
  if (!humans.length) return null;
  room.scoreSaved = true;
  const toRow = (p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    variant: p.variant,
    userId: p.userId || null,
    role: p.role,
    alive: p.alive,
    tasksDone: p.role === 'malware' ? 0 : p.tasks.filter((t) => t.done).length,
    quizCorrect: p.stats ? p.stats.quizCorrect : 0,
    infections: p.stats ? p.stats.infections : 0,
    correctVotes: p.stats ? p.stats.correctVotes : 0,
  });

  // La pantalla final muestra a todos (incluidos los bots), pero en SQLite
  // solo se guardan las personas: los bots no ensucian el ranking.
  const display = Scores.scoreMatch({ winner, players: all.map(toRow) });
  const forSave = Scores.scoreMatch({ winner, players: humans.map(toRow) });

  const saved = DB.saveMatch({
    roomCode: room.code,
    winner,
    reason,
    durationSeconds: room.startedAt ? (Date.now() - room.startedAt) / 1000 : 0,
    scores: forSave,
  });

  return {
    saved: saved.saved,
    matchId: saved.matchId || null,
    error: saved.error || null,
    players: display,
    savedPlayers: humans.length,
  };
}

// ---------------- Sabotajes ----------------
function sabotageInfo(room) {
  const s = room.sabotage;
  if (!s) return null;
  return {
    type: s.type,
    remaining: s.endsAt ? Math.max(0, s.endsAt - Date.now()) : null,
    keys: { A: !!s.keys.A, B: !!s.keys.B },
  };
}
function releaseKey(room, p) {
  if (!room.sabotage || !p.holding) { p.holding = null; return; }
  const k = p.holding;
  if (room.sabotage.keys[k] === p.id) room.sabotage.keys[k] = null;
  p.holding = null;
  io.to(room.code).emit('keysUpdate', sabotageInfo(room).keys);
}
function clearSabotage(room, fixed) {
  const s = room.sabotage;
  if (!s) return;
  if (s.timer) clearTimeout(s.timer);
  for (const p of room.players.values()) {
    p.holding = null;
    if (p.bot && p.botState && (p.botState.mode === 'key' || p.botState.mode === 'ddos')) {
      botClearGoal(p);
    }
  }
  room.sabotage = null;
  room.botDdosFixer = null;
  room.sabotageReadyAt = Date.now() + SABOTAGE_COOLDOWN;
  io.to(room.code).emit('sabotageEnd', { type: s.type, fixed });
}
function startSabotage(room, type) {
  if (room.sabotage || (type !== 'ddos' && type !== 'ransomware')) return false;
  const s = { type, endsAt: null, keys: { A: null, B: null }, timer: null };
  if (type === 'ransomware') {
    s.endsAt = Date.now() + RANSOM_TIME;
    s.timer = setTimeout(() => {
      if (room.sabotage === s && room.phase === 'playing')
        endGame(room, 'malware', 'El ransomware cifró todos los archivos de la red y nadie lo detuvo a tiempo.');
    }, RANSOM_TIME);
  }
  room.sabotage = s;
  io.to(room.code).emit('sabotageStart', sabotageInfo(room));
  return true;
}
function devTeleport(socket, room, p, floorId) {
  const floor = MAP.FLOORS[floorId];
  if (!floor || !floor.spawn) return;
  releaseKey(room, p);
  p.floor = floorId;
  p.x = floor.spawn.x;
  p.y = floor.spawn.y;
  p.lastMove = Date.now();
  p.moveBudget = 0;
  socket.emit('teleport', { x: p.x, y: p.y, floor: p.floor });
}

// ---------------- Reuniones ----------------
function aliveIds(room) { return playersArr(room).filter((p) => p.alive).map((p) => p.id); }
function allVoted(room) { return aliveIds(room).every((id) => room.meeting.votes.has(id)); }

function scheduleBotMeeting(room) {
  const m = room.meeting;
  if (!m) return;
  for (const b of playersArr(room)) {
    if (!b.bot || !b.alive) continue;
    setTimeout(() => {
      if (room.meeting !== m || room.phase !== 'meeting' || m.stage !== 'quiz') return;
      if (m.answers.has(b.id)) return;
      const ok = Math.random() < 0.55;
      m.answers.set(b.id, ok);
      if (ok && b.stats) b.stats.quizCorrect++;
      if (aliveIds(room).every((id) => m.answers.has(id))) {
        setTimeout(() => startVoting(room), 1200);
      }
    }, 1000 + Math.random() * 3500);
  }
}

function startMeeting(room, info) {
  clearSabotage(room, false);
  room.phase = 'meeting';
  room.botDdosFixer = null;
  const q = QUIZ[Math.floor(Math.random() * QUIZ.length)];
  room.meeting = {
    reason: info.reason,
    question: q,
    answers: new Map(), // id → true/false
    votes: new Map(),   // id → objetivo o 'skip'
    stage: 'quiz',
    timer: null,
  };
  room.bodies = [];
  for (const p of room.players.values()) p.holding = null;
  io.to(room.code).emit('meetingStart', {
    reason: info.reason,
    callerName: info.caller.name,
    callerColor: info.caller.color,
    callerVariant: info.caller.variant,
    bodyName: info.body ? info.body.name : null,
    bodyColor: info.body ? info.body.color : null,
    bodyVariant: info.body ? info.body.variant : 0,
    question: { text: q.q, options: q.options },
    duration: QUIZ_TIME,
    players: publicPlayers(room),
  });
  room.meeting.timer = setTimeout(() => startVoting(room), QUIZ_TIME);
  scheduleBotMeeting(room);
}

function scheduleBotVotes(room) {
  const m = room.meeting;
  if (!m) return;
  for (const b of playersArr(room)) {
    if (!b.bot || !b.alive) continue;
    setTimeout(() => {
      if (room.meeting !== m || room.phase !== 'meeting' || m.stage !== 'vote') return;
      if (m.votes.has(b.id)) return;
      const others = playersArr(room).filter((q) => q.alive && q.id !== b.id);
      let target = 'skip';
      if (b.role === 'malware') {
        const defs = others.filter((q) => q.role !== 'malware');
        if (defs.length && Math.random() < 0.75) target = defs[Math.floor(Math.random() * defs.length)].id;
      } else if (others.length && Math.random() < 0.35) {
        target = others[Math.floor(Math.random() * others.length)].id;
      }
      m.votes.set(b.id, target);
      io.to(room.code).emit('voted', { voterId: b.id });
      if (allVoted(room)) endMeeting(room);
    }, 1200 + Math.random() * 4500);
  }
}

function startVoting(room) {
  const m = room.meeting;
  if (!m || m.stage !== 'quiz') return;
  clearTimeout(m.timer);
  m.stage = 'vote';
  const stars = [...m.answers.entries()].filter(([, ok]) => ok).map(([id]) => id);
  io.to(room.code).emit('votingStart', { duration: VOTE_TIME, stars });
  m.timer = setTimeout(() => endMeeting(room), VOTE_TIME);
  scheduleBotVotes(room);
}

function endMeeting(room) {
  const m = room.meeting;
  if (!m || m.stage !== 'vote') return;
  clearTimeout(m.timer);
  m.stage = 'done';

  // Contar votos (voto doble para quien acertó la pregunta)
  const tally = new Map();
  const voters = new Map();
  for (const [voterId, target] of m.votes) {
    if (!room.players.has(voterId)) continue;
    const w = m.answers.get(voterId) ? 2 : 1;
    tally.set(target, (tally.get(target) || 0) + w);
    if (!voters.has(target)) voters.set(target, []);
    voters.get(target).push(voterId);
  }
  let best = null, bestVotes = 0, tie = false;
  for (const [target, v] of tally) {
    if (v > bestVotes) { best = target; bestVotes = v; tie = false; }
    else if (v === bestVotes) tie = true;
  }

  let ejected = null;
  let outcome = 'none';
  if (bestVotes === 0) outcome = 'novotes';
  else if (tie) outcome = 'tie';
  else if (best === 'skip') outcome = 'skip';
  else {
    const t = room.players.get(best);
    if (t) {
      t.alive = false;
      ejected = { id: t.id, name: t.name, color: t.color, variant: t.variant, wasMalware: t.role === 'malware' };
      outcome = 'ejected';
      // Puntos extra para quienes votaron bien y expulsaron a un malware
      if (t.role === 'malware') {
        for (const voterId of voters.get(best) || []) {
          const voter = room.players.get(voterId);
          if (voter && voter.stats) voter.stats.correctVotes++;
        }
      }
    }
  }
  const malLeft = playersArr(room).filter((p) => p.alive && p.role === 'malware').length;
  io.to(room.code).emit('meetingEnd', {
    outcome, ejected, malwareLeft: malLeft,
    tally: [...tally.entries()].map(([target, votes]) => ({ target, votes, voters: voters.get(target) || [] })),
  });

  room.phase = 'result';
  room.resultTimer = setTimeout(() => {
    room.resultTimer = null;
    room.meeting = null;
    if (checkWin(room)) return;
    // Volver a jugar: todos regresan a Recepción
    room.phase = 'playing';
    const now = Date.now();
    playersArr(room).forEach((p, i, all) => {
      if (p.alive) {
        const a = (i / all.length) * Math.PI * 2;
        p.x = MAP.SPAWN.x + Math.cos(a) * 80;
        p.y = MAP.SPAWN.y + Math.sin(a) * 45;
        p.floor = MAP.DEFAULT_FLOOR;
      }
      p.lastMove = now;
      p.moveBudget = 0;
      p.infectReadyAt = now + FIRST_COOLDOWN;
      if (p.bot && p.botState) {
        p.botState.path = [];
        p.botState.goal = null;
        p.botState.mode = null;
        p.botState.targetId = null;
        p.botState.key = null;
        p.botState.actAt = 0;
        p.botState.nextThink = 0;
      }
      io.to(p.id).emit('resume', { x: p.x, y: p.y, floor: p.floor, alive: p.alive });
    });
    room.sabotageReadyAt = now + 20000;
    room.botDdosFixer = null;
  }, RESULT_TIME);
}

// ---------------- Conexiones ----------------
// La cookie de sesión se valida antes de aceptar la conexión, así el
// servidor sabe a qué cuenta pertenece cada jugador sin confiar en el cliente.
io.use(async (socket, next) => {
  try {
    socket.data.user = await Auth.readSessionFromCookie(socket.handshake.headers.cookie);
  } catch (_) {
    socket.data.user = null;
  }
  next();
});

io.on('connection', (socket) => {
  socket.data.room = null;
  socket.emit('config', {
    testMode: TEST_MODE,
    dev: TEST_MODE,
    googleLogin: Auth.enabled,
    account: socket.data.user ? Auth.publicUser(socket.data.user) : null,
    desktop: process.env.RS_DESKTOP === '1',
    lan: process.env.RS_DESKTOP === '1'
      ? lanAddresses(server.address() ? server.address().port : PORT)
      : [],
  });

  socket.on('createRoom', (data, ack) => {
    if (typeof ack !== 'function') return;
    leaveCurrent(socket);
    const code = makeCode();
    const room = {
      code, hostId: socket.id, players: new Map(), phase: 'lobby', bodies: [], sabotage: null, meeting: null,
      colorOrder: shuffle(COLORS.slice()), // orden de colores nuevo en cada sala
    };
    rooms.set(code, room);
    addPlayer(room, socket, data && data.name);
    ack({ ok: true, code, id: socket.id });
    sendLobby(room);
  });

  socket.on('joinRoom', (data, ack) => {
    if (typeof ack !== 'function') return;
    const code = String((data && data.code) || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return ack({ ok: false, error: 'No existe una sala con ese código.' });
    if (room.phase !== 'lobby' && room.phase !== 'ended') return ack({ ok: false, error: 'La partida ya empezó. Espera a que termine.' });
    if (room.players.size >= MAX_PLAYERS) return ack({ ok: false, error: 'La sala está llena (máximo ' + MAX_PLAYERS + ').' });
    leaveCurrent(socket);
    addPlayer(room, socket, data && data.name);
    ack({ ok: true, code, id: socket.id });
    sendLobby(room);
  });

  socket.on('leaveRoom', () => leaveCurrent(socket));

  // En la sala de espera cada jugador puede cambiar el estilo de su robot
  socket.on('setVariant', (v) => {
    const { room, p } = getCtx(socket);
    if (!p || (room.phase !== 'lobby' && room.phase !== 'ended')) return;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n >= VARIANTS) return;
    p.variant = n;
    sendLobby(room);
  });

  socket.on('startGame', () => {
    const { room } = getCtx(socket);
    if (!room || room.hostId !== socket.id) return;
    if (room.phase !== 'lobby' && room.phase !== 'ended') return;
    const humans = playersArr(room).filter((p) => !p.bot).length;
    if (humans < MIN_PLAYERS && humans !== 1) {
      socket.emit('toast', 'Se necesitan al menos ' + MIN_PLAYERS + ' jugadores, o puedes jugar solo con bots.');
      return;
    }
    if (startGame(room) === false) {
      socket.emit('toast', 'Se necesitan al menos ' + MIN_PLAYERS + ' jugadores.');
    }
  });

  socket.on('backToLobby', () => {
    const { room } = getCtx(socket);
    if (!room || room.hostId !== socket.id || room.phase !== 'ended') return;
    room.phase = 'lobby';
    room.botDdosFixer = null;
    for (const p of playersArr(room)) if (p.bot) room.players.delete(p.id);
    sendLobby(room);
  });

  // ---------------- Modo desarrollador ----------------
  // La sesión se valida en el servidor: sin login no se puede entrar ni usar herramientas.
  socket.on('devLogin', (data, ack) => {
    const done = typeof ack === 'function' ? ack : () => {};
    if (!TEST_MODE) return done({ ok: false, error: 'El modo desarrollador solo está activo con npm run prueba.' });

    const auth = socket.data.devAuth || (socket.data.devAuth = { tries: 0, blockedUntil: 0 });
    const now = Date.now();
    if (auth.blockedUntil > now) {
      const secs = Math.ceil((auth.blockedUntil - now) / 1000);
      return done({ ok: false, error: 'Demasiados intentos. Espera ' + secs + ' s.' });
    }

    const user = String((data && data.user) || '').trim().toLowerCase();
    const pass = String((data && data.pass) || '');
    const given = crypto.createHash('sha256').update(pass).digest();
    const okUser = user === DEV_USER;
    const okPass = crypto.timingSafeEqual(given, DEV_PASS_HASH);

    if (okUser && okPass) {
      socket.data.dev = true;
      auth.tries = 0;
      auth.blockedUntil = 0;
      console.log('[dev] sesión de desarrollador autorizada (' + socket.id + ')');
      return done({ ok: true, user: DEV_USER });
    }

    auth.tries++;
    if (auth.tries >= DEV_MAX_ATTEMPTS) {
      auth.tries = 0;
      auth.blockedUntil = now + DEV_LOCK_MS;
      return done({ ok: false, error: 'Demasiados intentos. Espera 1 minuto.' });
    }
    done({ ok: false, error: 'Usuario o contraseña incorrectos. Intentos restantes: ' + (DEV_MAX_ATTEMPTS - auth.tries) + '.' });
  });

  socket.on('devLogout', () => {
    socket.data.dev = false;
    socket.emit('devAuth', { ok: false, loggedOut: true });
  });

  // Entra directamente a la partida, sin pasar por la sala de espera.
  socket.on('devEnter', (data, ack) => {
    const done = typeof ack === 'function' ? ack : () => {};
    if (!TEST_MODE) return done({ ok: false, error: 'El modo desarrollador solo está activo con npm run prueba.' });
    if (!socket.data.dev) return done({ ok: false, error: 'Inicia sesión de desarrollador para usar las verificaciones.' });
    leaveCurrent(socket);
    const code = makeCode();
    const d = data || {};
    const room = {
      code, hostId: socket.id, players: new Map(), phase: 'lobby', bodies: [], sabotage: null, meeting: null,
      colorOrder: shuffle(COLORS.slice()),
      devMode: true,
      devRole: d.role === 'malware' ? 'malware' : 'defender',
      devFloor: d.floor === MAP.RACKS_FLOOR.id ? MAP.RACKS_FLOOR.id : null,
    };
    rooms.set(code, room);
    addPlayer(room, socket, d.name || 'Dev');
    startGame(room);
    const p = room.players.get(socket.id);
    if (d.sabotage === 'ddos' || d.sabotage === 'ransomware') startSabotage(room, d.sabotage);
    if (d.allTasks) p.tasks.forEach((t) => { t.done = true; });
    done({ ok: true, code, id: socket.id });
  });

  // Herramientas de prueba dentro de la partida
  socket.on('devAction', (action) => {
    if (!TEST_MODE || !socket.data.dev) return;
    const { room, p } = getCtx(socket);
    if (!room || !p || !room.devMode || room.phase !== 'playing') return;
    if (action === 'ddos' || action === 'ransomware') { startSabotage(room, action); return; }
    if (action === 'clearSabotage') { clearSabotage(room, true); return; }
    if (action === 'racks' || action === 'sector') { devTeleport(socket, room, p, action === 'racks' ? MAP.RACKS_FLOOR.id : MAP.DEFAULT_FLOOR); return; }
    if (action === 'allTasks') { p.tasks.forEach((t) => { t.done = true; }); return; }
  });

  // Movimiento: el servidor revisa que nadie se mueva demasiado rápido ni atraviese paredes
  socket.on('move', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !d) return;
    const x = Number(d.x), y = Number(d.y);
    if (!isFinite(x) || !isFinite(y)) return;
    const now = Date.now();
    const dt = Math.min(1, (now - p.lastMove) / 1000);
    p.lastMove = now;
    p.moveBudget = Math.min(p.moveBudget + MAP.SPEED * 1.5 * dt, MAP.SPEED * 0.7);
    const dd = Math.hypot(x - p.x, y - p.y);
    const floor = MAP.getFloor(p.floor);
    const okWall = p.alive
      ? MAP.isWalkableOn(p.floor, x, y)
      : (x >= 0 && y >= 0 && x <= floor.world.w && y <= floor.world.h);
    if (dd > p.moveBudget + 12 || !okWall) {
      socket.emit('teleport', { x: p.x, y: p.y, floor: p.floor });
      return;
    }
    p.moveBudget -= dd;
    p.x = x; p.y = y;
    if (p.holding && room.sabotage) {
      const k = MAP.SPECIAL[p.holding === 'A' ? 'keyA' : 'keyB'];
      if (dist(p, k) > USE_RANGE + 20) releaseKey(room, p);
    }
  });

  socket.on('completeTask', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !d) return;
    const t = p.tasks.find((q) => q.id === d.taskId && !q.done);
    const st = MAP.STATIONS[d.taskId];
    if (p.floor !== MAP.DEFAULT_FLOOR || !t || !st || dist(p, st) > USE_RANGE + 40) return;
    t.done = true;
    io.to(room.code).emit('fx', { type: 'task', x: st.x, y: st.y, floor: p.floor });
    checkWin(room);
  });

  socket.on('infect', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive || p.role !== 'malware' || !d) return;
    if (Date.now() < p.infectReadyAt) return;
    const t = room.players.get(d.targetId);
    if (!t || !t.alive || t.floor !== p.floor || t.role === 'malware' || dist(p, t) > INFECT_RANGE) return;
    t.alive = false;
    if (p.stats) p.stats.infections++;
    releaseKey(room, t);
    room.bodies.push({ id: ++room.bodyCounter, name: t.name, color: t.color, variant: t.variant, x: Math.round(t.x), y: Math.round(t.y), floor: t.floor });
    io.to(room.code).emit('fx', { type: 'infect', x: t.x, y: t.y, floor: t.floor });
    p.infectReadyAt = Date.now() + INFECT_COOLDOWN;
    io.to(t.id).emit('youWereInfected', { byName: p.name, byColor: p.color, byVariant: p.variant, myVariant: t.variant, myColor: t.color });
    checkWin(room);
  });

  socket.on('report', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive || !d) return;
    const body = room.bodies.find((b) => b.id === d.bodyId);
    if (!body || body.floor !== p.floor || dist(p, body) > REPORT_RANGE) return;
    startMeeting(room, { reason: 'report', caller: p, body });
  });

  socket.on('emergency', () => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive || p.emergencyUsed) return;
    if (room.sabotage) return socket.emit('toast', '¡No puedes llamar a reunión durante un ataque!');
    if (p.floor !== MAP.DEFAULT_FLOOR || dist(p, MAP.SPECIAL.emergency) > USE_RANGE + 30) return;
    p.emergencyUsed = true;
    startMeeting(room, { reason: 'emergency', caller: p });
  });

  socket.on('sabotage', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive || p.role !== 'malware' || !d) return;
    if (room.sabotage || Date.now() < room.sabotageReadyAt) return;
    startSabotage(room, d.type);
  });

  socket.on('fixDdos', () => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive) return;
    if (!room.sabotage || room.sabotage.type !== 'ddos') return;
    if (p.floor !== MAP.DEFAULT_FLOOR || dist(p, MAP.SPECIAL.ddos) > USE_RANGE + 40) return;
    clearSabotage(room, true);
  });

  socket.on('holdKey', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !d) return;
    const s = room.sabotage;
    if (!s || s.type !== 'ransomware') return;
    const key = d.key === 'B' ? 'B' : 'A';
    if (d.holding) {
      if (!p.alive || p.holding) return;
      if (p.floor !== MAP.DEFAULT_FLOOR || dist(p, MAP.SPECIAL[key === 'A' ? 'keyA' : 'keyB']) > USE_RANGE + 20) return;
      if (s.keys[key]) return;
      s.keys[key] = p.id;
      p.holding = key;
      io.to(room.code).emit('keysUpdate', { A: !!s.keys.A, B: !!s.keys.B });
      if (s.keys.A && s.keys.B && s.keys.A !== s.keys.B) clearSabotage(room, true);
    } else {
      releaseKey(room, p);
    }
  });

  socket.on('usePort', () => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing' || !p.alive || p.role !== 'malware' || p.floor !== MAP.DEFAULT_FLOOR) return;
    if (Date.now() < p.portReadyAt) return;
    const i = MAP.PORTS.findIndex((pt) => dist(p, pt) <= PORT_RANGE);
    if (i < 0) return;
    const next = MAP.PORTS[(i + 1) % MAP.PORTS.length];
    io.to(room.code).emit('fx', { type: 'port', x: MAP.PORTS[i].x, y: MAP.PORTS[i].y, floor: p.floor });
    io.to(room.code).emit('fx', { type: 'port', x: next.x, y: next.y, floor: p.floor });
    p.x = next.x; p.y = next.y;
    p.moveBudget = 0;
    p.portReadyAt = Date.now() + 1200;
    socket.emit('teleport', { x: p.x, y: p.y, floor: p.floor });
  });

  socket.on('useElevator', () => {
    const { room, p } = getCtx(socket);
    if (!p || room.phase !== 'playing') return;
    const floor = MAP.getFloor(p.floor);
    const portal = floor.portal;
    if (!portal || dist(p, portal) > MAP.PORTAL_RANGE) return;
    releaseKey(room, p);
    p.floor = portal.destination.floor;
    p.x = portal.destination.x;
    p.y = portal.destination.y;
    p.lastMove = Date.now();
    p.moveBudget = 0;
    socket.emit('teleport', { x: p.x, y: p.y, floor: p.floor });
  });

  socket.on('quizAnswer', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || !room.meeting || room.meeting.stage !== 'quiz' || !p.alive || !d) return;
    const m = room.meeting;
    if (m.answers.has(p.id)) return;
    const ok = Number(d.index) === m.question.correct;
    m.answers.set(p.id, ok);
    if (ok && p.stats) p.stats.quizCorrect++;
    socket.emit('quizResult', { correct: ok, correctIndex: m.question.correct, explanation: m.question.explanation });
    if (aliveIds(room).every((id) => m.answers.has(id))) setTimeout(() => startVoting(room), 2500);
  });

  socket.on('vote', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || !room.meeting || room.meeting.stage !== 'vote' || !p.alive || !d) return;
    const m = room.meeting;
    if (m.votes.has(p.id)) return;
    const target = d.target === 'skip' ? 'skip' : d.target;
    if (target !== 'skip') {
      const t = room.players.get(target);
      if (!t || !t.alive) return;
    }
    m.votes.set(p.id, target);
    io.to(room.code).emit('voted', { voterId: p.id });
    if (allVoted(room)) endMeeting(room);
  });

  socket.on('chat', (d) => {
    const { room, p } = getCtx(socket);
    if (!p || !d) return;
    if (room.phase === 'playing') return; // solo se habla en reuniones y en la sala de espera
    const now = Date.now();
    if (now - p.lastChat < 900) return;
    p.lastChat = now;
    const text = cleanChat(d.text);
    if (!text) return;
    const msg = { name: p.name, color: p.color, text, ghost: !p.alive && room.phase !== 'lobby' && room.phase !== 'ended' };
    if (msg.ghost) {
      // Los fantasmas solo hablan entre fantasmas
      for (const q of room.players.values()) if (!q.alive) io.to(q.id).emit('chat', msg);
    } else {
      io.to(room.code).emit('chat', msg);
    }
  });

  socket.on('disconnect', () => leaveCurrent(socket));
});

// ---------------- Envío del estado (15 veces por segundo) ----------------
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.phase !== 'playing') continue;
    updateBots(room, now);
    if (room.phase !== 'playing') continue;
    const ps = playersArr(room);
    const prog = taskProgress(room);
    const sab = sabotageInfo(room);
    for (const p of ps) {
      if (p.bot) continue; // los bots no reciben estado
      // Los vivos NO reciben la posición de los fantasmas (así no se pueden "espiar")
      const visible = ps
        .filter((q) => q.floor === p.floor && (q.alive || !p.alive))
        .map((q) => ({ id: q.id, x: Math.round(q.x), y: Math.round(q.y), alive: q.alive }));
      io.to(p.id).emit('state', {
        players: visible,
        bodies: room.bodies.filter((body) => body.floor === p.floor),
        progress: prog.total ? prog.done / prog.total : 0,
        sabotage: sab,
        me: {
          alive: p.alive,
          floor: p.floor,
          tasks: p.tasks,
          infectIn: Math.max(0, (p.infectReadyAt || 0) - now),
          sabotageIn: p.role === 'malware' ? Math.max(0, room.sabotageReadyAt - now) : 0,
          emergencyUsed: !!p.emergencyUsed,
        },
      });
    }
  }
}, 66);

function printBanner(port) {
  const cyan = '\x1b[96m';
  const green = '\x1b[92m';
  const magenta = '\x1b[95m';
  const reset = '\x1b[0m';
  const line = magenta + '================================================' + reset;

  console.log('');
  console.log(cyan + '  ____  _____  ____    ____  _____  ____  _   _ ____    _    ' + reset);
  console.log(cyan + ' |  _ \\|  ___|/ ___|  / ___|| ____|/ ___|| | | |  _ \\  / \\   ' + reset);
  console.log(cyan + ' | |_) | |_  | |  _   \\___ \\|  _| | |  _ | | | | |_) |/ _ \\  ' + reset);
  console.log(cyan + ' |  _ <|  _| | |_| |   ___) | |___| |_| || |_| |  _ </ ___ \\ ' + reset);
  console.log(cyan + ' |_| \\_\\_|    \\____|  |____/|_____|\\____| \\___/|_| \\_\\_/   \\_\\' + reset);
  console.log(green + '                    RED SEGURA' + reset);
  console.log(line);
  console.log(magenta + '  SERVIDOR NEÓN ACTIVADO' + reset);
  console.log(green + '  En este computador:  http://localhost:' + port + reset);
  const lan = lanAddresses(port);
  for (const url of lan) console.log(cyan + '  En la misma red:     ' + url + reset);
  if (!lan.length) console.log(cyan + '  Red LAN:             no disponible' + reset);
  if (TEST_MODE) {
    console.log(magenta + '  MODO PRUEBA: se puede iniciar con 1 jugador' + reset);
    console.log(magenta + '  DEV LOGIN: usuario "' + DEV_USER + '" · contraseña configurable con DEV_PASS' + reset);
  }
  const dbInfo = DB.info();
  console.log(magenta + '  PUNTAJES: ' + (dbInfo.enabled ? 'SQLite → ' + dbInfo.file : 'desactivados') + reset);
  console.log(magenta + '  GOOGLE LOGIN: ' + (Auth.enabled ? 'activo (puntajes por cuenta)' : 'sin configurar · define GOOGLE_CLIENT_ID en .env') + reset);
  console.log(line);
}

/** Arranca el servidor y resuelve con el puerto real (0 = puerto libre). */
function start(port = PORT) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, () => {
      server.removeListener('error', onError);
      const actual = server.address().port;
      printBanner(actual);
      resolve(actual);
    });
  });
}

module.exports = { app, server, io, start, PORT };

if (require.main === module) {
  start().catch((err) => {
    console.error('No se pudo iniciar Red Segura: ' + err.message);
    process.exit(1);
  });
}
