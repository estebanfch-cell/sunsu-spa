-- 19/12/2026. Índices de rendimiento para cortar timeouts 57014 / HTTP 503.
--
-- NO se ejecuta desde el despliegue de la app ni desde este PR.
-- Correr A MANO en el SQL editor del proyecto Supabase, FUERA DE HORARIO.
-- CREATE INDEX CONCURRENTLY no puede ir dentro de una transacción (BEGIN/COMMIT)
-- ni dentro de un bloque DO. Si el editor envuelve el script, correr cada
-- CREATE INDEX CONCURRENTLY por separado.
-- Es idempotente: IF NOT EXISTS. No cambia datos. No toca master. No hace deploy.
--
-- Deshacer: DROP INDEX CONCURRENTLY IF EXISTS <nombre>;

-- Metadatos de PDFs / fotos por kind (migo_cuadre lista factura_migo sin data_b64).
create index concurrently if not exists app_archivos_kind_idx
  on public.app_archivos (kind);

-- Bandeja de solicitudes pendientes (aprobaciones_pendientes / getSolicitudes).
create index concurrently if not exists solicitudes_cambio_estado_solo_idx
  on public.solicitudes_cambio (estado);

-- Trabajos que el puente DYMO reclama (dymo_bridge_reclamar): solo pendientes.
create index concurrently if not exists dymo_print_jobs_pendientes_idx
  on public.dymo_print_jobs (status, created_at)
  where status in ('pending', 'pendiente', 'queued');

analyze public.tickets;
analyze public.beta_migo_lineas;
analyze public.asistencia_marcajes;
analyze public.paquetes;
analyze public.clientas_registro;
analyze public.erp_productos;
analyze public.solicitudes_cambio;
analyze public.dymo_print_jobs;
analyze public.app_archivos;
analyze public.beta_clientes;
