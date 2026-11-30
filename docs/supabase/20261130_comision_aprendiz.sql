-- Rampa de comisión para cosmetóloga aprendiz (Emilia t1012u).
-- Aditivo: no borra columnas ni reordena las que ya salen.
-- El factor se aplica en la Edge Function api (calcularCiclo / Comisiones / rol / ticket),
-- desde el ciclo que abre el 2026-11-26. Los ciclos cerrados no se tocan.

alter table public.cosmetologas
  add column if not exists aprendiz boolean not null default false,
  add column if not exists fecha_inicio_aprendiz date;

comment on column public.cosmetologas.aprendiz is
  'true = esta persona es aprendiz: todas sus comisiones (faciales, paquetes, productos, extras) se pagan al % del trimestre, desde el ciclo 26-nov-2026.';
comment on column public.cosmetologas.fecha_inicio_aprendiz is
  'Fecha de ingreso como aprendiz. Cada venta usa el % del trimestre de su fecha de atención. Año 1: 12.5/25/37.5/50%. Año 2: 62.5/75/87.5/100%.';

-- Evelyn: fecha de ingreso confirmada en rol/RRHH (Emilia, 2026-11-26: trabajó desde el 2 nov).
update public.cosmetologas
   set aprendiz = true,
       fecha_inicio_aprendiz = '2026-11-02',
       updated_at = now()
 where (id = 'evelyn' or nombre ilike 'evelyn%')
   and (
     aprendiz is distinct from true
     or fecha_inicio_aprendiz is distinct from date '2026-11-02'
   );
