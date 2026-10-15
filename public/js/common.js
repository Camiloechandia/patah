// Utilidades compartidas por las tres pantallas.
const $ = (sel, root = document) => root.querySelector(sel);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// Palabras vacías en español para la nube de palabras.
const STOPWORDS = new Set(('a al algo algun alguna alguno algunos ante antes aqui asi aun bien cada como con contra cual cuando de del desde donde dos e el ella ellas ellos en entre era eres es esa ese eso esta estaba estar este esto estoy fue fueron ha hace hacer hasta hay la las le les lo los mas me mi mis mucho muy nada ni no nos nosotros o otra otro para pero poco por porque pues que quien se sea ser si sin sobre solo son su sus tambien tan te tener tengo ti tiene todo todos tu tus un una uno unos y ya yo voy va vas haria haría hago hacia luego entonces despues después algo más qué cómo él tú sí aquí también así'
).split(/\s+/));

const normalize = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function wordFreq(texts, limit = 40) {
  const counts = new Map();
  for (const t of texts) {
    for (const raw of t.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (raw.length < 3 || STOPWORDS.has(raw) || STOPWORDS.has(normalize(raw))) continue;
      const key = normalize(raw);
      const entry = counts.get(key) || { word: raw, n: 0 };
      entry.n++;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}

function renderCloud(container, texts, { min = 1, max = 3.2, unit = 'rem', colors = [] } = {}) {
  container.replaceChildren();
  const words = wordFreq(texts);
  if (!words.length) return false;
  const top = words[0].n;
  // Mezcla grandes y pequeñas para que se vea como nube.
  const shuffled = words.map((w, i) => ({ ...w, i })).sort((a, b) => ((a.i * 7) % 11) - ((b.i * 7) % 11));
  for (const w of shuffled) {
    const size = min + (max - min) * (top === 1 ? 0.5 : (w.n - 1) / (top - 1));
    const span = h('span', { title: `${w.n}` }, w.word);
    span.style.fontSize = size.toFixed(2) + unit;
    if (colors.length) span.style.color = colors[w.i % colors.length];
    container.append(span);
  }
  return true;
}
