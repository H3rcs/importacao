# 17 — Contrato REST / WebSocket e Worker do Transactional Outbox

## 1. Endpoints REST (`/api/v1`)
- **Auth RF:** `POST /rf/auth/badge-login`, `POST /rf/auth/supervisor-override`, `POST /rf/auth/revoke/:sessionId`
- **Inbound:** `POST /inbound/nfe/upload-xml`, `POST /inbound/:id/blind-count`, `POST /inbound/:id/finalize`
- **Inventory & LPN:** `POST /inventory/move` (exige `Idempotency-Key`), `POST /inventory/lpn/:id/move-tree`, `POST /inventory/recall`
- **Waves & Picking:** `POST /waves/:id/release`, `POST /rf/tasks/claim`, `POST /rf/tasks/:id/confirm`, `POST /rf/tasks/:id/short-pick`
- **Packing & Shipping:** `POST /packing/orders/:id/scan-item`, `POST /packing/packages/:id/seal`, `POST /loads/:id/scan-load-volume`, `POST /loads/:id/dispatch`
- **Cycle Count:** `POST /cycle-counts/:id/submit`, `POST /cycle-counts/:id/approve`
- **Importador Local (ERP/Planilhas):** `POST /integrations/import/loads`, `POST /integrations/import/products`
- **Torre de Controle (WS `/ws/control-tower`):** `LOAD_PROGRESS_UPDATED`, `SHORT_PICK_ALERT`, `REPLENISH_URGENT`, `PRINTER_OFFLINE`, `OUTBOX_LAG_ALERT`.

## 2. Outbox Worker (Integração ERP Resiliente)
1. Query segura: `SELECT * FROM integration_outbox WHERE published = FALSE AND status = 'PENDING' AND next_retry_at <= NOW() ORDER BY id ASC LIMIT 50 FOR UPDATE SKIP LOCKED`.
2. Backoff exponencial: `next_retry_at = NOW() + (2 ^ attempts) * interval '15 seconds'`.
3. Dead Letter Queue (DLQ): após 8 falhas consecutivas -> `status = 'DEAD_LETTER'` + alerta na Torre de Controle.
4. Segurança: enviar headers `X-WMS-Event-Id` e `X-WMS-Signature` (HMAC-SHA256).
