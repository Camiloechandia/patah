// Copia de seguridad de la base: data/respaldos/patah-AAAA-MM-DD.db (guarda los últimos 30 días).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(raiz, 'data');
const dir = path.join(dataDir, 'respaldos');
fs.mkdirSync(dir, { recursive: true });
const destino = path.join(dir, `patah-${new Date().toISOString().slice(0, 10)}.db`);
fs.rmSync(destino, { force: true });
const db = new DatabaseSync(path.join(dataDir, 'patah.db'));
db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
db.close();
const viejos = fs.readdirSync(dir).filter((f) => /^patah-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -30);
for (const f of viejos) fs.rmSync(path.join(dir, f));
console.log(`Respaldo listo: ${destino}`);
