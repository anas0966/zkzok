#!/bin/sh
# Verifies every local service really works (docs/tasks/P0-08-local-dev-environment.md).
# Exits non-zero on the first failure.
set -eu
dc() { docker compose exec -T "$@"; }
ok() { printf '✓ %s\n' "$1"; }

dc postgres psql -U postgres -d zkzok -tAc "select 1" >/dev/null && ok "postgres: superuser connects"
dc -e PGPASSWORD="$ZKZOK_APP_PASSWORD" postgres psql -h 127.0.0.1 -U zkzok_app -d zkzok -tAc "select 1" >/dev/null && ok "postgres: zkzok_app connects to zkzok"
dc -e PGPASSWORD="$ZKZOK_APP_PASSWORD" postgres psql -h 127.0.0.1 -U zkzok_app -d zkzok_test -tAc "select 1" >/dev/null && ok "postgres: zkzok_app connects to zkzok_test"

flags=$(dc postgres psql -U postgres -tAc "select rolsuper::text || ',' || rolbypassrls::text from pg_roles where rolname = 'zkzok_app'")
[ "$flags" = "false,false" ] || { echo "✗ zkzok_app must not be superuser or bypass RLS (got $flags)"; exit 1; }
ok "postgres: zkzok_app is not superuser and cannot bypass RLS"

if dc -e PGPASSWORD="$ZKZOK_APP_PASSWORD" postgres psql -h 127.0.0.1 -U zkzok_app -d zkzok -tAc "create table zz_probe(id int)" >/dev/null 2>&1; then
  echo "✗ zkzok_app must not be able to create tables"; exit 1
fi
ok "postgres: zkzok_app cannot create tables (migrations use zkzok_owner)"

[ "$(dc valkey valkey-cli ping)" = "PONG" ] && ok "valkey: PING"
curl -fsS http://127.0.0.1:7700/health | grep -q available && ok "meilisearch: healthy"
curl -fsS -H "Authorization: Bearer $MEILI_MASTER_KEY" http://127.0.0.1:7700/indexes >/dev/null && ok "meilisearch: master key accepted"
curl -fsS http://127.0.0.1:8025/api/v1/info >/dev/null && ok "mailpit: API reachable"
curl -fsS http://127.0.0.1:8333/healthz >/dev/null && ok "seaweedfs: S3 API healthy"
# Anonymous access must be refused: only signed requests reach the media bucket.
status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8333/$MEDIA_S3_BUCKET")
[ "$status" = "403" ] && ok "seaweedfs: anonymous listing refused" || { echo "✗ seaweedfs: anonymous listing answered $status"; exit 1; }
curl -fsS http://127.0.0.1:8088/health >/dev/null && ok "imgproxy: healthy"
status=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/unsigned/rs:fit:64:0:0/czM6Ly94)
[ "$status" = "403" ] && ok "imgproxy: unsigned URLs refused" || { echo "✗ imgproxy: unsigned URL answered $status"; exit 1; }

dc temporal temporal operator cluster health --address 127.0.0.1:7233 | grep -q SERVING && ok "temporal: cluster serving"
dc temporal temporal operator namespace describe --address 127.0.0.1:7233 --namespace default >/dev/null && ok "temporal: default namespace exists"

owner() { dc -e PGPASSWORD="$ZKZOK_OWNER_PASSWORD" postgres psql -h 127.0.0.1 -U zkzok_owner -d zkzok_test -v ON_ERROR_STOP=1 -tAc "$1"; }
app() { dc -e PGPASSWORD="$ZKZOK_APP_PASSWORD" postgres psql -h 127.0.0.1 -U zkzok_app -d zkzok_test -v ON_ERROR_STOP=1 -tAc "$1"; }
owner "set client_min_messages = warning; drop table if exists zz_grant_probe; create table zz_grant_probe(id int)" >/dev/null
app "insert into zz_grant_probe values (1)" >/dev/null
[ "$(app "select count(*) from zz_grant_probe")" = "1" ] && ok "postgres: zkzok_app reads and writes tables created by zkzok_owner"
owner "drop table zz_grant_probe" >/dev/null

before=$(curl -fsS http://127.0.0.1:8025/api/v1/messages | sed -n 's/.*"total":\([0-9]*\).*/\1/p')
printf 'From: verify@zkzok.local\r\nTo: dev@zkzok.local\r\nSubject: dev:verify\r\n\r\nمرحبا\r\n' |
  curl -fsS smtp://127.0.0.1:1025 --mail-from verify@zkzok.local --mail-rcpt dev@zkzok.local -T - >/dev/null
after=$(curl -fsS http://127.0.0.1:8025/api/v1/messages | sed -n 's/.*"total":\([0-9]*\).*/\1/p')
[ "$after" -gt "$before" ] && ok "mailpit: SMTP message delivered"
