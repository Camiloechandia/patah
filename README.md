# PATAH · Herramienta de la actividad "Historia sin Jesús / con Jesús"

Un solo servidor Node.js + Socket.IO que sirve todas las pantallas y guarda el estado en `data/state.json`. No necesita base de datos ni servicios de pago.

| Pantalla | Ruta | Quién la usa |
|---|---|---|
| Registro | `/join` | Jóvenes (celular) |
| Espera | `/waiting` | Jóvenes, automática |
| Respuesta Fase 1 | `/answer/phase1` | Jóvenes, automática |
| Respuesta Fase 2 (espejo) | `/answer/phase2` | Jóvenes, automática |
| Panel del moderador | `/admin` | Moderadores (PIN) |
| Proyección | `/display` | TV o proyector |

Los celulares cambian de pantalla solos según lo que haga el moderador; no hay que navegar entre rutas.

## Probarlo en tu computador

Requiere Node.js 18 o superior.

```bash
npm install
ADMIN_PIN=1234 npm start
```

- Abre `http://localhost:3000/admin` (PIN `1234`) y `http://localhost:3000/display`.
- Para probar con celulares en la misma red WiFi, usa la IP del computador, por ejemplo `http://192.168.1.20:3000/join`.

En Windows (PowerShell): `$env:ADMIN_PIN="1234"; npm start`.

## Cómo se usa durante la actividad

1. Proyecta `/display`: muestra el QR y los nombres a medida que llegan.
2. **Fase 1:** escribe el nombre de la situación y pulsa **Lanzar**. Todos los celulares pasan a la pregunta. Las respuestas llegan anónimas al feed.
3. **Cerrar respuestas** devuelve a todos a la pantalla de espera. **Sortear voceros** elige N personas entre los conectados (peso 10; quien sale baja a 2) y la proyección muestra la ruleta.
4. **Fase 2:** cambia de fase y usa **Lanzar siguiente situación con Jesús**. Las situaciones se repiten en el mismo orden. La respuesta de la Fase 1 no llega al celular hasta que el joven envía la nueva; después ve las dos juntas.
5. En la proyección, **Sin Jesús vs. con Jesús** muestra las nubes de palabras de ambas fases.
6. Al final, **Herramientas de la sesión → Exportar respuestas (CSV)** para guardarlas. **Nueva sesión** borra todo para la próxima vez.

Varios moderadores pueden entrar a `/admin` con el mismo PIN a la vez; todos ven y controlan lo mismo. La pregunta de registro se cambia desde el panel.

## Logo

El logo está en `public/img/logo.png`. Para cambiarlo, reemplaza ese archivo y reinicia. Si no existe, se usa el provisional `logo.svg`.

## Configuración (variables de entorno)

| Variable | Por defecto | Para qué |
|---|---|---|
| `ADMIN_PIN` | `patah` | PIN de los moderadores. Cámbialo siempre. |
| `PORT` | `3000` | Puerto del servidor. |
| `HOST` | `0.0.0.0` | Usa `127.0.0.1` cuando Caddy está delante. |
| `PUBLIC_URL` | (automático) | Dirección pública para el QR, ej. `https://patah.duckdns.org`. |
| `DATA_DIR` | `./data` | Dónde se guarda `state.json`. |

## Publicarlo con un subdominio propio (ej. patah.vazlia.com)

Si ya tienes un dominio, no necesitas DuckDNS. En el panel donde administras el DNS del dominio crea un registro **A** con nombre `patah` que apunte a la IP pública del servidor. Esto no toca el sitio web ni el correo del dominio principal. Luego sigue los mismos pasos de abajo usando `patah.vazlia.com` en lugar de `patah.duckdns.org`, o simplemente ejecuta en el servidor, desde la carpeta del proyecto:

```bash
sudo bash deploy/install.sh patah.vazlia.com TU-PIN
```

El instalador pone Node.js, Caddy (HTTPS gratis), el servicio que arranca solo y abre los puertos 80 y 443 de la máquina.

## Publicarlo gratis con DuckDNS

Necesitas una máquina encendida durante la actividad. Opciones gratuitas, de mejor a peor:

1. **VM Always Free de Oracle Cloud** (Ubuntu, 1 GB de RAM sobra). IP pública fija y no depende de tu casa.
2. **Un PC viejo o Raspberry Pi en casa.** Requiere abrir los puertos 80 y 443 en el router hacia esa máquina. Algunas operadoras usan CG-NAT y no lo permiten; en ese caso usa la opción 1.
3. **Tu laptop en la misma WiFi del salón** (sin DuckDNS): `http://IP-del-laptop:3000/join`. Sirve si internet del salón falla, aunque sin HTTPS.

### Pasos (Ubuntu, en la VM o el PC de casa)

1. **DuckDNS:** entra a duckdns.org, crea el subdominio (ej. `patah`) y pon la IP pública de la máquina. Si la IP cambia (red de casa), edita `deploy/duckdns.sh` con tu token y prográmalo con `crontab -e`:
   `*/5 * * * * /home/ubuntu/patah/deploy/duckdns.sh`
2. **Node.js:** `sudo apt install -y nodejs npm` (o Node 20 desde nodesource).
3. **Copiar el proyecto** a `/home/ubuntu/patah` y ejecutar `npm install --omit=dev`.
4. **Servicio:** edita `deploy/patah.service` (usuario, PIN, dominio) y luego:
   ```bash
   sudo cp deploy/patah.service /etc/systemd/system/
   sudo systemctl enable --now patah
   ```
5. **HTTPS con Caddy:** instala Caddy (`sudo apt install caddy` o las instrucciones de caddyserver.com), edita el dominio en `deploy/Caddyfile` y:
   ```bash
   sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```
   Caddy saca y renueva el certificado gratis solo.
6. **Abrir puertos 80 y 443:** en Oracle Cloud, en la *Security List* de la VCN y además en el firewall de la VM (`sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT` y `sudo netfilter-persistent save`). En casa, en el router.

Listo: `https://patah.duckdns.org/join` para los jóvenes y `/admin` para los moderadores.

### Por qué HTTPS

Los celulares tratan mejor los sitios seguros: el QR abre sin avisos, la vibración funciona en Android y el navegador no bloquea la conexión en tiempo real. En iPhone la web no puede vibrar, así que el aviso es visual.

## Capacidad

Pensado para un grupo (decenas de jóvenes, hasta un par de cientos). Todo vive en memoria y se guarda en disco tras cada cambio, así que si el servidor se reinicia, la sesión continúa y los celulares se reconectan solos como la misma persona.
