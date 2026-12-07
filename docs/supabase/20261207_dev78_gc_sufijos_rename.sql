-- Copia del SQL de datos. No correr hasta el deploy. Original en /workspace/backups/dev78-giftcards-20261207/.
-- DEV-78: renombrar 26-189 → 26-189-A y 26-190 → 26-190-A.
-- NO CORRER hasta el deploy de la app que entiende sufijos.
-- Proyecto: heuolwxyxoezkewyufrl. Horario de referencia: America/Guayaquil (UTC-5).
-- Decisión de Emi: 2026-12-07 13:49.
-- Idempotente a medias: si ya están en 26-189-A / 26-190-A, no hace nada.
-- Aborta si el titular o el ticket no coinciden, o si el código destino ya existe.

BEGIN;

DO $$
DECLARE
  r189 record;
  r190 record;
  nota189 constant text := '2026-12-07: el código pasó a 26-189-A porque hay otra tarjeta física con el mismo número; la de hoy es 26-189-B. Al canjear, buscar 26-189 y elegir por el nombre.';
  nota190 constant text := '2026-12-07: el código pasó a 26-190-A porque hay otra tarjeta física con el mismo número; la de hoy es 26-190-B. Al canjear, buscar 26-190 y elegir por el nombre.';
BEGIN
  IF EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-189-a' AND borrado_at IS NULL)
     AND EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-190-a' AND borrado_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) IN ('26-189','26-190') AND borrado_at IS NULL) THEN
    RAISE NOTICE 'DEV-78: 26-189-A y 26-190-A ya están aplicados; no se hace nada.';
    RETURN;
  END IF;

  SELECT * INTO r189 FROM gift_cards
   WHERE lower(btrim(codigo_gc)) = '26-189' AND borrado_at IS NULL
   ORDER BY id LIMIT 1;
  SELECT * INTO r190 FROM gift_cards
   WHERE lower(btrim(codigo_gc)) = '26-190' AND borrado_at IS NULL
   ORDER BY id LIMIT 1;

  IF r189 IS NULL THEN
    RAISE EXCEPTION 'DEV-78 abortado: no encontré 26-189 vigente';
  END IF;
  IF r190 IS NULL THEN
    RAISE EXCEPTION 'DEV-78 abortado: no encontré 26-190 vigente';
  END IF;

  IF r189.id IS DISTINCT FROM 441 THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-189 no es el id 441 (es %)', r189.id;
  END IF;
  IF r190.id IS DISTINCT FROM 442 THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-190 no es el id 442 (es %)', r190.id;
  END IF;

  IF position('rommy' in lower(coalesce(r189.nombre_comprador,'') || ' ' || coalesce(r189.apellido_comprador,''))) = 0 THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-189 no parece de Rommy Miño (% %)', r189.nombre_comprador, r189.apellido_comprador;
  END IF;
  IF position('correa' in lower(coalesce(r190.apellido_comprador,'') || ' ' || coalesce(r190.nombre_comprador,''))) = 0 THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-190 no parece de María Correa (% %)', r190.nombre_comprador, r190.apellido_comprador;
  END IF;

  IF EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-189-a') THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-189-A ya existe';
  END IF;
  IF EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-190-a') THEN
    RAISE EXCEPTION 'DEV-78 abortado: 26-190-A ya existe';
  END IF;

  UPDATE gift_cards
     SET codigo_gc = '26-189-A',
         orig = jsonb_set(coalesce(orig, '{}'::jsonb), '{codigo}', '"26-189-A"', true),
         notas = CASE
           WHEN position('26-189-A' in coalesce(notas,'')) > 0 THEN notas
           WHEN coalesce(btrim(notas),'') = '' THEN nota189
           ELSE notas || E'\n' || nota189
         END
   WHERE id = r189.id;

  UPDATE gift_cards
     SET codigo_gc = '26-190-A',
         orig = jsonb_set(coalesce(orig, '{}'::jsonb), '{codigo}', '"26-190-A"', true),
         notas = CASE
           WHEN position('26-190-A' in coalesce(notas,'')) > 0 THEN notas
           WHEN coalesce(btrim(notas),'') = '' THEN nota190
           ELSE notas || E'\n' || nota190
         END
   WHERE id = r190.id;

  UPDATE beta_gift_ajustes
     SET codigo = '26-189-A'
   WHERE gift_id = r189.id AND (codigo IS NULL OR lower(btrim(codigo)) IN ('26-189','26-189-a'));

  UPDATE beta_gift_ajustes
     SET codigo = '26-190-A'
   WHERE gift_id = r190.id AND (codigo IS NULL OR lower(btrim(codigo)) IN ('26-190','26-190-a'));

  UPDATE beta_gift_documentos
     SET codigo = '26-189-A'
   WHERE lower(btrim(codigo)) = '26-189';

  UPDATE beta_gift_documentos
     SET codigo = '26-190-A'
   WHERE lower(btrim(codigo)) = '26-190';

  -- Tickets: solo el código exacto, no 26-1890 ni un 26-189-B que ya existiera.
  UPDATE tickets
     SET venta_gift = regexp_replace(venta_gift, '(^|[^0-9A-Za-z-])26-189(?!-[A-Za-z])', '\126-189-A', 'g')
   WHERE venta_gift ~ '(^|[^0-9A-Za-z-])26-189([^0-9A-Za-z-]|$)';

  UPDATE tickets
     SET venta_gift = regexp_replace(venta_gift, '(^|[^0-9A-Za-z-])26-190(?!-[A-Za-z])', '\126-190-A', 'g')
   WHERE venta_gift ~ '(^|[^0-9A-Za-z-])26-190([^0-9A-Za-z-]|$)';

  RAISE NOTICE 'DEV-78: 26-189 → 26-189-A (id %) y 26-190 → 26-190-A (id %)', r189.id, r190.id;
END $$;

COMMIT;
