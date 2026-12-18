-- 18/12/2026 (incidente HTTP 546 / audit_log 2,1 GB).
--
-- NO se ejecuta desde el despliegue de la app. Hay que aplicarlo a mano en el proyecto Supabase
-- (no corre contra producción desde el PR). Es idempotente: CREATE OR REPLACE.
--
-- Causa: public.audit_trigger() (0006) hacía to_jsonb(old/new) y metía la fila entera en audit_log.
-- En app_archivos eso copia data_b64 en cada insert/update. ~1,4 GB de los 2,1 GB son ese blob.
--
-- Qué cambia: antes de insertar, se redacta cualquier string que sea un data URI base64 o un
-- base64 grande (data_b64 y equivalentes, en cualquier tabla). Se guarda id, nombre, mime, kind,
-- fechas y actor como siempre, y en el campo del blob solo {omitido, chars, bytes}.
-- No borra filas viejas. No reengancha triggers: trg_audit ya llama a audit_trigger().
-- Deshacer: volver a crear audit_trigger() como en docs/supabase/0006_audit.sql.

create or replace function public.audit_es_blob(p_clave text, p_txt text) returns boolean
language plpgsql immutable as $$
declare n int;
begin
  if p_txt is null then return false; end if;
  n := length(p_txt);
  -- data URI (selfie, foto, pdf incrustado). El prefijo corto no cuenta como blob.
  if p_txt ~* '^data:[^;]{0,120};base64,' and n > 120 then return true; end if;
  -- Columna de archivo: data_b64, base64, foto_b64, blob…
  if coalesce(p_clave, '') ~* '(^|_)(data_b64|base64|b64|blob)$' and n > 80 then return true; end if;
  -- Cualquier string enorme que es solo base64, venga en la columna que venga.
  if n > 2000 and p_txt ~ '^[A-Za-z0-9+/=\r\n]+$' then return true; end if;
  return false;
end $$;

create or replace function public.audit_omitir_blob(p_txt text) returns jsonb
language plpgsql immutable as $$
declare cuerpo text; limpio text; pad int; n int;
begin
  n := coalesce(length(p_txt), 0);
  if p_txt ~* '^data:[^;]{0,120};base64,' then cuerpo := split_part(p_txt, ',', 2); else cuerpo := coalesce(p_txt, ''); end if;
  limpio := regexp_replace(cuerpo, '[[:space:]]', '', 'g');
  pad := case when right(limpio, 2) = '==' then 2 when right(limpio, 1) = '=' then 1 else 0 end;
  return jsonb_build_object('omitido', 'base64', 'chars', n, 'bytes', greatest(0, (length(limpio) * 3 / 4) - pad));
end $$;

-- Recorre objetos y arreglos. El resto de los campos (id, nombre, mime, kind, fechas) queda igual.
create or replace function public.audit_redactar(j jsonb) returns jsonb
language plpgsql immutable as $$
declare k text; v jsonb; t text; elem jsonb; acc jsonb;
begin
  if j is null or jsonb_typeof(j) = 'null' then return j; end if;
  if jsonb_typeof(j) = 'array' then
    acc := '[]'::jsonb;
    for elem in select value from jsonb_array_elements(j) loop
      acc := acc || jsonb_build_array(public.audit_redactar(elem));
    end loop;
    return acc;
  end if;
  if jsonb_typeof(j) <> 'object' then return j; end if;
  acc := '{}'::jsonb;
  for k, v in select key, value from jsonb_each(j) loop
    if jsonb_typeof(v) = 'string' then
      t := v #>> '{}';
      if public.audit_es_blob(k, t) then acc := acc || jsonb_build_object(k, public.audit_omitir_blob(t));
      else acc := acc || jsonb_build_object(k, v); end if;
    elsif jsonb_typeof(v) in ('object', 'array') then
      acc := acc || jsonb_build_object(k, public.audit_redactar(v));
    else
      acc := acc || jsonb_build_object(k, v);
    end if;
  end loop;
  return acc;
end $$;

-- Misma firma y mismas reglas que 0006 (no registra un update sin cambios reales).
-- La única diferencia: antes/despues/cambios pasan por audit_redactar, así que el base64 no se inserta.
create or replace function public.audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare a record; o jsonb; n jsonb; d jsonb;
begin
  select * into a from public.audit_actor();
  if tg_op in ('UPDATE', 'DELETE') then o := public.audit_redactar(to_jsonb(old)); end if;
  if tg_op in ('INSERT', 'UPDATE') then n := public.audit_redactar(to_jsonb(new)); end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_object('antes', o->k, 'despues', n->k)) into d
    from jsonb_object_keys(n) k where k <> 'updated_at' and (o->k) is distinct from (n->k);
    if d is null then return new; end if;
  end if;
  insert into public.audit_log(actor, actor_fuente, tabla, fila_id, accion, antes, despues, cambios)
  values (a.actor, a.fuente, tg_table_name,
          (select string_agg(coalesce(n, o)->>c, '|') from unnest(tg_argv) c),
          tg_op, o, n, d);
  return coalesce(new, old);
end $$;
