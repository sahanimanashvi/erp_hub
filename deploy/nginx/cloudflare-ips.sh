#!/usr/bin/env bash
# Writes the two nginx snippets skolar-erp.conf includes, from Cloudflare's
# published address ranges, then checks and reloads nginx. Run as root; safe to
# re-run (Cloudflare changes its ranges rarely, and announces it).
#
#   /etc/nginx/snippets/skolar-cloudflare-geo.conf     "<cidr> 1;"   who may connect
#   /etc/nginx/snippets/skolar-cloudflare-realip.conf  "set_real_ip_from <cidr>;"
set -euo pipefail

dir=/etc/nginx/snippets
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for v in 4 6; do
  curl -fsS --max-time 20 "https://www.cloudflare.com/ips-v$v" -o "$tmp/v$v"
done
cat "$tmp/v4" "$tmp/v6" | tr -d '\r' | grep -E '^[0-9a-fA-F:.]+/[0-9]+$' > "$tmp/all"
# A short or empty answer would lock every visitor out: refuse it.
[ "$(wc -l < "$tmp/all")" -ge 10 ] || { echo "Cloudflare's list looks wrong; nothing changed." >&2; exit 1; }

{ echo "# Cloudflare's ranges, $(date -u +%F). Written by cloudflare-ips.sh."; sed 's/$/ 1;/' "$tmp/all"; } > "$tmp/geo"
{ echo "# Cloudflare's ranges, $(date -u +%F). Written by cloudflare-ips.sh."; sed 's/^/set_real_ip_from /; s/$/;/' "$tmp/all"; } > "$tmp/realip"
install -m 0644 "$tmp/geo" "$dir/skolar-cloudflare-geo.conf"
install -m 0644 "$tmp/realip" "$dir/skolar-cloudflare-realip.conf"

if [ -e /etc/nginx/sites-enabled/skolar-erp ]; then
  nginx -t && systemctl reload nginx
fi
echo "$(wc -l < "$tmp/all") Cloudflare ranges written."
