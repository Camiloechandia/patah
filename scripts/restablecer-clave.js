// Restablece la contraseña de un coordinador cuando la olvidó (se corre en el servidor o en el PC donde está la base).
// Uso: node scripts/restablecer-clave.js                       → lista los usuarios
//      node scripts/restablecer-clave.js correo@x.co [clave]   → pone esa clave (o una temporal al azar) y cierra sus sesiones
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(path.join(process.env.DATA_DIR || path.join(raiz, 'data'), 'patah.db'));
const [email, clave] = process.argv.slice(2);
if (!email) {
  for (const u of db.prepare('SELECT nombre, email, rol, activo FROM usuarios ORDER BY id').all()) console.log(`${u.email}  ·  ${u.nombre}  ·  ${u.rol}${u.activo ? '' : ' (inactivo)'}`);
  process.exit(0);
}
const u = db.prepare('SELECT id, nombre FROM usuarios WHERE lower(email) = lower(?)').get(email);
if (!u) { console.error(`No hay un usuario con el correo ${email}`); process.exit(1); }
const nueva = clave || crypto.randomBytes(6).toString('base64url');
if (nueva.length < 8 && clave) { console.error('La clave debe tener al menos 8 caracteres'); process.exit(1); }
db.prepare('UPDATE usuarios SET pass_hash = ? WHERE id = ?').run(hashPassword(nueva), u.id);
db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(u.id);
console.log(`Listo. ${u.nombre} ya puede entrar con: ${nueva}`);
console.log('Cámbiala después en "Mi cuenta".');
