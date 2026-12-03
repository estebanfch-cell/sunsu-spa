-- Salida automática: además de :25/:40/:55, corre a :05 de cada hora
-- (incluye 21:05 America/Guayaquil = 02:05 UTC). El cierre de un día
-- abierto se aplica después de las 21:00 Ecuador, a la hora de fin del
-- horario (máximo 21:00). Los turnos de días anteriores se cierran en
-- cualquier corrida o al marcar/abrir al día siguiente.
-- Idempotente.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'asis-cierre-automatico') then
    update cron.job
       set schedule = '5,25,40,55 * * * *',
           command = 'select public.asis_cierre_automatico_cron()',
           active = true
     where jobname = 'asis-cierre-automatico';
  else
    perform cron.schedule('asis-cierre-automatico', '5,25,40,55 * * * *', 'select public.asis_cierre_automatico_cron()');
  end if;
end $$;
