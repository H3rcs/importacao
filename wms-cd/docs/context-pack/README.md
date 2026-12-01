# WMS Context Pack — Especificação Enterprise Clean-Room

Pacote completo de engenharia de software para construção de um **WMS (Warehouse Management System)** modular de nível industrial, voltado a Centros de Distribuição atacadistas/distribuidores (caixa fechada + fracionado, conferência por carga/rota, NF-e 4.00, coletores RF/Android e impressão térmica ZPL II).

## Estrutura do Pacote

| Arquivo | Função |
| :--- | :--- |
| `CLAUDE.md` | Constituição do projeto, invariantes arquiteturais e protocolo de execução por fases |
| `PROMPTS_CLAUDE.md` | Prompt Mestre + sequência exata de prompts (Fases 0 a 6) para guiar o Claude |
| `docker-compose.yml` | Ambiente pronto com PostgreSQL 16 + Redis 7 |
| `01_wms_engine.sql` | Schema Core (endereçamento 4D, norma logística, LPNs, Quants físicos, Kardex double-entry, Outbox/Inbox, RBAC, Auditoria) + 3 funções PL/pgSQL blindadas |
| `02_test_wms_engine.sql` | Bateria de asserções SQL (idempotência, bloqueio saldo negativo, árvore LPN, expedição) |
| `03_replenishment_query.sql` | Motor de cálculo de ressuprimento automático Min/Max (Pulmão -> Picking) |
| `04_schema_operations.sql` | Portaria/Docas, Cross-Ref Fornecedor, NF-e 4.00, Conferência Cega, Cargas, Ondas, Alocações, Volumes, Kits (BOM), Inventário Cíclico, RMA, Vale-Palete e LMS |
| `05_allocation_and_shortpick.sql` | Alocação FEFO/FIFO com quebra Caixa vs. Fracionado + Cascata atômica de Ruptura (Short-Pick) |
| `06_algorithms_and_math.md` | Matemática de Slotting (COI), Roteirização S-Shape/Return, Cubagem/Peso/LIFO e Eficiência LMS |
| `07_parsers_gs1_nfe.ts` | Parser TypeScript GS1-128 / EAN / DUN-14 / Balança + Mapa de armadilhas XML NF-e 4.00 |
| `08_zpl_print_bridge.ts` | Spooler TCP Raw porta 9100 + Templates ZPL II (Endereço, LPN/Palete, Expedição, Avaria) |
| `09_edge_cases_and_fsm.md` | Matriz de Guerra (15 exceções reais de CD) + Máquinas de Estado permitidas |
| `10_stress_and_audit.sql` | Prova matemática Double-Entry (Ledger vs. Quants = 0 drift) + Script `pgbench` (50 threads) |
| `11_rbac_and_rf_auth.md` | Login por Crachá + PIN, Supervisor Override, Matriz RBAC e Códigos Semânticos de Coletor |
| `12_rf_hid_scanner_and_offline.ts` | Captura global de leitor HID, Web Audio API offline e Fila Idempotente IndexedDB |
| `13_kpis_control_tower.sql` | Views em tempo real: Situação de Carga, Dock-to-Stock, IRA e Eficiência LMS |
| `14_infra_disaster_and_cutover.md` | Topologia Local-First LAN + Backup PITR + Plano de Cutover em 4 semanas |
| `15_segregation_and_recall.sql` | Matriz de incompatibilidade química/sanitária + Recall instantâneo de lote |
| `16_assets_scales_and_wcs.ts` | Leitor de balança industrial TCP (filtro de estabilidade) + Vale-Palete + Telegrama WCS |
| `17_api_and_outbox_worker.md` | Contrato REST/WebSocket `/api/v1` + Outbox Worker (Backoff exponencial + DLQ) |
| `18_postgres_tuning_and_partitioning.sql` | HOT Updates (`fillfactor`), particionamento mensal do Kardex e alertas de saúde do banco |
| `19_operacao_local_TEMPLATE.md` | **PREENCHER ANTES DE CODAR:** dados específicos da sua operação (endereços, planilhas, etiquetas, MVP) |

## Como Usar em 3 Passos
1. Extraia este ZIP em uma pasta local do seu projeto.
2. Preencha o arquivo `19_operacao_local_TEMPLATE.md` (renomeando para `19_operacao_local.md`) com os detalhes da sua rotina operacional.
3. Abra a pasta no **Claude Code** (ou suba os arquivos em um **Claude Project**) e envie os prompts de `PROMPTS_CLAUDE.md`, **uma fase por vez**.
