# Prompts Prontos para Enviar ao Claude (Claude Code ou Claude Projects)

> **Regra de Ouro:** Nunca peça para o Claude construir tudo de uma vez. Envie **1 fase por vez**, validando os testes antes de avançar para a próxima.

---

## PROMPT 0 — Kickoff & Plano de Execução (Envie Primeiro)

```text
Você é o Arquiteto Principal e Engenheiro Staff responsável por construir nosso WMS modular do zero (clean-room) usando o pacote técnico desta pasta (`CLAUDE.md`, `01` a `19`).

ANTES DE ESCREVER QUALQUER CÓDIGO DE APLICAÇÃO:
1. Leia `CLAUDE.md`, `README.md` e `19_operacao_local.md` (se ainda estiver como TEMPLATE, me faça apenas as 3 perguntas essenciais para fechar stack e escopo do MVP).
2. Confirme que você entendeu todas as invariantes invioláveis (Double-Entry, quants apenas físicos, lock determinístico, LPN recursivo, Idempotency-Key, Transactional Outbox e auditoria append-only).
3. Proponha a árvore exata de diretórios do monorepo (`backend/`, `web-control-tower/`, `rf-pwa/`, `print-bridge/`, `db/migrations/`) e um plano de execução em 6 fases testáveis.
4. Aguarde meu "APROVADO" antes de iniciar a Fase 1.
```

---

## PROMPT 1 — Fase 1: Infraestrutura, Banco PostgreSQL 16 e Prova de Fogo

```text
APROVADO. Execute a FASE 1 (Fundação de Banco e Motor Core):
1. Configure o monorepo com `docker-compose.yml` (PostgreSQL 16 + Redis 7) e organize as migrations oficiais incorporando `01_wms_engine.sql`, `04_schema_operations.sql`, `05_allocation_and_shortpick.sql`, `13_kpis_control_tower.sql`, `15_segregation_and_recall.sql` e `18_postgres_tuning_and_partitioning.sql` (sem quebrar nenhuma constraint ou ordem de dependência).
2. Suba o PostgreSQL no Docker, aplique todas as migrations e execute `02_test_wms_engine.sql`.
3. Execute a query de invariante contábil de `10_stress_and_audit.sql` e comprove que retorna ZERO linhas de drift.
4. Crie um script de seed realista (`db/seed_dev.sql`) com 1 armazém, 4 locais virtuais, 20 endereços (com `pick_sequence` S-Shape e dígito verificador), 15 produtos (com caixa máster + unidade), usuários de cada papel RBAC e 2 cargas de teste.
5. Só encerre a Fase 1 após rodar tudo e me mostrar o output real dos testes passando.
```

---

## PROMPT 2 — Fase 2: Backend API Core + Auth Crachá/PIN + Importador Local

```text
Execute a FASE 2 (Backend API Core, Auth RF e Importação):
Leia `11_rbac_and_rf_auth.md`, `17_api_and_outbox_worker.md`, `07_parsers_gs1_nfe.ts` e `19_operacao_local.md`.
1. Implemente a API `/api/v1` com:
   - Autenticação RF por Crachá + PIN (`POST /rf/auth/badge-login`) e Elevação Temporária (`POST /rf/auth/supervisor-override`), gravando `audit_logs`.
   - Middleware RBAC por papel e middleware obrigatório de `Idempotency-Key` nas rotas mutáveis de coletor.
   - Endpoints de Inventário (`POST /inventory/move`, `POST /inventory/lpn/:id/move-tree`, `POST /inventory/recall`).
   - Importador idempotente (`integration_inbox`) para subir Cargas/Pedidos/Produtos a partir do layout de `19_operacao_local.md` (CSV/XLSX) e parser XML NF-e 4.00.
   - Worker assíncrono do `integration_outbox` com `SKIP LOCKED`, backoff exponencial e DLQ.
2. Escreva testes automatizados (Jest/Vitest ou Pytest) cobrindo: bipe duplicado (idempotência), concorrência simultânea sem saldo negativo, bloqueio RBAC e supervisor override.
3. Rode todos os testes e me mostre o relatório de execução.
```

---

## PROMPT 3 — Fase 3: Motor de Ondas, Picking, Packing, Trava de Doca e ZPL Bridge

```text
Execute a FASE 3 (Fluxo Operacional Completo + Impressão ZPL):
Leia `03_replenishment_query.sql`, `05_allocation_and_shortpick.sql`, `06_algorithms_and_math.md`, `08_zpl_print_bridge.ts` e `09_edge_cases_and_fsm.md`.
1. Implemente os serviços e endpoints de:
   - Liberação de Onda (`POST /waves/:id/release`) chamando `fn_allocate_order_line` com quebra automática Caixa Fechada vs. Fracionado + disparo de ressuprimento preventivo/corretivo.
   - Execução de Picking (`claim`, `confirm`, `short-pick` chamando `fn_report_short_pick`).
   - Packing/Conferência de Volumes com validação de peso teórico vs. real e geração de etiqueta ZPL (`zplShippingVolumeLabel`).
   - Carregamento na Doca (`scan-load-volume` com aviso de sequência LIFO) e trava rígida de `DISPATCHED` (exigindo 100% dos volumes bipados ou `supervisor-override`).
   - Serviço standalone `print-bridge/` pronto para despachar ZPL via TCP porta 9100 (com modo simulador/preview em desenvolvimento para testarmos sem impressora física ligada).
2. Garanta todas as travas de máquina de estado (FSM) de `09_edge_cases_and_fsm.md`.
3. Crie um teste de ponta a ponta (E2E) simulando o ciclo completo: Recebimento -> Putaway -> Onda -> Picking (com 1 ruptura) -> Packing -> Trava de Doca -> Dispatch -> Auditoria `10_stress_and_audit.sql` com ZERO drift.
```

---

## PROMPT 4 — Fase 4: PWA do Coletor (RF / Android + Offline + Áudio)

```text
Execute a FASE 4 (Frontend Coletor PWA):
Leia `11_rbac_and_rf_auth.md`, `12_rf_hid_scanner_and_offline.ts` e `07_parsers_gs1_nfe.ts`.
1. Construa o PWA `rf-pwa/` otimizado para telas móveis e coletores industriais (botões >= 56px, alto contraste, foco automático, zero digitação desnecessária).
2. Integre `attachGlobalHidScanner` (leitor Bluetooth/USB HID), fallback de câmera (`html5-qrcode`), `parseWarehouseScan` (GS1-128/EAN/DUN-14) e `rfFeedback` (Web Audio API com tela vermelha bloqueante em `BLOCKING_ERROR`).
3. Implemente as telas de chão:
   - Login por Crachá + PIN
   - Recebimento / Conferência Cega (nunca exibe quantidade esperada da NF-e)
   - Separação Guiada (mostra endereço + dígito verificador + botão Ruptura)
   - Conferência de Expedição / Fechamento de Volume + Impressão ZPL
   - Carregamento de Doca (com indicador de progresso `X/Y volumes` e modal de Supervisor Override)
   - Inventário Cíclico e Reporte Rápido de Avaria
4. Integre a fila offline IndexedDB (`enqueueRfAction` / `drainOfflineQueue`) com indicador visual de status de sincronização no topo da tela.
```

---

## PROMPT 5 — Fase 5: Torre de Controle Web (Painel Gestor em Tempo Real)

```text
Execute a FASE 5 (Torre de Controle Web):
Leia `13_kpis_control_tower.sql` e `17_api_and_outbox_worker.md`.
1. Construa `web-control-tower/` (React + TypeScript + Tailwind CSS, design limpo de alto contraste, modo claro profissional).
2. Conecte via WebSocket (`/ws/control-tower`) + REST às views reais do banco:
   - **Dashboard de Cargas & Docas:** barra de progresso (`% Separado`, `% Conferido`, `% Carregado`), alerta vermelho de atraso e botão de liberar onda.
   - **Central de Exceções em Tempo Real:** rupturas (`SHORT_PICK`), ressuprimento urgente, inventários pendentes de aprovação de alçada e eventos em DLQ no Outbox.
   - **Recebimento NF-e:** upload de XML, painel de divergências de conferência cega e gestão de cross-ref de fornecedor.
   - **Rastreabilidade & Recall:** busca por SKU/Lote/LPN com linha do tempo do Kardex (`stock_moves`) e botão de Recall Instantâneo (`fn_execute_lot_recall`).
   - **KPIs:** Dock-to-Stock, Acuracidade (IRA), Eficiência de Operadores (LMS) e Saúde do Banco (`vw_db_health_alerts`).
```

---

## PROMPT 6 — Fase 6: Hardening, Estresse Concorrente e Empacotamento de Produção

```text
Execute a FASE 6 (Blindagem de Produção e Cutover):
Leia `10_stress_and_audit.sql`, `14_infra_disaster_and_cutover.md` e `18_postgres_tuning_and_partitioning.sql`.
1. Rode teste de estresse concorrente simulando 50 operadores simultâneos no mesmo SKU/endereço e valide: 0 deadlocks, 0 saldos negativos e 0 linhas de drift na auditoria contábil.
2. Crie scripts automatizados de backup/restore PostgreSQL (compatíveis com Linux/Windows) e arquivo `docker-compose.prod.yml` preparado para servidor LAN local-first.
3. Gere um guia curto `DEPLOY_CD.md` com o checklist da Semana 1 a Semana 4 de implantação no CD.
```
