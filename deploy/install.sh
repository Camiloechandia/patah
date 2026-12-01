#!/usr/bin/env bash
# Instala la app de PATAH con HTTPS gratis en Ubuntu/Debian (Lightsail u otra VM).
# Uso, desde la carpeta del proyecto:
#   sudo bash deploy/install.sh DOMINIO [PUERTO] [NOMBRE_DEL_SERVICIO]
# Ejemplos:
#   sudo bash deploy/install.sh patah.vazlia.com                       # app principal
#   sudo bash deploy/install.sh prueba.patah.vazlia.com 3001 patah-prueba   # copia de prueba al lado
set -euo pipefail

DOMAIN="${1:?Falta el dominio, ej. patah.vazlia.com}"
PORT="${2:-3000}"
SERVICE="${3:-patah}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_USER="${SUDO_USER:-$(whoami)}"

command -v apt-get >/dev/null || { echo "Se necesita Ubuntu o Debian (apt)"; exit 1; }

echo "==> Memoria swap de 1 GB (evita que una VM pequeña se congele sin RAM)"
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=1024
  chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Node.js 22 (trae SQLite incluido)"
NODE_OK=0
if command -v node >/dev/null; then
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' && NODE_OK=1
fi
if [ "$NODE_OK" = 0 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> Caddy (HTTPS automático)"
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

echo "==> Dependencias de la app"
cd "$APP_DIR"
sudo -u "$APP_USER" npm install --omit=dev --no-audit --no-fund
sudo -u "$APP_USER" mkdir -p "$APP_DIR/data"

NODE_BIN="$(command -v node)"
echo "==> Servicio $SERVICE en el puerto $PORT"
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=PATAH ($DOMAIN)
After=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=PORT=$PORT
Environment=HOST=127.0.0.1
Environment=PUBLIC_URL=https://$DOMAIN
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning server.js
Restart=always

[Install]
WantedBy=multi-user.target
UNIT

echo "==> Respaldo diario de la base de datos (guarda 30 días en data/respaldos)"
cat > "/etc/systemd/system/$SERVICE-respaldo.service" <<UNIT
[Unit]
Description=Respaldo de la base de PATAH ($DOMAIN)

[Service]
Type=oneshot
User=$APP_USER
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning scripts/respaldo.js
UNIT
cat > "/etc/systemd/system/$SERVICE-respaldo.timer" <<UNIT
[Unit]
Description=Respaldo diario de PATAH ($DOMAIN)

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now "$SERVICE" "$SERVICE-respaldo.timer"
systemctl restart "$SERVICE"

echo "==> Caddy para $DOMAIN (sin tocar los otros sitios)"
mkdir -p /etc/caddy/sitios
touch /etc/caddy/Caddyfile
grep -q 'import /etc/caddy/sitios/\*' /etc/caddy/Caddyfile || echo 'import /etc/caddy/sitios/*.caddy' >> /etc/caddy/Caddyfile
# Si el Caddyfile ya tenía este mismo dominio escrito a mano, lo quitamos para no duplicarlo.
if grep -q "^$DOMAIN {" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.antes-$(date +%Y%m%d%H%M%S)"
  awk -v d="$DOMAIN {" '$0==d{skip=1} !skip{print} skip&&/^}/{skip=0}' /etc/caddy/Caddyfile > /tmp/Caddyfile.nuevo
  mv /tmp/Caddyfile.nuevo /etc/caddy/Caddyfile
fi
cat > "/etc/caddy/sitios/$SERVICE.caddy" <<SITE
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
}
SITE
caddy validate --config /etc/caddy/Caddyfile >/dev/null
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "==> Puertos 80 y 443 en el firewall de la máquina"
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp && ufw allow 443/tcp; fi

sleep 2
if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/api/estado"; then
  echo
  echo "Listo: https://$DOMAIN"
  echo "La primera vez que entres te pedirá crear la cuenta del administrador general."
else
  echo "La app no respondió. Mira el error con: sudo journalctl -u $SERVICE -n 50"
  exit 1
fi
