#!/usr/bin/env bash
# Prueba de humo de /v1/users (solo owner) y de la autorización por rol.
# Uso: services/identidad/scripts/smoke-users.sh [correo-del-dueño] [--crear]
#
# Sin --crear no modifica nada: solo lecturas y altas que deben fallar
# (correo repetido, rol inexistente).
#
# OJO con --crear:
# - Deja un usuario vendedor en la base (smoke-<timestamp>@arcangel.test) en
#   cada ejecución, y lo deja DADO DE BAJA (status disabled) al terminar. Los
#   usuarios no se borran: es una baja lógica.
# - Sus contraseñas (la temporal y la del restablecimiento) solo viven en la
#   memoria del script: nunca se imprimen y se descartan con unset en cuanto
#   dejan de usarse.
# - Prueba con ese vendedor el 403 en /v1/users y /v1/tenant, y que Productos
#   no le muestre el costo. Necesita al menos un producto en la tienda.
# - Después prueba con él el PR C: reset-password (la contraseña anterior y
#   el refresh token anterior dejan de servir), revoke-sessions y la baja
#   (PATCH status disabled: ya no puede iniciar sesión).
# - Hace 5 logins (dueño, vendedor con la temporal, contraseña anterior,
#   contraseña nueva y contraseña nueva tras la baja). El gateway permite una
#   ráfaga de 6 en /v1/auth/login: si algo falla con 429, espera un minuto y
#   vuelve a correrlo.
# - NO prueba la baja sobre uno mismo, a propósito: si esa regla fallara, el
#   script dejaría a la tienda sin dueño activo, y recuperarla exigiría tocar
#   la base. La cubre users.http.spec.ts (422 cannot-modify-self).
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

# $1 = correo, $2 = contraseña, $3 = deviceName → imprime solo el código HTTP.
login_code() {
  email="$1" password="$2" deviceName="$3" body email password deviceName \
    | curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/auth/login" \
        -H 'Content-Type: application/json' -d @-
}

# $1 = correo, $2 = contraseña, $3 = deviceName → imprime tres líneas:
# accessToken, refreshToken y user.id (vacías si el login falló). Se leen con
# `read` desde una sustitución de proceso: nunca pasan por la terminal.
login_full() {
  email="$1" password="$2" deviceName="$3" body email password deviceName \
    | curl -s -X POST "$BASE/v1/auth/login" -H 'Content-Type: application/json' -d @- \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
        let o={}; try { o=JSON.parse(s) } catch {}
        console.log(o.accessToken ?? ""); console.log(o.refreshToken ?? ""); console.log(o.user?.id ?? "") })'
}

# $1 = refresh token → imprime solo el código HTTP. El token va en el body
# por stdin, igual que las contraseñas.
refresh_code() {
  refreshToken="$1" body refreshToken \
    | curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/auth/refresh" \
        -H 'Content-Type: application/json' -d @-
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

# Conserva también el refresh token y el id: los usan las pruebas del PR C.
# La contraseña temporal NO se descarta todavía: se prueba que deje de
# servir después del restablecimiento.
{ read -r SELLER; read -r SELLER_REFRESH; read -r SELLER_ID; } \
  < <(login_full "$NEW_EMAIL" "$TEMP_PASS" smoke-users-seller)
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
unset SELLER # ya no se usa su access token

# ---------------------------------------------------------------
# --crear, PR C: restablecimiento, revocación de sesiones y baja
# ---------------------------------------------------------------
[ -n "$SELLER_ID" ] || { echo "FALLO el login del vendedor no regresó user.id"; exit 1; }

# 1. El dueño restablece la contraseña del vendedor.
OUT=$(curl -s -w '\n%{http_code}' -X POST "$BASE/v1/users/$SELLER_ID/reset-password" \
  -H @<(bearer "$OWNER"))
check "reset-password por el dueño" "${OUT##*$'\n'}" 200
NEW_PASS=$(printf '%s' "${OUT%$'\n'*}" | field temporaryPassword)
unset OUT
[ -n "$NEW_PASS" ] || { echo "FALLO reset-password no regresó contraseña"; exit 1; }

# 2. La contraseña y el refresh token anteriores ya no sirven; la nueva sí.
check "login con la contraseña anterior" \
  "$(login_code "$NEW_EMAIL" "$TEMP_PASS" smoke-users-seller)" 401
unset TEMP_PASS
check "refresh con el token anterior al restablecimiento" "$(refresh_code "$SELLER_REFRESH")" 401
unset SELLER_REFRESH

{ read -r SELLER; read -r SELLER_REFRESH; read -r _; } \
  < <(login_full "$NEW_EMAIL" "$NEW_PASS" smoke-users-seller)
if [ -n "$SELLER" ] && [ -n "$SELLER_REFRESH" ]; then
  echo "OK    login con la contraseña nueva"
else
  echo "FALLO login con la contraseña nueva"; FAILED=1
fi
unset SELLER # solo interesa su refresh token

# 3. El dueño cierra todas sus sesiones: el refresh de ese último login muere.
check "revoke-sessions por el dueño" \
  "$(code "$OWNER" POST "$BASE/v1/users/$SELLER_ID/revoke-sessions")" 204
check "refresh tras revoke-sessions" "$(refresh_code "$SELLER_REFRESH")" 401
unset SELLER_REFRESH

# 4. Baja: ya no puede iniciar sesión, ni con la contraseña vigente.
check "PATCH status disabled" \
  "$(code "$OWNER" PATCH "$BASE/v1/users/$SELLER_ID" "$(status=disabled body status)")" 200
check "login del vendedor dado de baja" \
  "$(login_code "$NEW_EMAIL" "$NEW_PASS" smoke-users-seller)" 401
unset NEW_PASS

OUT=$(curl -s -w '\n%{http_code}' "$BASE/v1/users/$SELLER_ID" -H @<(bearer "$OWNER"))
check "GET /users/{id} del vendedor" "${OUT##*$'\n'}" 200
check "status del vendedor" "$(printf '%s' "${OUT%$'\n'*}" | field status)" disabled
unset OUT OWNER

exit $FAILED
