// Limpieza de datos que llegan de formularios y Excel.

export const sinTildes = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const clave = (s) => sinTildes(s).toLowerCase().replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
export const limpiar = (s, max = 200) => String(s ?? '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);
export function nombrePropio(s) {
  return limpiar(s, 80)
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && PARTICULAS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function telefono(v) {
  if (v === null || v === undefined || v === '') return '';
  let s = typeof v === 'number' ? String(Math.round(v)) : limpiar(v, 60);
  if (/no tiene/i.test(s)) return '';
  // "3133254355 o 3044423900" → el primero
  s = s.split(/\s+o\s+|\/|,/)[0];
  let d = s.replace(/[^\d+]/g, '');
  if (d.startsWith('+57')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
  return d.replace(/\+/g, '');
}

export function documento(v) {
  if (v === null || v === undefined || v === '') return '';
  const s = typeof v === 'number' ? String(Math.round(v)) : limpiar(v, 40);
  return s.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

export function tipoDocumento(v) {
  const k = clave(v).replace(/ /g, '');
  if (!k) return '';
  if (k.startsWith('ti') || k.includes('tarjeta')) return 'TI';
  if (k.startsWith('cc') || k.includes('cedula')) return 'CC';
  if (k.startsWith('ce') || k.includes('extranjer')) return 'CE';
  if (k.startsWith('pa') || k.includes('pasaporte')) return 'PA';
  if (k.startsWith('rc') || k.includes('registro')) return 'RC';
  return limpiar(v, 10).toUpperCase();
}

export function fecha(v) {
  if (!v) return '';
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  const s = limpiar(v, 20);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

export function edadEn(fechaNac, ref = new Date()) {
  if (!fechaNac) return null;
  const [y, m, d] = fechaNac.split('-').map(Number);
  let e = ref.getUTCFullYear() - y;
  if (ref.getUTCMonth() + 1 < m || (ref.getUTCMonth() + 1 === m && ref.getUTCDate() < d)) e--;
  return e;
}

const NEGATIVOS = new Set(['', 'no', 'nada', 'a nada', 'ninguno', 'ninguna', 'n a', 'na', 'a nothing', 'nothing', 'no tengo', 'ningun', 'ningunos', 'nadacetamol']);
export function textoSalud(v) {
  const s = limpiar(v, 300);
  const k = clave(s);
  if (NEGATIVOS.has(k) || /^no (consumo|tomo|soy)/.test(k)) return '';
  return s;
}

export function siNo(v) {
  const k = clave(v);
  if (k.startsWith('si')) return 1;
  if (k.startsWith('no')) return 0;
  return null;
}

export function ciudadResidencia(v) {
  const s = nombrePropio(v);
  if (/^since(lejo)?\b/i.test(s)) return 'Sincelejo';
  return s;
}

// "Danna Lucia Rodriguez Pizarro" → nombres "Danna Lucia", apellidos "Rodriguez Pizarro"
export function partirNombreCompleto(v) {
  const w = nombrePropio(v).split(' ').filter(Boolean);
  if (w.length <= 1) return { nombres: w.join(' '), apellidos: '' };
  if (w.length === 2) return { nombres: w[0], apellidos: w[1] };
  if (w.length === 3) return { nombres: w[0], apellidos: w.slice(1).join(' ') };
  return { nombres: w.slice(0, 2).join(' '), apellidos: w.slice(2).join(' ') };
}

// Sugerencia de sexo según el primer nombre (solo para ayudar; el coordinador la revisa).
const NOMBRES_F = new Set(['isabel', 'belen', 'raquel', 'ruth', 'abigail', 'carmen', 'pilar', 'luz', 'mercedes', 'dolores', 'consuelo', 'rocio', 'soledad',
  'ines', 'beatriz', 'esther', 'judith', 'miriam', 'noemi', 'nohemi', 'yasmin', 'jazmin', 'sharith', 'ingrid', 'lizeth', 'yuliet', 'maribel', 'marisol',
  'astrid', 'karen', 'evelyn', 'madison', 'allison', 'sury', 'shagira', 'melannye', 'fairuz', 'hanny', 'nicole', 'michelle', 'danielle', 'scarlett',
  'violet', 'abril', 'flor', 'lourdes', 'rosario', 'sol', 'yanin', 'lia', 'mia', 'zoe', 'chloe', 'naomi', 'monserrat', 'montserrat', 'salome', 'valerie', 'guadalupe', 'siad', 'loanys', 'dulce', 'michel', 'gisel', 'grisel', 'isabel', 'anabel', 'mabel', 'liseth', 'lisbeth', 'elizabeth', 'yaneth', 'janeth', 'lilibeth', 'merly', 'yeimy', 'leidy', 'heidy', 'deisy', 'daisy', 'nancy', 'sully', 'fanny']);
const NOMBRES_M = new Set(['luca', 'joshua', 'nicola', 'elias', 'tobias', 'matias', 'isaias', 'jeremias', 'josue', 'jose', 'bautista',
  'santiago', 'thomas', 'kallum', 'dubban', 'mario', 'mariano', 'marino', 'fredy', 'freddy', 'jhony', 'johnny', 'andy', 'rudy', 'harry', 'jeremy', 'eleazalde', 'cesar', 'giovanni', 'samy', 'saimon']);
export function sexoPorNombre(nombres) {
  const primero = clave(nombres).split(' ')[0] || '';
  if (!primero) return '';
  if (NOMBRES_F.has(primero)) return 'F';
  if (NOMBRES_M.has(primero)) return 'M';
  if (/(a|ah)$/.test(primero) || /^mari/.test(primero) || /(any|ly|ely|ys|ith|eth)$/.test(primero)) return 'F';
  if (/(o|os|or|el|an|on|in|el|io|er|ar|ul|al|uel|is|es|el|y|d|z|k|t|b|x|s|n|r|l|c|h|g|m|f|p|v)$/.test(primero)) return 'M';
  return '';
}
