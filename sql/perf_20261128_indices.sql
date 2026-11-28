-- 28/11 (app lenta / envío colgado TK-SO-2037). Solo índices nuevos: no cambia datos.
-- Llave de envío: el mismo envío nunca crea dos tickets.
create unique index if not exists tickets_orig_idem_uq on public.tickets ((orig->>'idem')) where (orig ? 'idem');
-- Búsqueda de duplicados por cédula al enviar (consultar tickets id_3 in (...)).
create index if not exists tickets_id_3_idx on public.tickets (id_3);
