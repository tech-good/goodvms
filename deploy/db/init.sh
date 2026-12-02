#!/bin/sh
# Runs once, when PostgreSQL first creates its data directory (the official
# image runs every script in /docker-entrypoint-initdb.d). Creates the two
# roles of HRD-2 and the database:
#   vms_owner  owns the schema; migrations connect as it
#   vms_app    reads and writes data; the app and the worker connect as it
set -eu

: "${VMS_OWNER_PASSWORD:?VMS_OWNER_PASSWORD must be set}"
: "${VMS_APP_PASSWORD:?VMS_APP_PASSWORD must be set}"
VMS_DB="${VMS_DB:-vms}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$VMS_OWNER_PASSWORD" -v app_pw="$VMS_APP_PASSWORD" -v db="$VMS_DB" <<'SQL'
CREATE ROLE vms_owner LOGIN PASSWORD :'owner_pw';
CREATE ROLE vms_app LOGIN PASSWORD :'app_pw' NOCREATEDB NOCREATEROLE;
CREATE DATABASE :"db" OWNER vms_owner;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO vms_app;
\connect :"db"
ALTER SCHEMA public OWNER TO vms_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vms_app;
SQL
