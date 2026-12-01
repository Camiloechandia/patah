// Ingreso de coordinadores: contraseñas con scrypt y sesiones en cookie httpOnly.
import crypto from 'node:crypto';

const SESSION_DAYS = 30;
const COOKIE = 'patah_sesion';

export function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(plain, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(plain, stored) {
  const [alg, s, h] = String(stored).split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const expected = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(String(plain), Buffer.from(s, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, got);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createAuth(db, { secureCookies }) {
  const findSession = db.prepare(`
    SELECT u.id, u.nombre, u.email, u.rol, u.ciudad_id, u.parroquia_id
    FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.token = ? AND s.expira > datetime('now') AND u.activo = 1`);
  const parroquiasDeCiudad = db.prepare('SELECT id FROM parroquias WHERE ciudad_id = ?');

  function cookie(res, token, maxAgeSec) {
    const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (secureCookies) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare(`INSERT INTO sesiones (token, usuario_id, expira) VALUES (?, ?, datetime('now', ?))`)
      .run(token, userId, `+${SESSION_DAYS} days`);
    cookie(res, token, SESSION_DAYS * 86400);
  }

  function endSession(req, res) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) db.prepare('DELETE FROM sesiones WHERE token = ?').run(token);
    cookie(res, '', 0);
  }

  // Qué parroquias puede ver un usuario. null = todas (administrador).
  function scopeOf(user) {
    if (user.rol === 'admin') return null;
    if (user.rol === 'ciudad') return parroquiasDeCiudad.all(user.ciudad_id).map((r) => r.id);
    return [user.parroquia_id];
  }

  function attachUser(req, _res, next) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const user = token ? findSession.get(token) : null;
    if (user) {
      req.user = { ...user };
      req.scope = scopeOf(req.user);
    }
    next();
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Debes iniciar sesión' });
    next();
  }

  function requireAdmin(req, res, next) {
    if (req.user?.rol !== 'admin') return res.status(403).json({ error: 'Solo el administrador puede hacer esto' });
    next();
  }

  return { startSession, endSession, attachUser, requireUser, requireAdmin, scopeOf };
}

// Intentos de ingreso por IP, para frenar a quien intente adivinar contraseñas.
export function loginLimiter({ max = 8, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    list.push(now);
    hits.set(key, list);
    next();
  };
}
