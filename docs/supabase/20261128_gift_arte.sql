-- Gift card digital «Navidad 2026»: arte elegido (normal / navidad2026). Aditivo: una columna nueva con default.
-- Las gift cards que ya existían quedan en 'normal'. No borra ni cambia datos.
alter table public.beta_gift_ajustes add column if not exists arte text not null default 'normal';
