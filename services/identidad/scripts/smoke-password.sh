#!/usr/bin/env bash
# Prueba de humo de POST /v1/me/password.
# OJO: al terminar, la contraseña de la cuenta queda cambiada a la NUEVA.
# Uso: services/identidad/scripts/smoke-password.sh [correo]
set -euo pipefail

BASE="${BASE:-http://localhost:8080/api/identidad}"
EMAIL="${1:-dflores@arcangel.com}"
FAILED=0

check() {
  if [ "$2" = "$3" ]; then echo "OK    $1 ($2)"
  else echo "FALLO $1: esperaba $3, llegó $2"; FAILED=1; fi
}
field() { node -e 'console.log(JSON.parse(process.argv[1])[process.argv[2]] ?? "")' "$1" "$2"; }
# Arma JSON con Node a partir de pares clave=variable de entorno: soporta comillas en las contraseñas.
body() { node -e 'const o={}; for (const k of process.argv.slice(1)) o[k]=process.env[k]; console.log(JSON.stringify(o))' "$@"; }

login() {  # $1 = contraseña → imprime la respuesta completa
  email="$EMAIL" password="$1" deviceName="smoke-password" body email password deviceName \
    | curl -s -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d @-
}
login_code() {
  email="$EMAIL" password="$1" body email password \
    | curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d @-
}
change() {  # $1 = access token, $2 = actual, $3 = nueva → código HTTP
  currentPassword="$2" newPassword="$3" body currentPassword newPassword \
    | curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/me/password" \
        -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d @-
}
refresh_code() {
  refreshToken="$1" body refreshToken \
    | curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/auth/refresh" -H 'Content-Type: application/json' -d @-
}

read -rsp "Contraseña ACTUAL de $EMAIL: " OLD; echo
read -rsp "Contraseña NUEVA (mín. 12): " NEW; echo
read -rsp "Repite la NUEVA: " NEW2; echo
[ "$NEW" = "$NEW2" ] || { echo "Las contraseñas nuevas no coinciden."; exit 1; }
unset NEW2

A=$(login "$OLD"); AT_A=$(field "$A" accessToken); RT_A=$(field "$A" refreshToken)   # sesión actual
B=$(login "$OLD"); RT_B=$(field "$B" refreshToken)                                   # "el celular perdido"
[ -n "$AT_A" ] && [ -n "$RT_B" ] || { echo "FALLO login inicial"; exit 1; }

check "actual incorrecta"           "$(change "$AT_A" "incorrecta-$OLD" "$NEW")" 400
check "nueva igual a la actual"     "$(change "$AT_A" "$OLD" "$OLD")" 400
check "nueva demasiado corta"       "$(change "$AT_A" "$OLD" "corta")" 400
check "sin token"                   "$(change "" "$OLD" "$NEW")" 401
check "cambio correcto"             "$(change "$AT_A" "$OLD" "$NEW")" 204
check "sesión B quedó revocada"     "$(refresh_code "$RT_B")" 401
check "sesión A (actual) sigue viva" "$(refresh_code "$RT_A")" 200
check "login con la anterior"       "$(login_code "$OLD")" 401
check "login con la nueva"          "$(login_code "$NEW")" 200

unset OLD NEW
exit $FAILED
