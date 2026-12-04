# 09 — Matriz de Guerra (15 Exceções Reais) e Máquinas de Estado

## 15 Exceções Obrigatórias no Chão de CD
1. **Cancelamento com separação em andamento:** Tarefas `PENDING` viram `CANCELLED` (liberando `qty_reserved`); tarefas `COMPLETED` geram tarefa automática de `PUTBACK` devolvendo o item da bancada para o endereço de origem.
2. **Desconsolidação (Palete -> Caixa -> Unidade):** Movimento atômico debitando do `lpn_id` pai e creditando no picking (`lpn_id = NULL`), mantendo rastro de lote/origem.
3. **Devolução parcial do motorista (RMA):** Cria `rma_returns` + movimento `VIRTUAL/CUSTOMER -> QC_HOLD` (`status = 'QC_HOLD'`). Só após vistoria decide `RESTOCK`, `REWORK` ou `SCRAP`.
4. **Divergência de peso no Packing:** Se `ABS(actual_weight_g - theoretical_weight_g)` exceder tolerância (ex: 3% ou peso do item mais leve), bloqueia fechamento e exige conferência item a item.
5. **Cross-Docking Oportunista:** Ao bipar SKU na doca de recebimento, verifica déficit urgente em `outbound_order_lines`; se houver, desvia LPN direto para `SHIPPING_DOCK`.
6. **Reentrega (cliente fechado):** Volumes retornam para `STAGING_REDELIVERY` mantendo os mesmos LPNs/etiquetas e ficam elegíveis para vínculo a uma nova `shipment_load`.
7. **Múltiplos EANs no mesmo SKU:** `product_packaging` aceita N barcodes diferentes apontando para o mesmo `product_id`.
8. **Mistura de lotes no mesmo endereço:** Controlado por `locations.allow_mixed_lots`; se houver >1 lote ativo, o coletor exige confirmação de lote no bipe.
9. **Avaria descoberta pelo empilhadeirista:** Botão `REPORTAR AVARIA` troca `AVAILABLE -> DAMAGED` via `fn_execute_stock_move`, imprime `zplQuarantineLabel` e exige motivo.
10. **Abandono de tarefa / troca de turno:** Coordenador pode desatribuir tarefa `ASSIGNED` ou dividir tarefa parcialmente bipada em concluída + residual `PENDING`.
11. **Endereço zerou durante picking:** Gatilho automático abre `cycle_count_tasks` (`trigger_source = 'ZERO_BALANCE'`).
12. **Venda de Kit/Combo (BOM):** Na importação, explode `product_bom` nos componentes físicos preservando `parent_kit_line_id`.
13. **Cliente que não aceita parcial (`allow_partial_ship = FALSE`):** Qualquer `SHORT_PICK` sem saldo no pulmão segura o pedido em `HOLD_PARTIAL_BLOCKED`.
14. **Trava de carregamento na doca:** `DISPATCHED` bloqueado enquanto houver `outbound_packages` com `loaded_at IS NULL`, salvo `SUPERVISOR_OVERRIDE` (Crachá+PIN + justificativa).
15. **Queda total de Wi-Fi no corredor:** PWA opera sobre cache local da tarefa e enfileira eventos com `Idempotency-Key` em IndexedDB (`12_rf_hid_scanner_and_offline.ts`).

## Transições FSM Permitidas (Proibir Saltos Ilegais na API)
- **`inbound_receipts`:** `IMPORTED -> CHECKED_IN -> COUNTING_1 -> (COMPLETED | DIVERGENT_RECOUNT -> COUNTING_2 -> PENDING_FISCAL_APPROVAL -> COMPLETED | REJECTED)`
- **`shipment_loads`:** `PLANNED -> WAVED -> PICKING -> PACKING -> STAGED -> LOADING -> DISPATCHED` (cancelamento permitido somente até `STAGED`).
- **`warehouse_tasks`:** `PENDING -> ASSIGNED -> IN_PROGRESS -> (COMPLETED | SHORTED)` (`ASSIGNED -> PENDING` apenas via desatribuição explícita).
