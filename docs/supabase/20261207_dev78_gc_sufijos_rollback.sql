-- DEV-78 rollback: 26-189-A → 26-189 y 26-190-A → 26-190.
-- Solo si no existe ya un 26-189 / 26-190 sin letra.
-- No borra 26-189-B ni 26-190-B si Andrea ya los guardó.

BEGIN;

DO $$
DECLARE
  r189 record;
  r190 record;
BEGIN
  IF EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-189' AND borrado_at IS NULL) THEN
    RAISE EXCEPTION 'DEV-78 rollback abortado: ya existe un 26-189 vigente';
  END IF;
  IF EXISTS (SELECT 1 FROM gift_cards WHERE lower(btrim(codigo_gc)) = '26-190' AND borrado_at IS NULL) THEN
    RAISE EXCEPTION 'DEV-78 rollback abortado: ya existe un 26-190 vigente';
  END IF;

  SELECT * INTO r189 FROM gift_cards
   WHERE lower(btrim(codigo_gc)) = '26-189-a' AND borrado_at IS NULL
   ORDER BY id LIMIT 1;
  SELECT * INTO r190 FROM gift_cards
   WHERE lower(btrim(codigo_gc)) = '26-190-a' AND borrado_at IS NULL
   ORDER BY id LIMIT 1;

  IF r189 IS NULL OR r190 IS NULL THEN
    RAISE EXCEPTION 'DEV-78 rollback abortado: no encontré 26-189-A y 26-190-A vigentes';
  END IF;
  IF r189.id IS DISTINCT FROM 441 OR r190.id IS DISTINCT FROM 442 THEN
    RAISE EXCEPTION 'DEV-78 rollback abortado: ids inesperados (189=% 190=%)', r189.id, r190.id;
  END IF;

  UPDATE gift_cards
     SET codigo_gc = '26-189',
         orig = jsonb_set(coalesce(orig, '{}'::jsonb), '{codigo}', '"26-189"', true),
         notas = regexp_replace(coalesce(notas,''), E'(?:\n)?2026-12-07: el código pasó a 26-189-A[^.]*\.', '', 'g')
   WHERE id = r189.id;

  UPDATE gift_cards
     SET codigo_gc = '26-190',
         orig = jsonb_set(coalesce(orig, '{}'::jsonb), '{codigo}', '"26-190"', true),
         notas = regexp_replace(coalesce(notas,''), E'(?:\n)?2026-12-07: el código pasó a 26-190-A[^.]*\.', '', 'g')
   WHERE id = r190.id;

  UPDATE beta_gift_ajustes SET codigo = '26-189' WHERE gift_id = r189.id AND lower(btrim(codigo)) = '26-189-a';
  UPDATE beta_gift_ajustes SET codigo = '26-190' WHERE gift_id = r190.id AND lower(btrim(codigo)) = '26-190-a';
  UPDATE beta_gift_documentos SET codigo = '26-189' WHERE lower(btrim(codigo)) = '26-189-a';
  UPDATE beta_gift_documentos SET codigo = '26-190' WHERE lower(btrim(codigo)) = '26-190-a';

  UPDATE tickets
     SET venta_gift = regexp_replace(venta_gift, '(^|[^0-9A-Za-z-])26-189-A(?![A-Za-z0-9-])', '\126-189', 'g')
   WHERE venta_gift ~ '26-189-A';
  UPDATE tickets
     SET venta_gift = regexp_replace(venta_gift, '(^|[^0-9A-Za-z-])26-190-A(?![A-Za-z0-9-])', '\126-190', 'g')
   WHERE venta_gift ~ '26-190-A';

  RAISE NOTICE 'DEV-78 rollback: 26-189-A → 26-189 y 26-190-A → 26-190';
END $$;

COMMIT;
