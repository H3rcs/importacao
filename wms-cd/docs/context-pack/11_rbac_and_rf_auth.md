# 11 — Autenticação RF (Crachá + PIN), Matriz RBAC e Erros Semânticos

## 1. Autenticação Rápida no Coletor
- **Login:** Bipe do crachá (`badge_code`) + PIN numérico (4 a 6 dígitos).
- **Vínculo de sessão:** `(user_id, device_id)` em `rf_sessions`, revogável instantaneamente pelo coordenador na Torre de Controle.
- **Supervisor Override:** Modal de elevação pontual onde o coordenador bipa o próprio crachá + PIN na tela do operador para autorizar 1 ação crítica, registrando `actor_id` e `approved_by` em `audit_logs` sem deslogar o operador.

## 2. Matriz RBAC
| Papel | Permitido | Bloqueado / Exige Alçada |
| :--- | :--- | :--- |
| `RECEIVER` | Check-in NF-e, conferência cega (rodada 1), impressão LPN, avaria | Não vê `expected_base_qty`; não aprova divergência fiscal |
| `FORKLIFT` | Putaway, ressuprimento, mover LPN árvore | Sem ajuste manual de saldo; sem fechar expedição |
| `PICKER` | `fn_claim_next_task`, bipar picking, `SHORT_PICK` | Não altera saldo; não escolhe tarefa fora da fila |
| `PACKER` | Conferência, fechar volumes, pesagem, etiqueta ZPL, carregar doca | Sem override de embarque incompleto ou peso divergente |
| `AUDITOR` | `cycle_count_tasks`, bloqueio preventivo de endereço | Ajustes acima do teto vão para `PENDING_APPROVAL` |
| `COORDINATOR` | Liberar ondas, aprovar inventário, override embarque, liberar tarefas | Sem alterar `stock_moves` ou apagar logs |
| `ADMIN` | Cadastros estruturais, impressoras, ERP, usuários | Mesma regra de imutabilidade no ledger |

## 3. Contrato Semântico de Resposta RF
Toda resposta de erro ou confirmação para o PWA deve trazer `severity`:
- `INFO`: flash verde + 1 bipe agudo (80ms).
- `WARNING`: banner amarelo + 1 bipe médio + botão `CONFIRMAR`.
- `BLOCKING_ERROR`: tela inteira vermelha + 2 bipes graves + vibração longa + **input travado** até clique explícito em `CIENTE`.
