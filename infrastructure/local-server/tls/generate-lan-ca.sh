#!/usr/bin/env bash
# Smart Restaurant OS — Per-Installation Local Root CA & LAN TLS Certificate Generator
# Generates a unique Root CA + SAN server cert for offline LAN HTTPS.
# Usage: ./generate-lan-ca.sh 192.168.10.50 main.restaurant.local

set -euo pipefail

LAN_IP="${1:-192.168.10.50}"
LOCAL_DOMAIN="${2:-main.restaurant.local}"
OUT_DIR="${3:-/opt/smart-restaurant-os/tls}"

mkdir -p "$OUT_DIR/private" "$OUT_DIR/public"
chmod 700 "$OUT_DIR/private"

if [ ! -f "$OUT_DIR/private/root-ca.key" ]; then
  openssl genrsa -out "$OUT_DIR/private/root-ca.key" 4096
  chmod 600 "$OUT_DIR/private/root-ca.key"
  openssl req -x509 -new -nodes -key "$OUT_DIR/private/root-ca.key" \
    -sha256 -days 3650 \
    -subj "/CN=Smart Restaurant OS Local Root CA/O=Smart Restaurant OS" \
    -out "$OUT_DIR/public/root-ca.crt"
fi

cat > "$OUT_DIR/server-san.cnf" <<EOF
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
req_extensions = v3_req

[dn]
CN = ${LOCAL_DOMAIN}
O = Smart Restaurant OS

[v3_req]
subjectAltName = @alt_names
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth

[alt_names]
DNS.1 = ${LOCAL_DOMAIN}
DNS.2 = restaurant.local
DNS.3 = *.restaurant.local
DNS.4 = localhost
IP.1 = ${LAN_IP}
IP.2 = 127.0.0.1
EOF

openssl genrsa -out "$OUT_DIR/private/server.key" 2048
chmod 600 "$OUT_DIR/private/server.key"

openssl req -new -key "$OUT_DIR/private/server.key" \
  -out "$OUT_DIR/server.csr" -config "$OUT_DIR/server-san.cnf"

openssl x509 -req -in "$OUT_DIR/server.csr" \
  -CA "$OUT_DIR/public/root-ca.crt" -CAkey "$OUT_DIR/private/root-ca.key" -CAcreateserial \
  -out "$OUT_DIR/server.crt" -days 825 -sha256 \
  -extfile "$OUT_DIR/server-san.cnf" -extensions v3_req

cat "$OUT_DIR/server.crt" "$OUT_DIR/public/root-ca.crt" > "$OUT_DIR/server-fullchain.crt"
rm -f "$OUT_DIR/server.csr"

echo "Generated LAN TLS certificate for $LOCAL_DOMAIN ($LAN_IP)."
echo "Root CA SHA-256 fingerprint:"
openssl x509 -noout -fingerprint -sha256 -in "$OUT_DIR/public/root-ca.crt"
