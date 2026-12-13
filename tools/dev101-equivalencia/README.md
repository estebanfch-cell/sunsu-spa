# DEV-101 · equivalencia contra una copia local de producción

Comprueba que tk_get, tk_historial, pg_lista y getDashboard devuelven EXACTAMENTE lo mismo con el lote (una llamada a la base)
que con el código anterior. Corre el api real (viejo y nuevo) contra Postgres 17 + PostgREST 12 locales con los datos de producción.
Nada sale de la caja: snapshot, secreto JWT y sesiones de prueba (h-admin, h-andrea…) existen solo en la copia local.

1. bash setup_pg.sh (cluster en $COPIA_DIR/pgdata, puerto 54329) · python3 cargar.py (tipos de ddl.jsonl + filas de $SNAP)
2. aplicar docs/supabase/pending/0101_dev101_lotes.sql a la copia · bash arrancar_rest.sh (PostgREST :3009)
3. sesiones falsas en la copia: h-admin-…(efch), h-andrea-…, h-alejandra-…, h-evelyn-… (34 caracteres, exp 2099)
4. python3 casos.py casos.json
5. node --experimental-strip-types harness.ts <worktree viejo> casos.json viejo.json 2  (y lo mismo con el nuevo)
6. python3 comparar.py viejo.json nuevo.json → debe decir «iguales N de N» (tiempos con 60 ms + 9 MB/s por viaje)

Resultado 12/12/2026 (9682a78 vs DEV-101): iguales 124 de 124.
