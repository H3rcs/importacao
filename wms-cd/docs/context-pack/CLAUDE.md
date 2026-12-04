# CLAUDE.md — Constituição Mestra de Engenharia WMS (Enterprise Clean-Room)

## Missão
Construir um WMS (Warehouse Management System) modular, de nível industrial, voltado para Centros de Distribuição atacadistas/distribuidores de alto giro (expedição em caixa fechada e fracionada, conferência por carga/rota, recebimento NF-e 4.00, rastreabilidade por lote/validade e operação via coletor de dados RF/Android).

## Invariantes Arquiteturais (PROIBIDO VIOLAR)
1. **Contabilidade de Partidas Dobradas (Double-Entry Inventory):**
   - É PROIBIDO fazer `UPDATE` direto em `stock_quants.qty_on_hand` fora da função atômica `fn_execute_stock_move`.
   - Toda variação de estoque é uma transferência imutável em `stock_moves` de `source_location_id` para `dest_location_id`.
   - **`stock_moves`** registra origem e destino (inclusive locais virtuais: `SUPPLIER`, `CUSTOMER`, `INVENTORY_LOSS`, `SCRAP`).
   - **`stock_quants`** materializa saldo **exclusivamente de locais físicos (`is_virtual = FALSE`)**, garantindo `CHECK (qty_on_hand >= 0 AND qty_reserved >= 0 AND qty_reserved <= qty_on_hand)`.
2. **Controle Rigoroso de Concorrência (ACID & Zero Deadlock):**
   - Toda mutação de estoque trava linhas em `stock_quants` via `SELECT ... FOR UPDATE` em ordem determinística (`ORDER BY location_id ASC, status ASC`).
   - Toda reivindicação de tarefa de chão usa `SELECT ... FOR UPDATE SKIP LOCKED` (`fn_claim_next_task`).
   - Status de qualidade (`AVAILABLE`, `DAMAGED`, `QC_HOLD`, `EXPIRED`, `BLOCKED`) faz parte da chave única de `stock_quants`, permitindo bloquear caixas avariadas mesmo sem controle de lote.
3. **Integridade de LPN (Zero Split-Brain):**
   - Paletes, caixas e gaiolas (`lpns`) suportam aninhamento (`parent_lpn_id`).
   - Mover um LPN DEVE chamar `fn_move_lpn_tree`, que move o LPN pai, sub-LPNs e todos os `stock_quants` internos na mesma transação atômica.
4. **Idempotência Obrigatória no Coletor:**
   - Todo endpoint acionado por coletor exige header `Idempotency-Key` (UUIDv4 gerado no cliente). Retries por queda de Wi-Fi retornam o resultado original sem duplicar movimentações.
5. **Auditoria de Alta Vazão Sem Lock Contention:**
   - `audit_logs` é estritamente `APPEND-ONLY` (sem UPDATE/DELETE na aplicação), sem trava global síncrona de `prev_hash`. Selagem criptográfica (hash em lote / Merkle root) roda de forma assíncrona em janelas fechadas (`audit_seal_batches`).
6. **Integração ERP Assíncrona (Transactional Outbox + Inbox):**
   - Nunca fazer chamadas HTTP síncronas ao ERP dentro de uma transação de bipe. Gravar eventos em `integration_outbox` na mesma transação SQL e despachar via worker com backoff exponencial e DLQ.
7. **Separação Estrita de Fluxos e Impressão Direta:**
   - Separação (`PICK`), Conferência/Embalagem (`PACK`) e Carregamento/Expedição (`LOAD/SHIP`) são telas e estágios independentes.
   - Impressão térmica usa ZPL II puro via ponte local TCP porta `9100` (`08_zpl_print_bridge.ts`).

## Arquitetura & Stack
- **Banco de Dados:** PostgreSQL 16+ (obrigatório — nunca substituir por SQLite em produção).
- **Fila / Cache / PubSub:** Redis 7+.
- **Backend API:** TypeScript (Fastify + Drizzle/pg) OU Python (FastAPI + SQLAlchemy 2.0 async) — confirmar com o usuário na Fase 0 ou seguir o indicado em `19_operacao_local.md`.
- **Frontend Torre de Controle:** React + TypeScript + Tailwind CSS (UI limpa, alto contraste, modo claro profissional, atalhos de teclado).
- **Frontend Coletor (RF):** PWA responsivo otimizado para coletores Android / celular + leitor HID Bluetooth/USB (`12_rf_hid_scanner_and_offline.ts`).

## Protocolo de Execução (Obrigatório)
- **Execução estritamente faseada:** Nunca gere todo o sistema de uma vez. Trabalhe uma Fase por vez conforme `PROMPTS_CLAUDE.md`.
- **Contrato antes de código:** Antes de codificar cada módulo, apresente o contrato de rotas/payloads e os casos de borda cobertos (consultando `09_edge_cases_and_fsm.md`).
- **TDD & Prova Real:** Nenhuma fase é considerada concluída sem rodar as migrations no PostgreSQL 16 (Docker), passar `02_test_wms_engine.sql`, zerar a query de auditoria `10_stress_and_audit.sql` e passar testes unitários/integração da fase.
- **Economia de contexto:** Leia apenas os arquivos relevantes para a fase atual antes de editar código; evite reescrever arquivos inteiros quando um diff cirúrgico resolver.
