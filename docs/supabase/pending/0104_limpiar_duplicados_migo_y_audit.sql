-- 18/12/2026. Limpieza de PDFs Migo duplicados y redacción de data_b64 viejos en audit_log.
--
-- NO se ejecuta desde el despliegue de la app ni desde este PR.
-- Correr A MANO en el SQL editor del proyecto Supabase, FUERA DE HORARIO, DESPUÉS de un respaldo.
-- Es idempotente: se puede volver a correr; la segunda vez no borra ni reescribe nada nuevo.
--
-- Contexto (auditoría en producción):
--   app_archivos tenía 37 381 filas kind='factura_migo' para ~164 facturas (~217 copias de cada PDF).
--   Causa: el import horario reenviaba todos los PDFs y adjuntarPdfsMigo insertaba un id nuevo
--   en cada corrida. El código de este PR corta esa duplicación HACIA ADELANTE. Este script
--   limpia lo ya acumulado.
--
-- Qué hace:
--   1) Deduplica app_archivos (kind = 'factura_migo'):
--        - conserva TODA fila referenciada desde beta_tickets.datos o cualquier tabla activa;
--        - conserva además al menos la fila más reciente de cada nombre distinto
--          (incluye «Factura 001-001-000002984» aunque no tenga ticket);
--        - borra ÚNICAMENTE las copias huérfanas duplicadas, sin referencia.
--   2) Redacta data_b64 viejos en audit_log (tabla = 'app_archivos'):
--        las columnas reales son «antes» y «despues» (el pedido las llamó datos_antes / datos_despues).
--        Si el valor todavía es un string, se reemplaza por el marcador de audit_redactar
--        {omitido:'base64', chars, bytes}. No se borra ningún registro de auditoría.
--   3) Al final, comentarios con VACUUM ANALYZE / VACUUM FULL (fuera de horario).
--
-- No toca fotos, vouchers, comprobantes ni otros kind. No toca master. No hace deploy.

-- ---------------------------------------------------------------------------
-- 0) Conteos ANTES (solo lectura). Anotar estos números.
-- ---------------------------------------------------------------------------
-- select kind, count(*) as filas, count(distinct nombre) as nombres,
--        pg_size_pretty(sum(octet_length(coalesce(data_b64, '')))::bigint) as b64
--   from public.app_archivos
--  group by kind
--  order by filas desc;
--
-- select count(*) as factura_migo,
--        count(distinct nombre) as facturas,
--        pg_size_pretty(sum(octet_length(coalesce(data_b64, '')))::bigint) as b64
--   from public.app_archivos
--  where kind = 'factura_migo';
--
-- select count(*) as audit_app_archivos_con_b64
--   from public.audit_log
--  where tabla = 'app_archivos'
--    and (
--      (antes ? 'data_b64' and jsonb_typeof(antes->'data_b64') = 'string')
--      or (despues ? 'data_b64' and jsonb_typeof(despues->'data_b64') = 'string')
--    );

begin;

-- ---------------------------------------------------------------------------
-- 1) Deduplicar factura_migo
-- ---------------------------------------------------------------------------

create temporary table tmp_migo_ref (
  id text primary key
) on commit drop;

-- 1a) IDs referenciados como archivo:<id> en columnas de texto / jsonb de tablas activas.
--     Se recorre information_schema para no olvidar una tabla nueva. audit_log y app_archivos
--     quedan fuera: la auditoría no es una referencia viva, y la propia tabla no se auto-referencia.
do $$
declare
  r record;
  q text;
begin
  for r in
    select c.table_name, c.column_name, c.data_type
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public'
       and t.table_type = 'BASE TABLE'
       and c.table_name not in ('audit_log', 'app_archivos')
       and c.data_type in ('text', 'character varying', 'json', 'jsonb')
  loop
    q := format(
      $f$
        insert into tmp_migo_ref(id)
        select distinct m[1]
          from public.%I x,
               lateral regexp_matches(coalesce(x.%I::text, ''), 'archivo:([A-Za-z0-9_-]+)', 'g') as m
        on conflict do nothing
      $f$,
      r.table_name, r.column_name
    );
    begin
      execute q;
    exception when others then
      raise notice '0104: no se pudo leer %.%: %', r.table_name, r.column_name, sqlerrm;
    end;
  end loop;
end $$;

-- 1b) Columnas que guardan el id SIN el prefijo archivo: (comprobantes, roles, empleados, compras).
do $$
declare
  r record;
  q text;
begin
  for r in
    select c.table_name, c.column_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public'
       and t.table_type = 'BASE TABLE'
       and c.table_name not in ('audit_log', 'app_archivos')
       and c.column_name in (
         'comprobante_id', 'archivo_id', 'pdf_archivo_id', 'pdf_archivo',
         'foto_id', 'archivo', 'comprobante'
       )
  loop
    q := format(
      $f$
        insert into tmp_migo_ref(id)
        select distinct case
          when x.%I::text like 'archivo:%%' then substr(x.%I::text, 9)
          else nullif(btrim(x.%I::text), '')
        end
          from public.%I x
         where x.%I is not null
        on conflict do nothing
      $f$,
      r.column_name, r.column_name, r.column_name,
      r.table_name, r.column_name
    );
    begin
      execute q;
    exception when others then
      raise notice '0104: no se pudo leer id %.%: %', r.table_name, r.column_name, sqlerrm;
    end;
  end loop;
end $$;

-- Quitar nulos que hayan podido entrar.
delete from tmp_migo_ref where id is null or id = '';

-- 1c) Conservar también la fila más reciente de cada nombre (aunque no tenga ticket).
--     Cubre la factura 001-001-000002984 y cualquier PDF huérfano que haya que poder reabrir.
create temporary table tmp_migo_keep (
  id text primary key
) on commit drop;

insert into tmp_migo_keep(id)
select a.id
  from public.app_archivos a
 where a.kind = 'factura_migo'
   and a.id in (select id from tmp_migo_ref)
on conflict do nothing;

insert into tmp_migo_keep(id)
select distinct on (a.nombre) a.id
  from public.app_archivos a
 where a.kind = 'factura_migo'
 order by a.nombre, a.created_at desc nulls last, a.id desc
on conflict do nothing;

-- 1d) Borrar SOLO copias huérfanas duplicadas: mismo kind, no referenciadas, no son la más reciente.
delete from public.app_archivos a
 where a.kind = 'factura_migo'
   and a.id not in (select id from tmp_migo_keep);

-- ---------------------------------------------------------------------------
-- 2) Redactar data_b64 viejos en audit_log (sin borrar filas)
--    Columnas reales: antes / despues / cambios. El pedido hablaba de datos_antes / datos_despues.
-- ---------------------------------------------------------------------------

create or replace function pg_temp.migo_omitir_b64(p_txt text) returns jsonb
language plpgsql immutable as $$
declare cuerpo text; limpio text; pad int; n int;
begin
  n := coalesce(length(p_txt), 0);
  if p_txt ~* '^data:[^;]{0,120};base64,' then cuerpo := split_part(p_txt, ',', 2);
  else cuerpo := coalesce(p_txt, '');
  end if;
  limpio := regexp_replace(cuerpo, '[[:space:]]', '', 'g');
  pad := case when right(limpio, 2) = '==' then 2 when right(limpio, 1) = '=' then 1 else 0 end;
  return jsonb_build_object(
    'omitido', 'base64',
    'chars', n,
    'bytes', greatest(0, (length(limpio) * 3 / 4) - pad)
  );
end $$;

create or replace function pg_temp.migo_redactar_b64(j jsonb) returns jsonb
language plpgsql immutable as $$
begin
  if j is null or jsonb_typeof(j) <> 'object' then return j; end if;
  if j ? 'data_b64' and jsonb_typeof(j->'data_b64') = 'string' then
    j := jsonb_set(j, '{data_b64}', pg_temp.migo_omitir_b64(j->>'data_b64'), true);
  end if;
  return j;
end $$;

-- Lotes por id para no bloquear audit_log entero de una vez. Idempotente: si ya es objeto, no entra.
do $$
declare
  n int;
  lote int := 0;
  paso int := 500;
  desde bigint := 0;
  hasta bigint;
  max_id bigint;
begin
  select coalesce(max(id), 0) into max_id from public.audit_log where tabla = 'app_archivos';
  while desde < max_id loop
    hasta := desde + paso;
    update public.audit_log
       set antes = pg_temp.migo_redactar_b64(antes),
           despues = pg_temp.migo_redactar_b64(despues),
           cambios = case
             when cambios is null then cambios
             when jsonb_typeof(cambios) = 'object' and cambios ? 'data_b64' then
               jsonb_set(
                 cambios,
                 '{data_b64}',
                 case
                   when jsonb_typeof(cambios->'data_b64') = 'object'
                        and (cambios->'data_b64') ? 'antes'
                        and jsonb_typeof(cambios->'data_b64'->'antes') = 'string'
                   then jsonb_set(
                          case
                            when jsonb_typeof(cambios->'data_b64'->'despues') = 'string'
                            then jsonb_set(cambios->'data_b64', '{despues}', pg_temp.migo_omitir_b64(cambios->'data_b64'->>'despues'), true)
                            else cambios->'data_b64'
                          end,
                          '{antes}',
                          pg_temp.migo_omitir_b64(cambios->'data_b64'->>'antes'),
                          true
                        )
                   when jsonb_typeof(cambios->'data_b64') = 'object'
                        and (cambios->'data_b64') ? 'despues'
                        and jsonb_typeof(cambios->'data_b64'->'despues') = 'string'
                   then jsonb_set(cambios->'data_b64', '{despues}', pg_temp.migo_omitir_b64(cambios->'data_b64'->>'despues'), true)
                   when jsonb_typeof(cambios->'data_b64') = 'string'
                   then pg_temp.migo_omitir_b64(cambios->>'data_b64')
                   else cambios->'data_b64'
                 end,
                 true
               )
             else cambios
           end
     where tabla = 'app_archivos'
       and id > desde
       and id <= hasta
       and (
         (antes ? 'data_b64' and jsonb_typeof(antes->'data_b64') = 'string')
         or (despues ? 'data_b64' and jsonb_typeof(despues->'data_b64') = 'string')
         or (cambios ? 'data_b64' and (
              jsonb_typeof(cambios->'data_b64') = 'string'
              or jsonb_typeof(cambios->'data_b64'->'antes') = 'string'
              or jsonb_typeof(cambios->'data_b64'->'despues') = 'string'
            ))
       );
    get diagnostics n = row_count;
    lote := lote + 1;
    raise notice '0104 audit_log lote % (id %..%): % filas redactadas', lote, desde + 1, hasta, n;
    desde := hasta;
  end loop;
end $$;

commit;

-- ---------------------------------------------------------------------------
-- 3) Conteos DESPUÉS (solo lectura)
-- ---------------------------------------------------------------------------
-- select count(*) as factura_migo,
--        count(distinct nombre) as facturas,
--        pg_size_pretty(sum(octet_length(coalesce(data_b64, '')))::bigint) as b64
--   from public.app_archivos
--  where kind = 'factura_migo';
--
-- -- Debe quedar al menos 1 fila por nombre, incluida 001-001-000002984:
-- select nombre, count(*) from public.app_archivos
--  where kind = 'factura_migo'
--  group by nombre
--  having count(*) > 1
--  order by count(*) desc;
--
-- select count(*) as audit_app_archivos_con_b64_string
--   from public.audit_log
--  where tabla = 'app_archivos'
--    and (
--      (antes ? 'data_b64' and jsonb_typeof(antes->'data_b64') = 'string')
--      or (despues ? 'data_b64' and jsonb_typeof(despues->'data_b64') = 'string')
--    );
-- -- Esperado: 0. El total de filas de audit_log NO baja.

-- ---------------------------------------------------------------------------
-- 4) Compactar disco FUERA DE HORARIO, después del COMMIT.
--    VACUUM no corre dentro de una transacción. VACUUM FULL bloquea la tabla:
--    solo de madrugada, con la app en poco uso, y después de confirmar los conteos.
-- ---------------------------------------------------------------------------
-- vacuum analyze public.app_archivos;
-- vacuum analyze public.audit_log;
--
-- -- Devuelve el espacio al sistema de archivos (bloquea lecturas/escrituras de esa tabla):
-- vacuum full analyze public.app_archivos;
-- vacuum full analyze public.audit_log;
--
-- -- Opcional, DESPUÉS de verificar que no quedan duplicados referenciados del mismo nombre:
-- -- create unique index concurrently if not exists app_archivos_factura_migo_nombre_uq
-- --   on public.app_archivos (nombre)
-- --   where kind = 'factura_migo';
-- -- Si dos tickets todavía apuntan a copias distintas del mismo PDF, el índice único fallará:
-- -- en ese caso no se crea; las copias referenciadas se conservan a propósito.
