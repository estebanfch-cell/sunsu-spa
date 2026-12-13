-- DEV-101 (Emilia 12/12/2026, «arregla de profundo»): cada pantalla pesada arma sus datos en UN viaje a la base.
-- tk_get, tk_historial, pg_lista y getDashboard llamaban 30–55 consultas, varias una detrás de otra (60–500 ms cada una).
-- Estas funciones devuelven en una sola respuesta las filas que esa acción va a leer (por clave del ticket, cédula, fecha…).
-- Las reglas de permisos y privacidad NO viven aquí: siguen en el api, idénticas, y corren sobre las mismas filas.
-- Seguridad: solo el servidor (service_role) puede ejecutarlas; además exigen una sesión válida de la app.
-- Solo leen. Deshacer: drop function de cada una (el api vuelve solo a las consultas de siempre).

create or replace function public.api__sesion_ok(p_token text) returns boolean
language sql stable security invoker set search_path = public, pg_temp as $f$
  select coalesce(p_token, '') <> '' and exists (select 1 from public.sesiones s where s.token = p_token and (s.exp is null or s.exp > now()))
$f$;

-- Tablas que nunca salen por aquí (archivos, auditoría, históricos enormes).
create or replace function public.api__tabla_ok(p_t text) returns boolean
language sql stable security invoker set search_path = public, pg_temp as $f$
  select p_t is not null and p_t !~* '^(app_archivos|audit_log|log_acciones|asistencia_auditoria|historial_ventas|jibble_.*|_bak.*|bk.*)$'
    and to_regclass('public.' || quote_ident(p_t)) is not null
$f$;

create or replace function public.api__tipos(p_tabs text[]) returns jsonb
language sql stable security invoker set search_path = public, pg_temp as $f$
  select coalesce(jsonb_object_agg(t, cols), '{}'::jsonb) from (
    select c.relname t, jsonb_object_agg(a.attname, format_type(a.atttypid, a.atttypmod)) cols
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any(p_tabs) and a.attnum > 0 and not a.attisdropped
    group by c.relname) x
$f$;

-- Filas de una tabla cuya columna está en una lista (la misma comparación que hace PostgREST con eq/in).
create or replace function public.api__en(p_t text, p_col text, p_vals text[], p_cols text[] default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare typ text; expr text; r jsonb; sel text; quitar text[];
begin
  if not public.api__tabla_ok(p_t) then return null; end if;
  p_vals := array(select distinct v from unnest(coalesce(p_vals, '{}'::text[])) v where v is not null);
  if p_col ~ '^\w+->>\w+$' then
    expr := format('x.%I->>%L', split_part(p_col, '->>', 1), split_part(p_col, '->>', 2)); typ := 'text';
  else
    expr := format('x.%I', p_col);
    select format_type(a.atttypid, a.atttypmod) into typ from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attname = p_col and a.attnum > 0 and not a.attisdropped;
    if typ is null then return null; end if;
  end if;
  sel := 'to_jsonb(x)';
  -- «origin» (filas de prueba) siempre acompaña a las columnas pedidas: el api filtra por ella.
  if p_cols is not null and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attname = 'origin' and a.attnum > 0 and not a.attisdropped) and not ('origin' = any(p_cols)) then p_cols := p_cols || array['origin']; end if;
  if p_cols is not null then
    if exists (select 1 from unnest(p_cols) c where not exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attname = c and a.attnum > 0 and not a.attisdropped)) then return null; end if;
    select array_agg(a.attname::text) into quitar from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attnum > 0 and not a.attisdropped and not (a.attname = any(p_cols));
    if quitar is not null then sel := format('(to_jsonb(x) - %L::text[])', quitar); end if;
  end if;
  if cardinality(p_vals) = 0 then r := '[]'::jsonb;
  else execute format('select coalesce(jsonb_agg(%s), ''[]''::jsonb) from public.%I x where %s = any($1::text[]::%s[])', sel, p_t, expr, typ) into r using p_vals;
  end if;
  return jsonb_build_object('t', p_t, 'tipo', 'en', 'col', p_col, 'vals', to_jsonb(p_vals), 'cols', to_jsonb(p_cols), 'rows', r);
exception when others then return null; -- sin cobertura: el api pide por la red, como antes
end $f$;

-- Filas con la columna en [desde, hasta) (cualquiera de los dos puede faltar) y, si se pide, solo algunas columnas.
create or replace function public.api__rango(p_t text, p_col text, p_gte text, p_lt text, p_cols text[] default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare typ text; r jsonb; sel text := 'to_jsonb(x)'; quitar text[]; w text := 'true';
begin
  if not public.api__tabla_ok(p_t) then return null; end if;
  select format_type(a.atttypid, a.atttypmod) into typ from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attname = p_col and a.attnum > 0 and not a.attisdropped;
  if typ is null then return null; end if;
  if p_cols is not null then
    if exists (select 1 from unnest(p_cols) c where not exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attname = c and a.attnum > 0 and not a.attisdropped)) then return null; end if;
    select array_agg(a.attname::text) into quitar from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_t)) and a.attnum > 0 and not a.attisdropped and not (a.attname = any(p_cols));
    if quitar is not null then sel := format('(to_jsonb(x) - %L::text[])', quitar); end if;
  end if;
  if p_gte is not null then w := w || format(' and x.%I >= %L::%s', p_col, p_gte, typ); end if;
  if p_lt is not null then w := w || format(' and x.%I < %L::%s', p_col, p_lt, typ); end if;
  execute format('select coalesce(jsonb_agg(%s), ''[]''::jsonb) from public.%I x where %s', sel, p_t, w) into r;
  return jsonb_build_object('t', p_t, 'tipo', 'rango', 'col', p_col, 'gte', p_gte, 'lt', p_lt, 'cols', to_jsonb(p_cols), 'rows', r);
exception when others then return null;
end $f$;

create or replace function public.api__todo(p_t text) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare r jsonb;
begin
  if not public.api__tabla_ok(p_t) then return null; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', p_t) into r;
  return jsonb_build_object('t', p_t, 'tipo', 'todo', 'rows', r);
exception when others then return null;
end $f$;

create or replace function public.api__muestra(p_t text) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare r jsonb;
begin
  if not public.api__tabla_ok(p_t) then return null; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select * from public.%I limit 1) x', p_t) into r;
  return jsonb_build_object('t', p_t, 'tipo', 'muestra', 'rows', r);
exception when others then return null;
end $f$;

-- Las mismas formas de cédula que cedVariantes() del api (1712…, 01712…, con y sin «.0»).
create or replace function public.api__ced_variantes(p_ceds text[]) returns text[]
language sql immutable security invoker set search_path = public, pg_temp as $f$
  select coalesce(array_agg(distinct v), '{}') from (
    select x from (select ltrim(regexp_replace(split_part(coalesce(c, ''), '.', 1), '[^0-9]', '', 'g'), '0') x from unnest(p_ceds) c) a where length(x) >= 5
  ) b cross join lateral (values (x), (x || '.0'), ('0' || x), ('0' || x || '.0')) v(v)
$f$;

create or replace function public.api__base(p jsonb) returns jsonb
language sql stable security invoker set search_path = public, pg_temp as $f$
  select coalesce(jsonb_agg(x) filter (where x is not null), '[]'::jsonb)
  from (select public.api__todo(t) x from jsonb_array_elements_text(coalesce(p->'todo', '[]'::jsonb)) t) s
$f$;

-- ---------- tk_get ----------
create or replace function public.api_lote_tk_get(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare v_clave text := coalesce(p->>'clave', ''); ids text[]; crudas text[]; ceds text[]; ks text[]; d0 date; d1 date; hoy date; e jsonb; tarj text[]; gcs text[];
begin
  if not public.api__sesion_ok(p->>'token') then return jsonb_build_object('ok', false); end if;
  hoy := coalesce(nullif(p->>'hoy', '')::date, (now() at time zone 'America/Guayaquil')::date);
  select array_agg(t.id::text), array_agg(t.id_3), min(t."timestamp")::date, max(t."timestamp")::date into ids, crudas, d0, d1
    from public.tickets t where v_clave <> '' and (t.so_num = v_clave or t.beta_num = v_clave);
  ceds := public.api__ced_variantes(crudas);
  ks := array(select 'c:' || c from unnest(ceds) c);
  -- clave de la tarjeta de tratamiento (igual que claveTarjeta del api) y códigos de gift card que aparecen en el ticket
  tarj := array(select 'tk_' || to_char(t."timestamp" at time zone 'UTC', 'YYYY-MM-DD') || '_' || to_char(t."timestamp" at time zone 'UTC', 'HH24MI') || '_' || split_part(coalesce(t.id_3, ''), '.', 1)
    from public.tickets t where v_clave <> '' and (t.so_num = v_clave or t.beta_num = v_clave) and t."timestamp" is not null);
  gcs := array(select distinct z.cod from (
      select m[1] || coalesce('-' || upper(m[2]), '') full_c, m[1] base_c from (
        select regexp_matches(x, '(\d{2}-\d{3,})(?:-([A-Za-z]+))?', 'g') m from (
          select to_jsonb(t)::text x from public.tickets t where v_clave <> '' and (t.so_num = v_clave or t.beta_num = v_clave)
          union all select to_jsonb(c)::text from public.beta_tickets c where c.clave = v_clave
          union all select to_jsonb(l)::text from public.beta_ticket_lineas l where l.ticket_clave = v_clave) a) b) c
    cross join lateral (values (c.full_c), (c.base_c)) z(cod));
  d0 := least(coalesce(d0, hoy), hoy) - 7; d1 := greatest(coalesce(d1, hoy), hoy) + 8;
  e := public.api__base(p) || jsonb_build_array(
    public.api__en('tickets', 'so_num', array[v_clave]), public.api__en('tickets', 'beta_num', array[v_clave]), public.api__en('tickets', 'id_3', ceds),
    public.api__en('beta_tickets', 'clave', array[v_clave]), public.api__muestra('beta_tickets'),
    public.api__en('beta_ticket_lineas', 'ticket_clave', array[v_clave]), public.api__en('beta_pagos', 'ticket_clave', array[v_clave]),
    public.api__en('beta_ticket_envios', 'ticket_clave', array[v_clave]),
    public.api__en('beta_ticket_flags', 'ticket_clave', array[v_clave]), public.api__en('beta_ticket_flags', 'ticket_id', ids),
    public.api__en('beta_cuadre_link', 'ticket_id', ids), public.api__en('solicitudes_cambio', 'fila', array[v_clave]),
    public.api__en('clientas_registro', 'cedula', ceds), public.api__en('clientas_antiguas', 'cedula', ceds),
    public.api__en('beta_clientes', 'key', ks), public.api__en('envios_tarjetas', 'cedula', ceds), public.api__en('envios_tarjetas', 'clave', tarj),
    public.api__en('gift_cards', 'codigo_gc', gcs), public.api__en('gift_cards_digitales', 'codigo', gcs),
    public.api__rango('beta_migo_facturas_vivo', 'fecha', d0::text, d1::text),
    case when p ? 'bod_consig' then public.api__en('erp_movimientos', 'bodega_id', array[p->>'bod_consig'], array['producto_id', 'delta', 'tipo', 'bodega_id']) end
  );
  return jsonb_build_object('ok', true, 'e', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(e) x where x <> 'null'::jsonb),
    'tipos', public.api__tipos(array(select jsonb_array_elements_text(coalesce(p->'tablas', '[]'::jsonb)))));
end $f$;

-- ---------- tk_historial ----------
create or replace function public.api_lote_tk_historial(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare q text := btrim(coalesce(p->>'q', '')); desde text := p->>'desde'; hasta text := p->>'hasta'; k int; ids text[]; claves text[]; crudas text[]; ceds text[]; skus text[];
  gte text; lt text; e jsonb; admin boolean;
begin
  if not public.api__sesion_ok(p->>'token') then return jsonb_build_object('ok', false); end if;
  select s.rol ~* 'admin' into admin from public.sesiones s where s.token = p->>'token' limit 1;
  k := least(coalesce(nullif(p->>'offset', '')::int, 0) + coalesce(nullif(p->>'limit', '')::int, 50) + case when admin then 60 else 250 end, 1500);
  if q = '' and desde ~ '^\d{4}-\d{2}-\d{2}$' then gte := desde || 'T00:00:00'; end if;
  if q = '' and hasta ~ '^\d{4}-\d{2}-\d{2}$' then lt := ((hasta::date) + 1)::text || 'T00:00:00'; end if;
  if q = '' then
    select array_agg(id::text), array_agg(c), array_agg(id_3) into ids, claves, crudas from (
      select t.id, unnest(array_remove(array[t.so_num, t.beta_num, t.orig->>'so_num'], null)) c, t.id_3 from (
        select * from public.tickets t where t.borrado_at is null and t."timestamp" is not null
          and (gte is null or t."timestamp" >= gte::timestamptz) and (lt is null or t."timestamp" < lt::timestamptz)
          and (coalesce(p->>'cosm', '') = '' or not admin or t.atendido_por = p->>'cosm')
        order by t."timestamp" desc, t.sheet_row desc limit k) t) z;
  end if;
  ceds := array(select distinct x from unnest(public.api__ced_variantes(crudas) || array(select split_part(c, '.', 1) from unnest(crudas) c)) x where x <> '');
  skus := array(select distinct l.sku from public.beta_ticket_lineas l where l.ticket_clave = any(claves) and l.sku is not null union select c.sku::text from public.catalogo c where c.sku is not null
    union select regexp_replace(c.sku::text, '^SUNSU-', '') from public.catalogo c where c.sku is not null);
  e := public.api__base(p) || jsonb_build_array(
    public.api__en('tickets', 'orig->>anulado', array['true'], array['id', 'orig']), public.api__en('tickets', 'orig->>subido_tarde', array['true'], array['id', 'orig']),
    public.api__en('tickets', 'id', ids),
    public.api__en('beta_ticket_lineas', 'ticket_clave', claves),
    public.api__en('envios_tarjetas', 'cedula', ceds), public.api__en('clientas_registro', 'cedula', ceds),
    public.api__en('erp_productos', 'sku', skus, array['sku', 'codigo_interno', 'foto_thumb', 'foto_url'])
  );
  return jsonb_build_object('ok', true, 'e', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(e) x where x <> 'null'::jsonb),
    'tipos', public.api__tipos(array(select jsonb_array_elements_text(coalesce(p->'tablas', '[]'::jsonb)))));
end $f$;

-- ---------- pg_lista (pagos de caja) ----------
create or replace function public.api_lote_pg_lista(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
declare e jsonb;
begin
  if not public.api__sesion_ok(p->>'token') then return jsonb_build_object('ok', false); end if;
  e := public.api__base(p) || jsonb_build_array(public.api__rango('tickets', 'timestamp', p->>'gte', p->>'lt'));
  return jsonb_build_object('ok', true, 'e', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(e) x where x <> 'null'::jsonb),
    'tipos', public.api__tipos(array(select jsonb_array_elements_text(coalesce(p->'tablas', '[]'::jsonb)))));
end $f$;

-- ---------- getDashboard ----------
create or replace function public.api_lote_dashboard(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $f$
begin
  if not public.api__sesion_ok(p->>'token') then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'e', public.api__base(p),
    'tipos', public.api__tipos(array(select jsonb_array_elements_text(coalesce(p->'tablas', '[]'::jsonb)))));
end $f$;

-- Solo el servidor: nadie con la llave pública (anon/authenticated) puede llamarlas.
do $d$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'api\_\_%' or p.proname like 'api\_lote\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $d$;
notify pgrst, 'reload schema';
