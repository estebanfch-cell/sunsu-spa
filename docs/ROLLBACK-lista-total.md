# Rollback — lista de tickets = detalle (10/12/2026)

Cambia solo la API (Edge Function `api`); no toca datos, esquema, HTML ni caché del front.

Archivos: `ticket_lineas_reglas.ts` (nuevo), `ticket_lista_card.ts`, `tickets_lista_api.ts`, `tickets_beta_api.ts`
(solo mueve `cortesiasDe`/`asignarCobradoGift`/`armar` al archivo nuevo y exporta `lineasDe`), `voucher_ocr_api.ts`.

Para deshacer: redesplegar la versión anterior de `api` (v665 al momento de abrir este PR) desde el commit de main previo:
`git checkout <sha-main-previo> && supabase functions deploy api --project-ref heuolwxyxoezkewyufrl`
(o `git revert <merge-commit>` del PR y desplegar). No hay migraciones que revertir.

Qué volvería: la lista mostraría otra vez $3 en ventas de gift card, cortesías a precio de catálogo y no usaría la factura Migo.
