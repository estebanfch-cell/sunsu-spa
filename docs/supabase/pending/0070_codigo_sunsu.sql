-- NO APLICADO. Pendiente de que Emilia apruebe el diseño de la etiqueta.
-- Este archivo no se ejecutó contra producción (heuolwxyxoezkewyufrl).
-- No desplegar la Edge Function junto con esto.
--
-- Asigna erp_productos.codigo_sunsu = SKU canónico de Migo (catalogo.sku),
-- p. ej. SUNSU-HT-001. El código de fábrica NO se toca:
--   erp_productos.codigo_barras se deja igual (también si termina en «.0»).
--   cabina_inventario.codigo_barras se deja igual.
-- Servicios (SUNSU-02), paquetes, gift cards e INV no entran.
--
-- Catálogo publicado el 2026-12-04 (hoja 📦 CATÁLOGO, la misma que espeja catalogo):
--   87 filas tipo=PRODUCTO, todas con SKU SUNSU-{HT|ML|AS|VK|PH|JN|SU|BV}-###.
--   0 sin SKU, 0 con SKU que no calza. 62 activas, 25 inactivas (ACTIVO=FALSE).
--   Prefijos: VK 17, ML 15, HT 14, PH 12, AS 10, JN 9, SU 9, BV 1.
--   El conteo de 86 que se recordaba quedó en 87 en la hoja de hoy.
-- Las 25 inactivas SÍ reciben código (el stock viejo también se etiqueta).
-- Para dejarlas fuera, agrega `and c.activo is not false` al primer update.
--
-- Al correrlo, los SELECT del final listan lo que no calzó en erp_productos
-- (un SKU de la hoja sin ficha, o una ficha cuyo SKU no es SUNSU-XX-###).

alter table public.erp_productos add column if not exists codigo_sunsu text;

comment on column public.erp_productos.codigo_sunsu is
  'Código Sunsu para la pistola y para Migo (SUNSU-HT-001). Igual a catalogo.sku. No reemplaza codigo_barras de fábrica.';

create unique index if not exists erp_productos_codigo_sunsu_uidx
  on public.erp_productos (codigo_sunsu)
  where codigo_sunsu is not null and codigo_sunsu <> '' and beta_eliminado_at is null;

-- 1) La fuente es catalogo.sku de las filas tipo PRODUCTO.
update public.erp_productos p
set codigo_sunsu = c.sku_norm
from (
  select distinct on (code)
    upper(regexp_replace(trim(sku), '^SUNSU-', '')) as code,
    upper(trim(sku)) as sku_norm
  from public.catalogo
  where upper(trim(coalesce(tipo, ''))) = 'PRODUCTO'
    and upper(trim(sku)) ~ '^SUNSU-[A-Z]{2,3}-[0-9]{3}$'
    and upper(trim(sku)) !~ '^SUNSU-(INV|AC|PQ|GC)-'
  order by code, activo desc nulls last, sheet_row
) c
where upper(regexp_replace(trim(p.sku), '^SUNSU-', '')) = c.code
  and coalesce(p.clase, 'producto') = 'producto'
  and p.beta_eliminado_at is null
  and (p.codigo_sunsu is null or btrim(p.codigo_sunsu) = '' or upper(btrim(p.codigo_sunsu)) = c.sku_norm)
  and not exists (
    select 1 from public.erp_productos o
    where o.id <> p.id and o.beta_eliminado_at is null and upper(btrim(o.codigo_sunsu)) = c.sku_norm
  );

-- 2) Fichas de producto cuyo SKU ya es XX-### o SUNSU-XX-### y la hoja no las trajo.
update public.erp_productos p
set codigo_sunsu = 'SUNSU-' || upper(regexp_replace(trim(p.sku), '^SUNSU-', ''))
where coalesce(p.clase, 'producto') = 'producto'
  and p.beta_eliminado_at is null
  and (p.codigo_sunsu is null or btrim(p.codigo_sunsu) = '')
  and upper(regexp_replace(trim(p.sku), '^SUNSU-', '')) ~ '^[A-Z]{2,3}-[0-9]{3}$'
  and upper(regexp_replace(trim(p.sku), '^SUNSU-', '')) !~ '^(INV|AC|PQ|GC)-'
  and not exists (
    select 1 from public.erp_productos o
    where o.id <> p.id
      and o.beta_eliminado_at is null
      and upper(btrim(o.codigo_sunsu)) = 'SUNSU-' || upper(regexp_replace(trim(p.sku), '^SUNSU-', ''))
  );

-- Informe (solo lectura).
select 'con_codigo_sunsu' as que, count(*) as n
from public.erp_productos
where beta_eliminado_at is null and coalesce(codigo_sunsu, '') <> '';

select 'catalogo_producto_sin_ficha' as que, c.sku, c.producto_servicio, c.activo
from public.catalogo c
where upper(trim(coalesce(c.tipo, ''))) = 'PRODUCTO'
  and upper(trim(c.sku)) ~ '^SUNSU-[A-Z]{2,3}-[0-9]{3}$'
  and not exists (
    select 1 from public.erp_productos p
    where p.beta_eliminado_at is null
      and upper(regexp_replace(trim(p.sku), '^SUNSU-', '')) = upper(regexp_replace(trim(c.sku), '^SUNSU-', ''))
  )
order by c.sku;

select 'ficha_producto_sin_codigo_sunsu' as que, p.sku, p.nombre, p.clase, p.activo
from public.erp_productos p
where p.beta_eliminado_at is null
  and coalesce(p.clase, 'producto') = 'producto'
  and coalesce(p.codigo_sunsu, '') = ''
order by p.sku;
