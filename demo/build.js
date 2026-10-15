// Genera demo.html: la app completa corriendo en un solo archivo, con la lógica
// del servidor (copiada de server.js) ejecutándose en el navegador.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const between = (s, a, b) => {
  const i = s.indexOf(a), j = s.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error('marker not found: ' + a + ' / ' + b);
  return s.slice(i, j);
};
const must = (s, from, to) => { if (!s.includes(from)) throw new Error('missing: ' + from); return s.split(from).join(to); };

const logo = fs.existsSync(path.join(root, 'public/img/logo.png'))
  ? 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'public/img/logo.png')).toString('base64')
  : 'data:image/svg+xml;base64,' + Buffer.from(read('public/img/logo.svg')).toString('base64');
const fixLogo = (s) => s.split("'/logo'").join('LOGO').split('src="/logo"').join(`src="${logo}"`);

// ---- Servidor (misma lógica que server.js) ----
const srv = read('server.js');
const serverCode =
  between(srv, 'const INITIAL_WEIGHT', '// ---------- Servidor ----------') +
  between(srv, '// ---------- Difusión ----------', 'server.listen(');

// ---- CSS: la proyección usa unidades del contenedor en vez de la ventana ----
let css = read('public/css/style.css');
const cut = css.indexOf('/* ---------- Proyección');
css = css.slice(0, cut) + css.slice(cut).replace(/(\d)vh\b/g, '$1cqh').replace(/(\d)vw\b/g, '$1cqw');

// ---- Participante: se convierte en una fábrica para poder cambiar de joven ----
let part = read('public/js/participant.js');
part = must(part, "const app = $('#app');\n", '');
part = must(part, 'const socket = io();\n', '');
part = part.replace(/const store = \{[\s\S]*?\n\};\n/, '');
part = must(part, "if (location.pathname !== path) history.replaceState(null, '', path);", 'onPath(path);');
part = must(part, 'document.body.classList', 'app.classList');
part = must(part, 'setTimeout(() => name.focus(), 50);', '');
part = part.split('sessionStorage.').join('drafts.');
part = `function mountParticipant(app, socket, store, drafts, onPath) {\n${fixLogo(part)}\n}`;

// ---- Moderador ----
let admin = read('public/js/admin.js');
admin = must(admin, "const pin = pinStore.get(); if (pin) auth(pin, true);", "auth(pinStore.get() || 'patah', true);");
admin = must(admin, "$('#export').href = `/admin/export.csv?pin=${encodeURIComponent(pinStore.get() || '')}`;", "$('#export').hidden = true;");
admin = `(() => {\nconst io = () => fake.connect();\n${admin}\n})();`;

let adminHtml = between(read('public/admin.html'), '<form class="card login"', '<script');
adminHtml = must(adminHtml, 'href="/display" target="_blank"', 'href="#" data-goto="tv"');
adminHtml = fixLogo(adminHtml);

// ---- Proyección ----
let disp = read('public/js/display.js');
disp = must(disp, "fetch('/join-url').then((r) => r.json()).then((d) => { joinUrl = d.url; shownKey = ''; render(); });", "joinUrl = DEMO_URL;");
disp = must(disp, "'/qr.svg'", 'QR_SRC');
disp = disp.replace(/(\d)vh\b/g, '$1cqh').split("unit: 'vh'").join("unit: 'cqh'");
disp = `(() => {\nconst io = () => fake.connect();\n${disp}\n})();`;
let dispHtml = fixLogo(between(read('public/display.html'), '<div class="display">', '<script'));

(async () => {
const DEMO_URL = 'https://patah.vazlia.com/join';
const qr = 'data:image/svg+xml;base64,' + Buffer.from(await require('qrcode').toString(DEMO_URL, { type: 'svg', margin: 1, color: { dark: '#1F2937', light: '#FFFFFF' } })).toString('base64');
const tpl = fs.readFileSync(path.join(__dirname, 'shell.html'), 'utf8');
const out = tpl
  .replace('/*APP_CSS*/', () => css)
  .replace('<!--ADMIN_HTML-->', () => adminHtml)
  .replace('<!--DISPLAY_HTML-->', () => dispHtml)
  .replace('/*LOGO*/', () => JSON.stringify(logo))
  .replace('/*QR*/', () => JSON.stringify(qr))
  .replace('/*DEMO_URL*/', () => JSON.stringify(DEMO_URL))
  .replace('/*COMMON_JS*/', () => read('public/js/common.js'))
  .replace('/*SERVER_JS*/', () => serverCode)
  .replace('/*PARTICIPANT_JS*/', () => part)
  .replace('/*ADMIN_JS*/', () => admin)
  .replace('/*DISPLAY_JS*/', () => disp);
fs.writeFileSync(process.argv[2] || path.join(__dirname, 'demo.html'), out);
console.log('ok', out.length);
})();
