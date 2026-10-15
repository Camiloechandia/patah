#!/bin/sh
# Mantiene tu subdominio DuckDNS apuntando a la IP pública actual.
# Solo hace falta si la IP cambia (por ejemplo, en una red de casa).
# Uso con cron cada 5 minutos:  */5 * * * * /home/ubuntu/patah/deploy/duckdns.sh
DOMAIN="patah"          # sin .duckdns.org
TOKEN="tu-token-de-duckdns"
curl -fsS "https://www.duckdns.org/update?domains=${DOMAIN}&token=${TOKEN}&ip=" -o /tmp/duckdns.log
