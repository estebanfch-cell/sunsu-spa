-- DEV-102 (Emilia t1192u): el efectivo de cada factura Migo entra una sola vez a la caja chica (ref MIGO:<n>).
create unique index if not exists beta_caja_mov_ref_migo_uq on public.beta_caja_movimientos (ref) where ref like 'MIGO:%';
