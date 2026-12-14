#!/usr/bin/env bash
# Prueba de humo de Productos con JWT real.
# Uso: services/productos/scripts/smoke-products.sh [correo]
set -euo pipefail

BASE="${BASE:-http://localhost:8080/api}"
EMAIL="${1:-dflores@arcangel.com}"
FAILED=0
check() {
  if [ "$2" = "$3" ]; then echo "OK    $1 ($2)"
  else echo "FALLO $1: esperaba $3, llegó $2"; FAILED=1; fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

read -rsp "Contraseña de $EMAIL: " PASS; echo
BODY=$(EMAIL="$EMAIL" PASS="$PASS" node -e 'console.log(JSON.stringify({
  email: process.env.EMAIL, password: process.env.PASS, deviceName: "smoke-products" }))')
unset PASS
RESP=$(curl -s -X POST "$BASE/identidad/v1/auth/login" -H 'Content-Type: application/json' -d "$BODY")
AT=$(node -e 'console.log(JSON.parse(process.argv[1]).accessToken ?? "")' "$RESP")
[ -n "$AT" ] || { echo "FALLO login"; exit 1; }
ROLE=$(node -e 'console.log(JSON.parse(process.argv[1]).user.role)' "$RESP")

URL="$BASE/productos/v1/products?limit=5"
check "products sin token"      "$(status "$URL")" 401
check "products con basura"     "$(status -H "Authorization: Bearer no.es.jwt" "$URL")" 401
check "products con token"      "$(status -H "Authorization: Bearer $AT" "$URL")" 200
check "health sigue público"    "$(status "$BASE/productos/health")" 200

# Contenido: datos del tenant del token, y costo según el rol.
LIST=$(curl -s -H "Authorization: Bearer $AT" "$URL")
RESULT=$(ROLE="$ROLE" node -e '
  const r = JSON.parse(process.argv[1]);
  const hasCost = r.items.length > 0 && r.items.every(i => "cost" in i);
  const noCost  = r.items.every(i => !("cost" in i));
  const ok = r.total > 0 && (process.env.ROLE === "owner" ? hasCost : noCost);
  console.log(ok ? "ok" : "mal");' "$LIST")
check "datos del tenant y costo según rol ($ROLE)" "$RESULT" "ok"

exit $FAILED
