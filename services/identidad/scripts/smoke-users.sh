#!/usr/bin/env bash
# Prueba de humo de /v1/users (solo owner) y de la autorización por rol.
# Uso: services/identidad/scripts/smoke-users.sh [correo-del-dueño] [--crear]
#
# Sin --crear no modifica nada: solo lecturas y altas que deben fallar
# (correo repetido, rol inexistente).
#
# OJO con --crear:
# - Deja un usuario vendedor en la base (smoke-<timestamp>@arcangel.test) en
#   cada ejecución. Los usuarios no se borran; se podrán deshabilitar con el
#   PR C (PATCH /v1/users/{id}).
# - Su contraseña temporal solo vive en la memoria del script: nunca se
#   imprime y se pierde al terminar. Ese usuario ya no se puede usar después.
# - Prueba con ese vendedor el 403 en /v1/users y /v1/tenant, y que Productos
#   no le muestre el costo. Necesita al menos un producto en la tienda.
#
# Solo imprime códigos HTTP: nunca tokens, contraseñas ni cuerpos. Los JSON
# van por stdin (-d @-) y los tokens por un descriptor (-H @<(...)): así no
# aparecen en los argumentos de curl ni de node, que cualquiera ve con `ps`.
set -euo pipefail

BASE="${BASE:-http://localhost:8080/api/identidad}"
PRODUCTOS="${PRODUCTOS:-http://localhost:8080/api/productos}"
EMAIL="dflores@arcangel.com"
CREATE=0
for arg in "$@"; do
  case "$arg" in
    --crear) CREATE=1 ;;
    *) EMAIL="$arg" ;;
  esac
done
FAILED=0
MISSING_UUID="00000000-0000-4000-8000-000000000000"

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

# Los tokens se pasan a funciones de bash (no son procesos: no salen en `ps`)
# y de ahí a curl por un descriptor.
bearer() { printf 'Authorization: Bearer %s\n' "$1"; }

# $1 = token ('' = sin token), $2 = método, $3 = URL, $4 = JSON (opcional)
# → imprime solo el código HTTP.
# La sustitución de proceso @<(...) va en el MISMO comando que curl: si se
# guardara en una variable, bash podría cerrar el descriptor antes de usarlo.
code() {
  if [ -z "$1" ]; then
    curl -s -o /dev/null -w '%{http_code}' -X "$2" "$3"
  elif [ $# -ge 4 ]; then
    printf '%s' "$4" | curl -s -o /dev/null -w '%{http_code}' -X "$2" "$3" \
      -H @<(bearer "$1") -H 'Content-Type: application/json' -d @-
  else
    curl -s -o /dev/null -w '%{http_code}' -X "$2" "$3" -H @<(bearer "$1")
  fi
}

# $1 = correo, $2 = contraseña, $3 = deviceName → imprime el access token.
login() {
  email="$1" password="$2" deviceName="$3" body email password deviceName \
    | curl -s -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d @- \
    | field accessToken
}

read -rsp "Contraseña de $EMAIL: " PASS; echo
OWNER=$(login "$EMAIL" "$PASS" smoke-users)
unset PASS
[ -n "$OWNER" ] || { echo "FALLO login del dueño"; exit 1; }

# ---------------------------------------------------------------
# Siempre: no modifica nada
# ---------------------------------------------------------------
check "GET /users sin token"           "$(code '' GET "$BASE/v1/users")" 401
check "GET /users con owner"           "$(code "$OWNER" GET "$BASE/v1/users")" 200
check "GET /users?limit=0"             "$(code "$OWNER" GET "$BASE/v1/users?limit=0")" 400
check "GET /users/{uuid inexistente}"  "$(code "$OWNER" GET "$BASE/v1/users/$MISSING_UUID")" 404
check "POST con el correo del dueño" \
  "$(code "$OWNER" POST "$BASE/v1/users" "$(email="$EMAIL" displayName="Smoke" role=seller body email displayName role)")" 409
check "POST con un rol inexistente" \
  "$(code "$OWNER" POST "$BASE/v1/users" "$(email="smoke-rol@arcangel.test" displayName="Smoke" role=admin body email displayName role)")" 400

if [ "$CREATE" -ne 1 ]; then
  echo "(sin --crear: no se dio de alta ningún usuario)"
  exit $FAILED
fi

# ---------------------------------------------------------------
# --crear: da de alta un vendedor y prueba la autorización por rol
# ---------------------------------------------------------------
NEW_EMAIL="smoke-$(date +%s)@arcangel.test"
OUT=$(email="$NEW_EMAIL" displayName="Vendedor smoke" role=seller body email displayName role \
  | curl -s -w '\n%{http_code}' -X POST "$BASE/v1/users" \
      -H @<(bearer "$OWNER") -H 'Content-Type: application/json' -d @-)
check "POST vendedor nuevo" "${OUT##*$'\n'}" 201
TEMP_PASS=$(printf '%s' "${OUT%$'\n'*}" | field temporaryPassword)
unset OUT
[ -n "$TEMP_PASS" ] || { echo "FALLO el alta no regresó contraseña temporal"; exit 1; }

SELLER=$(login "$NEW_EMAIL" "$TEMP_PASS" smoke-users-seller)
unset TEMP_PASS
if [ -n "$SELLER" ]; then echo "OK    login del vendedor con la contraseña temporal"
else echo "FALLO login del vendedor con la contraseña temporal"; exit 1; fi

check "vendedor: GET /me"      "$(code "$SELLER" GET "$BASE/v1/me")" 200
check "vendedor: GET /users"   "$(code "$SELLER" GET "$BASE/v1/users")" 403
check "vendedor: GET /tenant"  "$(code "$SELLER" GET "$BASE/v1/tenant")" 403

# Productos con el token del vendedor: ningún producto debe traer la llave
# `cost` (ni siquiera con null). Con la lista vacía no se probaría nada.
OUT=$(curl -s -w '\n%{http_code}' "$PRODUCTOS/v1/products?limit=50" -H @<(bearer "$SELLER"))
check "vendedor: GET /products" "${OUT##*$'\n'}" 200
read -r TOTAL WITH_COST < <(printf '%s' "${OUT%$'\n'*}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  try { const items = JSON.parse(s).items ?? [];
        console.log(items.length, items.filter(p => Object.hasOwn(p, "cost")).length) }
  catch { console.log("0 0") } })')
unset OUT
if [ "$TOTAL" -eq 0 ]; then
  echo "FALLO /products no regresó productos: sin datos no se puede probar que se oculta el costo"; FAILED=1
elif [ "$WITH_COST" -ne 0 ]; then
  echo "FALLO $WITH_COST de $TOTAL productos traen la llave cost para un vendedor"; FAILED=1
else
  echo "OK    ninguno de $TOTAL productos trae la llave cost"
fi

exit $FAILED
