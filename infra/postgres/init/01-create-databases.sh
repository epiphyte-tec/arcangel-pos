#!/bin/bash
set -e

for svc in identidad productos ventas reportes; do
  pass_var="DB_PASSWORD_${svc^^}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-EOSQL
    CREATE USER ${svc}_svc WITH PASSWORD '${!pass_var}';
    CREATE DATABASE ${svc} OWNER ${svc}_svc;
    REVOKE ALL ON DATABASE ${svc} FROM PUBLIC;
EOSQL
done

