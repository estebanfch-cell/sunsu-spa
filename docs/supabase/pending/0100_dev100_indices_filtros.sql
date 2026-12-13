-- DEV-100 (Emilia 12/12/2026, «arregla de profundo»): índices para las consultas filtradas que reemplazan las lecturas de tablas completas.
-- Solo agrega índices (no cambia datos). Deshacer: DROP INDEX IF EXISTS <nombre>;
create index if not exists asistencia_marcajes_ts_idx on public.asistencia_marcajes (ts);
create index if not exists envios_tarjetas_clave_idx on public.envios_tarjetas (clave);
create index if not exists envios_tarjetas_cedula_idx on public.envios_tarjetas (cedula);
create index if not exists tickets_anulado_idx on public.tickets ((orig->>'anulado')) where (orig->>'anulado') = 'true';
create index if not exists tickets_subido_tarde_idx on public.tickets ((orig->>'subido_tarde')) where (orig->>'subido_tarde') = 'true';
create index if not exists erp_movimientos_bodega_idx on public.erp_movimientos (bodega_id);
create index if not exists beta_ticket_flags_clave_idx on public.beta_ticket_flags (ticket_clave) where (not resuelto);
