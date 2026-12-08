#!/usr/bin/env bash
# Prueba de humo de GET /v1/me y del guard global.
# Uso: services/identidad/scripts/smoke-me.sh [correo]
set -euo pipefail

BASE="${BASE:-http://localhost:8080/api/identidad}"
EMAIL="${1:-dflores@arcangel.com}"
FAILED=0

check() {
  if [ "$2" = "$3" ]; then echo "OK    $1 ($2)"
  else echo "FALLO $1: esperaba $3, llegó $2"; FAILED=1; fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

read -rsp "Contraseña de $EMAIL: " PASS; echo
BODY=$(EMAIL="$EMAIL" PASS="$PASS" node -e 'console.log(JSON.stringify({
  email: process.env.EMAIL, password: process.env.PASS, deviceName: "smoke-me" }))')
unset PASS
RESP=$(curl -s -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d "$BODY")
AT=$(node -e 'console.log(JSON.parse(process.argv[1]).accessToken ?? "")' "$RESP")
[ -n "$AT" ] || { echo "FALLO login"; exit 1; }

# Token alterado: se cambia el último carácter de la firma.
LAST=${AT: -1}; [ "$LAST" = "A" ] && NEW=B || NEW=A
BAD="${AT%?}$NEW"

check "GET /me con token"           "$(status -H "Authorization: Bearer $AT"  "$BASE/v1/me")" 200
check "GET /me sin token"           "$(status "$BASE/v1/me")" 401
check "GET /me con firma alterada"  "$(status -H "Authorization: Bearer $BAD" "$BASE/v1/me")" 401
check "GET /me con esquema Basic"   "$(status -H "Authorization: Basic $AT"   "$BASE/v1/me")" 401
check "JWKS sigue siendo público"   "$(status "$BASE/.well-known/jwks.json")" 200
check "health sigue siendo público" "$(status "$BASE/health")" 200

exit $FAILED
