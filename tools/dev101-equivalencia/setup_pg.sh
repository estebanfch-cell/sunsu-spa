#!/bin/bash
# Copia LOCAL de producción para DEV-101 (solo en esta caja; nunca se publica). Postgres 17 + PostgREST 12.
set -e
cd /workspace/dev101-rpc
B=/usr/lib/postgresql/17/bin
export PGPORT=54329 PGHOST=/tmp
if [ ! -d pgdata ]; then $B/initdb -D pgdata -U postgres --locale=C.UTF-8 -E UTF8 > initdb.log; fi
$B/pg_ctl -D pgdata -o "-p 54329 -k /tmp -c listen_addresses=localhost -c timezone=UTC" -l pg.log status >/dev/null 2>&1 || $B/pg_ctl -D pgdata -o "-p 54329 -k /tmp -c listen_addresses=localhost -c timezone=UTC" -l pg.log start -w
psql -U postgres -q -c "select 1" >/dev/null
