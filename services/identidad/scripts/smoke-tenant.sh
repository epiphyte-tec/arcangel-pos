#!/usr/bin/env bash
# Prueba de humo de GET y PATCH /v1/tenant (solo owner).
# Uso: services/identidad/scripts/smoke-tenant.sh [correo-del-dueño]
#
# OJO:
# - No altera la tienda: el PATCH que responde 200 reenvía el MISMO nombre que
#   regresó el GET. Pero cada ejecución sí escribe un evento TenantUpdated en
#   el outbox (el UPDATE ocurre aunque el valor no cambie), que el relay
#   publicará cuando exista.
# - El 403 de un seller no se prueba aquí: todavía no hay alta de usuarios
#   (PR B). Hasta entonces lo cubre src/tenant/tenant.http.spec.ts.
#
# Solo imprime códigos HTTP: nunca tokens, contraseñas ni cuerpos. Los JSON
# van por stdin (-d @-) y el token por un descriptor (-H @<(...)): así no
# aparecen en los argumentos de curl ni de node, que cualquiera ve con `ps`.
set -euo pipefail

BASE="${BASE:-http://localhost:8080/api/identidad}"
EMAIL="${1:-dflores@arcangel.com}"
FAILED=0

check() {
  if [ "$2" = "$3" ]; then echo "OK    $1 ($2)"
  else echo "FALLO $1: esperaba $3, llegó $2"; FAILED=1; fi
}
# Lee un JSON por stdin e imprime un campo (vacío si no existe).
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  try { console.log(JSON.parse(s)[process.argv[1]] ?? "") } catch { console.log("") } })' "$1"; }
# Arma JSON con Node a partir de pares clave=variable de entorno: soporta
# comillas y acentos.
body() { node -e 'const o={}; for (const k of process.argv.slice(1)) o[k]=process.env[k]; console.log(JSON.stringify(o))' "$@"; }

auth() { printf 'Authorization: Bearer %s\n' "$AT"; }
# $1 = método, $2 = JSON (opcional) → imprime solo el código HTTP.
tenant_code() {
  if [ $# -ge 2 ]; then
    printf '%s' "$2" | curl -s -o /dev/null -w '%{http_code}' -X "$1" "$BASE/v1/tenant" \
      -H @<(auth) -H 'Content-Type: application/json' -d @-
  else
    curl -s -o /dev/null -w '%{http_code}' -X "$1" "$BASE/v1/tenant" -H @<(auth)
  fi
}
# GET con token → imprime "<código> <nombre>" sin mostrarlo en pantalla.
tenant_name() {
  local out code
  out=$(curl -s -w '\n%{http_code}' "$BASE/v1/tenant" -H @<(auth))
  code=${out##*$'\n'}
  printf '%s\n' "$code"
  printf '%s' "${out%$'\n'*}" | field name
}

read -rsp "Contraseña de $EMAIL: " PASS; echo
AT=$(email="$EMAIL" password="$PASS" deviceName="smoke-tenant" body email password deviceName \
  | curl -s -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d @- \
  | field accessToken)
unset PASS
[ -n "$AT" ] || { echo "FALLO login"; exit 1; }

check "GET sin token" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/v1/tenant")" 401

{ read -r CODE; IFS= read -r NAME || true; } < <(tenant_name)
check "GET con owner" "$CODE" 200
[ -n "${NAME:-}" ] || { echo "FALLO no se pudo leer el nombre de la tienda"; exit 1; }

check "PATCH {}"                     "$(tenant_code PATCH '{}')" 400
# currency junto al MISMO nombre: si el pipe la quitara en silencio (whitelist
# sin forbidNonWhitelisted), el PATCH daría 200 y este check fallaría, sin
# alterar la tienda. Con currency sola, el body quedaría {} y daría 400 de
# todos modos, por la razón equivocada.
check "PATCH con currency"           "$(tenant_code PATCH "$(name="$NAME" currency=USD body name currency)")" 400
check "PATCH con timezone '-06:00'"  "$(tenant_code PATCH '{"timezone":"-06:00"}')" 400

# El mismo nombre: valida el camino feliz sin modificar la tienda.
check "PATCH con el mismo nombre"    "$(tenant_code PATCH "$(name="$NAME" body name)")" 200

{ read -r CODE; IFS= read -r AFTER || true; } < <(tenant_name)
check "GET después del PATCH" "$CODE" 200
if [ "${AFTER:-}" = "$NAME" ]; then echo "OK    el nombre no cambió"
else echo "FALLO el nombre cambió después del PATCH"; FAILED=1; fi

exit $FAILED
