// ============================================================
//  RED SEGURA - Autenticación con Google
//  El navegador obtiene un token de Google Identity Services y
//  el servidor lo verifica contra las claves públicas de Google.
//  La sesión viaja en una cookie HttpOnly firmada por nosotros.
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createRemoteJWKSet, jwtVerify, SignJWT } = require('jose');
const DB = require('./db.js');

const CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const ENABLED = CLIENT_ID.length > 0;
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS_URL = process.env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs';

const SESSION_COOKIE = 'rs_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 días

// Las claves se guardan junto a la base de datos para que las sesiones y las
// cuentas de Authenticator sobrevivan a un reinicio. En producción pueden
// fijarse con SESSION_SECRET y TOTP_KEY (mínimo 16 caracteres).
function loadKey(envValue, fileName) {
  const fromEnv = String(envValue || '').trim();
  if (fromEnv.length >= 16) return Buffer.from(fromEnv);

  const file = path.join(path.dirname(DB.DB_FILE), fileName);
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return Buffer.from(saved);
  } catch (_) { /* todavía no existe */ }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, generated, { mode: 0o600 });
  } catch (err) {
    console.warn('[auth] no se pudo guardar ' + fileName + ': ' + err.message);
  }
  return Buffer.from(generated);
}

const SECRET = loadKey(process.env.SESSION_SECRET, '.session-secret');
// Clave independiente para cifrar los secretos TOTP en SQLite.
const TOTP_KEY = crypto.createHash('sha256')
  .update(Buffer.concat([Buffer.from('red-segura-totp:'), loadKey(process.env.TOTP_KEY, '.totp-key')]))
  .digest();
const JWKS = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL), {
  cacheMaxAge: 60 * 60 * 1000,
  cooldownDuration: 30 * 1000,
});

// ---------------- TOTP (Google Authenticator) ----------------
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_PERIOD = 30;
const TOTP_DIGITS = 6;

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secretBuffer, counter) {
  const msg = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  msg.writeUInt32BE(high >>> 0, 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const digest = crypto.createHmac('sha1', secretBuffer).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(TOTP_DIGITS, '0');
}

function totpAt(secret, counter) {
  return hotp(base32Decode(secret), counter);
}

function safeEqualText(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** Genera un secreto Base32 compatible con Google Authenticator. */
function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

/** Comprueba un código de 6 dígitos con una ventana de ±1 periodo. */
function verifyTotp(secret, code, window = 1) {
  const token = String(code || '').replace(/\D/g, '');
  if (token.length !== TOTP_DIGITS) return false;
  const counter = Math.floor(Date.now() / 1000 / TOTP_PERIOD);
  for (let offset = -window; offset <= window; offset++) {
    if (counter + offset < 0) continue;
    if (safeEqualText(totpAt(secret, counter + offset), token)) return true;
  }
  return false;
}

function totpUri(username, secret, issuer = 'Red Segura') {
  const label = encodeURIComponent(issuer + ':' + username);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD),
  });
  return 'otpauth://totp/' + label + '?' + params.toString();
}

/** Cifra el secreto TOTP antes de guardarlo en SQLite. */
function encryptTotpSecret(secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TOTP_KEY, iv);
  const data = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.');
}

function decryptTotpSecret(payload) {
  const parts = String(payload || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Secreto TOTP inválido.');
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const data = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', TOTP_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function parseCookie(header, name) {
  const raw = String(header || '');
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(at + 1).trim());
    } catch (_) {
      return part.slice(at + 1).trim();
    }
  }
  return null;
}

/** Convierte el usuario de la base a un objeto seguro para el navegador. */
function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    picture: user.picture,
    method: user.method || 'google',
    username: user.username || null,
    createdAt: user.createdAt,
    lastLogin: user.lastLogin,
  };
}

/**
 * Verifica un ID token de Google Identity Services.
 * @param {string} credential token JWT entregado por Google
 * @returns {Promise<{googleSub:string,email:string,name:string,picture:string|null}>}
 */
async function verifyGoogleCredential(credential) {
  if (!ENABLED) {
    throw new Error('Falta configurar GOOGLE_CLIENT_ID en el archivo .env.');
  }
  const token = String(credential || '').trim();
  if (!token || token.length > 8192) throw new Error('Token de Google inválido.');

  const { payload } = await jwtVerify(token, JWKS, {
    issuer: GOOGLE_ISSUERS,
    audience: CLIENT_ID,
    clockTolerance: 30,
  });

  if (!payload.sub) throw new Error('El token no identifica una cuenta.');
  if (!payload.email) throw new Error('La cuenta de Google no tiene correo.');
  if (payload.email_verified === false || payload.email_verified === 'false') {
    throw new Error('El correo de Google no está verificado.');
  }

  return {
    googleSub: String(payload.sub),
    email: String(payload.email).toLowerCase(),
    name: String(payload.name || payload.email.split('@')[0]).slice(0, 80),
    picture: payload.picture ? String(payload.picture) : null,
  };
}

async function createSession(user) {
  const id = Number(user && user.id);
  const version = Number(user && user.sessionVersion) || 0;
  return new SignJWT({ uid: id, sv: version })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(SESSION_MAX_AGE + 's')
    .sign(SECRET);
}

async function sessionPayload(token) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, SECRET, { algorithms: ['HS256'] });
    const id = Number(payload.uid);
    if (!Number.isInteger(id) || id <= 0) return null;
    return { id, version: Number(payload.sv) || 0 };
  } catch (_) {
    return null;
  }
}

/** Devuelve el usuario de la sesión leyendo la cabecera Cookie. */
async function readSessionFromCookie(cookieHeader) {
  const payload = await sessionPayload(parseCookie(cookieHeader, SESSION_COOKIE));
  if (!payload) return null;
  const user = DB.userById(payload.id);
  if (!user) return null;
  // Cerrar sesión incrementa la versión: los tokens anteriores dejan de valer.
  if (Number(user.sessionVersion) !== payload.version) return null;
  return user;
}

function readSession(req) {
  return readSessionFromCookie(req.headers.cookie);
}

function cookieIsSecure(req) {
  if (String(process.env.COOKIE_SECURE || '') === '1') return true;
  if (!req) return false;
  return req.secure === true || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function setSessionCookie(req, res, token) {
  const bits = [
    SESSION_COOKIE + '=' + encodeURIComponent(token),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + SESSION_MAX_AGE,
  ];
  if (cookieIsSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

module.exports = {
  enabled: ENABLED,
  clientId: CLIENT_ID,
  cookieName: SESSION_COOKIE,
  publicUser,
  verifyGoogleCredential,
  createSession,
  readSession,
  readSessionFromCookie,
  setSessionCookie,
  clearSessionCookie,
  generateTotpSecret,
  verifyTotp,
  totpAt,
  totpUri,
  encryptTotpSecret,
  decryptTotpSecret,
};
