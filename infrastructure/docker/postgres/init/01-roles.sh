#!/bin/sh
# Runs once, on first initialisation of the Postgres data volume.
#
# Creates the least-privilege runtime role used by the API and workers.
# - The bootstrap user (POSTGRES_USER) owns the schema and runs migrations.
# - The runtime role is NOT the table owner and has no BYPASSRLS, so row-level
#   security policies are always enforced for application traffic.
# Also creates the test database used by the automated test suite.
set -eu

: "${OMNIDESK_APP_DB_USER:=omnidesk_app}"
: "${OMNIDESK_APP_DB_PASSWORD:?OMNIDESK_APP_DB_PASSWORD must be set}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_user="$OMNIDESK_APP_DB_USER" -v app_password="$OMNIDESK_APP_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS',
              :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user') \gexec

SELECT format('CREATE DATABASE %I OWNER %I', current_database() || '_test', current_user)
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = current_database() || '_test') \gexec
SQL

for db in "$POSTGRES_DB" "${POSTGRES_DB}_test"; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" -v app_user="$OMNIDESK_APP_DB_USER" <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'app_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'app_user') \gexec
SQL
done
