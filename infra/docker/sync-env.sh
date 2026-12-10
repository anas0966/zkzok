#!/bin/sh
# Creates .env from .env.example, or appends the variables a newer .env.example added
# (e.g. MEDIA_* in P2-03), never changing values already in .env.
set -eu
[ -f .env ] || { cp .env.example .env; exit 0; }
# A last line without a newline would swallow the first appended variable.
[ -z "$(tail -c1 .env)" ] || echo >> .env
grep -E '^[A-Z_][A-Z0-9_]*=' .env.example | while IFS= read -r line; do
  name=${line%%=*}
  grep -qE "^${name}=" .env || { printf '%s\n' "$line" >> .env; printf 'added %s to .env\n' "$name"; }
done
