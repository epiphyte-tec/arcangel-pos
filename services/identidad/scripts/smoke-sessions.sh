#!/usr/bin/env bash
# Prueba de humo de sesiones: login → refresh → reúso → logout.
# Uso: services/identidad/scripts/smoke-sessions.sh [correo]
# Pide la contraseña sin mostrarla. Solo imprime códigos HTTP, nunca tokens.
set -euo pipefail

API="${API:-http://localhost:8080/api/identidad/v1/auth}"
EMAIL="${1:-dflores@arcangel.com}"
FAILED=0

# Extrae un campo de una respuesta JSON; falla si no existe.
json() {
  node -e 'const v = JSON.parse(process.argv[1])[process.argv[2]];
           if (v === undefined) process.exit(1); console.log(v)' "$1" "$2"
}
# POST que regresa el cuerpo / POST que regresa solo el código HTTP.
post() { curl -s -X POST "$API/$1" -H 'Content-Type: application/json' -d "$2"; }
code() { curl -s -o /dev/null -w '%{http_code}' -X POST "$API/$1" -H 'Content-Type: application/json' -d "$2"; }
check() {
  if [ "$2" = "$3" ]; then echo "OK    $1 ($2)"
  else echo "FALLO $1: esperaba $3, llegó $2"; FAILED=1; fi
}
login() {
  # El JSON lo arma Node: así no se rompe si la contraseña trae comillas.
  local body
  body=$(EMAIL="$EMAIL" PASS="$PASS" node -e 'console.log(JSON.stringify({
    email: process.env.EMAIL, password: process.env.PASS, deviceName: "smoke" }))')
  local resp
  resp=$(post login "$body")
  json "$resp" refreshToken || { echo "FALLO login: $resp" >&2; exit 1; }
}

read -rsp "Contraseña de $EMAIL: " PASS; echo
RT1=$(login)   # sesión A: para probar rotación y reúso
RL1=$(login)   # sesión B: para probar logout
unset PASS

# 1. Refresh normal: debe entregar un token nuevo.
RESP=$(post refresh "{\"refreshToken\":\"$RT1\"}")
if RT2=$(json "$RESP" refreshToken); then echo "OK    refresh de RT1 (token nuevo)"
else echo "FALLO refresh de RT1: $RESP"; FAILED=1; RT2=x; fi

# 2. Reusar RT1 (ya canjeado): reúso detectado.
check "reúso de RT1" "$(code refresh "{\"refreshToken\":\"$RT1\"}")" 401

# 3. RT2 era el token vigente, pero el reúso revocó toda la familia.
check "RT2 después del reúso" "$(code refresh "{\"refreshToken\":\"$RT2\"}")" 401

# 4. Logout real y luego intentar usar ese token.
check "logout de la sesión B" "$(code logout "{\"refreshToken\":\"$RL1\"}")" 204
check "refresh después del logout" "$(code refresh "{\"refreshToken\":\"$RL1\"}")" 401

# 5. Logout con un token desconocido: idempotente, no revela nada.
check "logout con token desconocido" "$(code logout '{"refreshToken":"noexiste"}')" 204

exit $FAILED
