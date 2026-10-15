#!/usr/bin/env bash
# Instala PATAH con HTTPS gratis en Ubuntu/Debian u Oracle Linux/RHEL
# (VM de Oracle Cloud o PC de casa).
# Uso, desde la carpeta del proyecto:
#   sudo bash deploy/install.sh patah.vazlia.com TU-PIN
set -euo pipefail

DOMAIN="${1:?Falta el dominio, ej. patah.vazlia.com}"
PIN="${2:?Falta el PIN de moderador}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_USER="${SUDO_USER:-$(whoami)}"

if command -v apt-get >/dev/null; then PKG=apt; elif command -v dnf >/dev/null; then PKG=dnf; else
  echo "Sistema no soportado: se necesita apt (Ubuntu/Debian) o dnf (Oracle Linux/RHEL)"; exit 1; fi
ARCH="$(uname -m | sed 's/x86_64/amd64/; s/aarch64/arm64/')"

echo "==> Creando memoria swap de 1 GB (evita que una VM pequeña se congele sin RAM)"
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=1024
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Instalando Node.js 20"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  if [ "$PKG" = apt ]; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
  else
    dnf module reset -y nodejs >/dev/null 2>&1 || true
    if ! { dnf module enable -y nodejs:20 && dnf install -y nodejs npm; }; then
      curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
      dnf install -y nodejs
    fi
  fi
fi

install_caddy_binary() {
  # Respaldo: binario oficial de Caddy con su propio servicio.
  curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=$ARCH" -o /usr/bin/caddy
  chmod +x /usr/bin/caddy
  command -v restorecon >/dev/null && restorecon /usr/bin/caddy || true
  id caddy >/dev/null 2>&1 || useradd --system --home /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
  mkdir -p /etc/caddy
  cat > /etc/systemd/system/caddy.service <<'UNIT'
[Unit]
Description=Caddy
After=network-online.target

[Service]
User=caddy
Group=caddy
ExecStart=/usr/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
}

echo "==> Instalando Caddy (HTTPS automático)"
if ! command -v caddy >/dev/null; then
  if [ "$PKG" = apt ]; then
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update
    apt-get install -y caddy
  else
    { dnf install -y 'dnf-command(copr)' && dnf copr enable -y @caddy/caddy && dnf install -y caddy; } || install_caddy_binary
  fi
fi

echo "==> Instalando dependencias de la app"
cd "$APP_DIR"
sudo -u "$APP_USER" npm install --omit=dev --no-audit --no-fund

echo "==> Creando el servicio patah"
cat > /etc/systemd/system/patah.service <<EOF
[Unit]
Description=PATAH actividad en tiempo real
After=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=PORT=3000
Environment=HOST=127.0.0.1
Environment=ADMIN_PIN=$PIN
Environment=PUBLIC_URL=https://$DOMAIN
ExecStart=$(command -v node) server.js
Restart=always

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now patah
systemctl restart patah

echo "==> Configurando Caddy para $DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
EOF
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "==> Abriendo puertos 80 y 443 en el firewall de la máquina"
if command -v firewall-cmd >/dev/null && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-service=http --add-service=https
  firewall-cmd --reload
elif command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 80/tcp && ufw allow 443/tcp
elif command -v iptables >/dev/null; then
  for p in 80 443; do
    iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport $p -j ACCEPT
  done
  command -v netfilter-persistent >/dev/null && netfilter-persistent save || true
fi
# SELinux (Oracle Linux): permite que Caddy se conecte a la app.
if command -v getenforce >/dev/null && [ "$(getenforce)" = Enforcing ]; then
  setsebool -P httpd_can_network_connect 1 || true
fi

sleep 2
if curl -fsS -o /dev/null http://127.0.0.1:3000/join; then
  echo
  echo "Listo. La app corre en la máquina."
  echo "Jóvenes:      https://$DOMAIN/join"
  echo "Moderadores:  https://$DOMAIN/admin  (PIN: $PIN)"
  echo "Proyección:   https://$DOMAIN/display"
  echo "Si https no abre aún, revisa que el DNS del dominio apunte a esta IP y que los puertos 80/443 estén abiertos en la nube o el router."
else
  echo "La app no respondió. Mira el error con: sudo journalctl -u patah -n 50"
  exit 1
fi
