-- Descuento de proveedor con vigencia (Emilia 16/12/2026). Allskin (AS) 5% en diciembre 2026.
-- El precio de beta_consig_precios es el NORMAL. El % se aplica al calcular la liquidación
-- cuya quincena cae dentro de desde..hasta. El 01/01/2027 vuelve el normal sin tocar nada.
--
-- NO se ha corrido contra producción. Al aplicarlo SÍ cambia datos:
--   1) inserta el descuento (fila nueva);
--   2) devuelve a su precio normal las filas de Allskin que el 16/12/2026 17:42:53 UTC
--      «EFCH (efch)» dejó en el valor YA descontado. Solo si el precio sigue siendo ese
--      valor. AS-010 se restaura únicamente si está en 19.29 (5% de 20.30); si sigue en
--      20.30 no se toca.
begin;

create table if not exists public.beta_consig_descuentos (
  id uuid primary key default gen_random_uuid(),
  familia text not null,
  porcentaje numeric(6,2) not null check (porcentaje > 0 and porcentaje < 100),
  desde date not null,
  hasta date not null,
  activo boolean not null default true,
  precios_base jsonb,
  precios_aplicados jsonb,
  nota text,
  actualizado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (desde <= hasta)
);
comment on table public.beta_consig_descuentos is 'Descuento % de un proveedor de consignación, vigente entre dos fechas. precios_base es el precio normal; precios_aplicados es el valor ya descontado que quedó tipeado por error, para no volver a descontarlo.';
comment on column public.beta_consig_descuentos.precios_base is 'Precio normal (sin el %) por SKU. La liquidación descuenta sobre esto, no sobre un precio que ya traiga el %.';
alter table public.beta_consig_descuentos enable row level security;
grant select, insert, update, delete on public.beta_consig_descuentos to sunsu_admin, service_role;

-- Precio normal de Allskin (el de pantalla antes del 16/12/2026 12:42 Ecuador) y el valor
-- ya descontado que quedó guardado. AS-010: normal 20.30, 5% = 19.29.
insert into public.beta_consig_descuentos (id, familia, porcentaje, desde, hasta, activo, precios_base, precios_aplicados, nota, actualizado_por)
values (
  'a5d5c0de-2026-4dec-8000-000000000005',
  'AS',
  5,
  date '2026-12-01',
  date '2026-12-31',
  true,
  '{"AS-001":17.51,"AS-002":11.26,"AS-004":16.91,"AS-005":18.41,"AS-007":20.39,"AS-009":14.35,"AS-010":20.30}'::jsonb,
  '{"AS-001":16.63,"AS-002":10.70,"AS-004":16.06,"AS-005":17.49,"AS-007":19.37,"AS-009":13.63,"AS-010":19.29}'::jsonb,
  'Allskin 5% trimestre/diciembre 2026. Vigente por la quincena (01/12/2026–31/12/2026). Desde el 01/01/2027 el precio normal.',
  'descuento-dic-2026'
)
on conflict (id) do update
  set precios_base = excluded.precios_base,
      precios_aplicados = excluded.precios_aplicados,
      updated_at = now()
  where public.beta_consig_descuentos.porcentaje = 5
    and public.beta_consig_descuentos.desde = date '2026-12-01'
    and public.beta_consig_descuentos.hasta = date '2026-12-31';

-- Devuelve el precio normal SOLO donde todavía está el valor descontado tipeado a mano.
update public.beta_consig_precios p
   set precio = v.normal,
       updated_at = now(),
       actualizado_por = 'restauracion precio normal dic-2026'
  from (values
    ('AS-001', 16.63::numeric, 17.51::numeric),
    ('AS-002', 10.70, 11.26),
    ('AS-004', 16.06, 16.91),
    ('AS-005', 17.49, 18.41),
    ('AS-007', 19.37, 20.39),
    ('AS-009', 13.63, 14.35),
    ('AS-010', 19.29, 20.30)
  ) as v(sku, descontado, normal)
 where upper(btrim(p.familia)) = 'AS'
   and upper(regexp_replace(btrim(p.sku), '^SUNSU-', '')) = v.sku
   and round(p.precio, 2) = v.descontado;

-- app_beta_write: la función en vivo (20261125_dev31c_iess_planilla) + beta_consig_descuentos.
CREATE OR REPLACE FUNCTION public.app_beta_write(p_actor text, p_table text, p_op text, p_match jsonb, p_row jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  allowed text[] := array['beta_conteos','beta_conteo_lineas','beta_notificaciones','beta_transferencias','beta_transferencia_lineas','beta_ajustes','beta_ajuste_lineas','beta_stock','beta_stock_movimientos','beta_tickets','beta_ticket_lineas','beta_clientes','beta_cliente_notas',
    'beta_acuity_calendars','beta_citas_ticket','beta_ticket_envios','beta_ventas','beta_venta_lineas','beta_pagos','beta_caja_movimientos','beta_caja_cierres',
    'beta_paquetes','beta_paquete_usos','beta_gift_cards','beta_gift_movimientos','beta_permisos_usuario','beta_ticket_flags','beta_ticket_cancelados','beta_aperturas','beta_paquete_ajustes','beta_multa_tipos','beta_multas','beta_cliente_documentos','beta_credenciales','beta_gift_ajustes','beta_gift_documentos','beta_cliente_alias','beta_oc_cotizaciones','beta_consig_restock','beta_proveedores_ficha','beta_actas','beta_migo_facturas_vivo','beta_migo_importes','beta_cuadre_link','beta_migo_borradores',
    'beta_rol_publicaciones','beta_empleados','beta_iess_descuentos','beta_empleado_docs','beta_roles','beta_roles_log','beta_asistencia_horas_mes','beta_asistencia_horas_log','beta_ticket_snaps',
    'beta_conteo_secciones','beta_conteo_plan','beta_conteo_zonas','erp_sububicaciones','beta_sububicaciones','beta_promociones','beta_consig_precios','beta_portal_cuentas','beta_portal_sesiones','beta_portal_propuestas','beta_rol_descuentos','beta_rol_descuentos_log','beta_rol_firmas','beta_rol_config','beta_rol_config_log','asistencia_historico','beta_iess_planilla','beta_consig_descuentos'];
  col text; cols text[] := array[]::text[]; exprs text[] := array[]::text[];
  sets text[] := array[]::text[]; wh text[] := array[]::text[]; rec jsonb; q text;
begin
  if coalesce(btrim(p_actor), '') = '' then raise exception 'actor requerido'; end if;
  if p_table in ('beta_stock_movimientos','beta_pagos','beta_caja_movimientos','beta_caja_cierres','beta_paquete_usos','beta_gift_movimientos') and p_op = 'delete' then
    raise exception 'Los movimientos no se borran (se anulan con otro movimiento)';
  end if;
  if not (p_table = any (allowed)) then raise exception 'tabla no permitida: %', p_table; end if;
  if p_op not in ('insert','update','delete') then raise exception 'op invalida'; end if;
  perform set_config('app.user', p_actor, true);
  if p_op = 'insert' then
    for col in select jsonb_object_keys(coalesce(p_row, '{}'::jsonb)) loop
      if col !~ '^[a-z_][a-z0-9_]*$' then raise exception 'columna invalida: %', col; end if;
      if (p_row -> col) = 'null'::jsonb then continue; end if;
      if not exists (select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=p_table and c.column_name=col) then continue; end if;
      cols := cols || quote_ident(col);
      exprs := exprs || format('(jsonb_populate_record(null::public.%I, $1)).%I', p_table, col);
    end loop;
    if coalesce(array_length(cols, 1), 0) = 0 then raise exception 'insert vacio'; end if;
    q := format('insert into public.%I (%s) select %s returning to_jsonb(public.%I.*)', p_table, array_to_string(cols, ','), array_to_string(exprs, ','), p_table);
    execute q using p_row into rec;
    return rec;
  end if;
  if p_match is null or p_match = '{}'::jsonb then raise exception 'update/delete sin filtro'; end if;
  for col in select jsonb_object_keys(p_match) loop
    if col !~ '^[a-z_][a-z0-9_]*$' then raise exception 'columna invalida: %', col; end if;
    wh := wh || format('%I is not distinct from (jsonb_populate_record(null::public.%I, $2)).%I', col, p_table, col);
  end loop;
  if p_op = 'delete' then
    q := format('delete from public.%I where %s returning to_jsonb(public.%I.*)', p_table, array_to_string(wh, ' and '), p_table);
    execute q using null::jsonb, p_match into rec;
    return rec;
  end if;
  for col in select jsonb_object_keys(coalesce(p_row, '{}'::jsonb)) loop
    if col !~ '^[a-z_][a-z0-9_]*$' then raise exception 'columna invalida: %', col; end if;
    if col in ('id') then continue; end if;
    if not exists (select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=p_table and c.column_name=col) then continue; end if;
    sets := sets || format('%I = (jsonb_populate_record(null::public.%I, $1)).%I', col, p_table, col);
  end loop;
  if coalesce(array_length(sets, 1), 0) = 0 then raise exception 'update vacio'; end if;
  q := format('update public.%I set %s where %s returning to_jsonb(public.%I.*)', p_table, array_to_string(sets, ','), array_to_string(wh, ' and '), p_table);
  execute q using p_row, p_match into rec;
  return rec;
end
$function$;

revoke all on function public.app_beta_write(text, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.app_beta_write(text, text, text, jsonb, jsonb) to service_role;

commit;
