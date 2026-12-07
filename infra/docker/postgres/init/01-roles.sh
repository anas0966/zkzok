#!/bin/sh
# Creates the two application roles and the dev/test databases on first start.
#   zkzok_owner — owns tables and runs migrations.
#   zkzok_app   — used by the running apps: not a superuser and without BYPASSRLS,
#                 so row-level security always applies (tenant isolation).
set -eu

psql -v ON_ERROR_STOP=1 --username postgres <<SQL
CREATE ROLE zkzok_owner LOGIN PASSWORD '${ZKZOK_OWNER_PASSWORD}' NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
CREATE ROLE zkzok_app   LOGIN PASSWORD '${ZKZOK_APP_PASSWORD}'   NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
CREATE DATABASE zkzok      OWNER zkzok_owner;
CREATE DATABASE zkzok_test OWNER zkzok_owner;
SQL

for db in zkzok zkzok_test; do
  psql -v ON_ERROR_STOP=1 --username postgres --dbname "$db" <<SQL
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT ON DATABASE $db TO zkzok_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO zkzok_owner;
GRANT USAGE ON SCHEMA public TO zkzok_app;
ALTER DEFAULT PRIVILEGES FOR ROLE zkzok_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO zkzok_app;
ALTER DEFAULT PRIVILEGES FOR ROLE zkzok_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO zkzok_app;
SQL
done
