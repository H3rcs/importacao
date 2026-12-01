# Situação de Carga — modelo de referência para o simulador (D2) e a Torre (D3)

Origem: o relatório "Situação de Expedição das Cargas" usado na operação.
O WMS reproduz o mesmo formato, para a equipe reconhecer a tela no primeiro olhar.

## Uma linha por carga
| Campo | Exemplo | Observação |
|---|---|---|
| Número da carga | 762787 | 3 a 10 dígitos, único no relatório |
| Nome | ROTA 101 - RECONCAVO | rota/cliente |
| Veículo | TRUCK | CARRETA, TRUCK, TOCO, MEDIO (3/4), VUC, LEVE |
| Box | 10 | 1 a 26; 1–2 e 3 reservados às lojas |
| 24 h | sim/não | carga de 24 h pesa mais na sequência |
| Por depósito: separação e conferência | `12/15`, `X`, `-` | `a/b` = feitos/total; `X` = concluído; `-` = não se aplica |

Depósitos, na ordem do relatório: Grandeza, Miudeza, Blocado, Pesáveis, Nobre, Nobre Grandeza.

## Estado de uma carga
- % da carga = média das células de separação e conferência que existem.
- **Pronta**: todas as células completas. **Em andamento**: alguma começou. **Não iniciada**: nenhuma começou.
- **Gargalo**: o depósito com o menor % entre os incompletos.

## Etapas no box
FILA (no pátio) → BOX (encostado) → CARREGANDO → CARREGADA (libera o box).

## Equipamentos
12 paleteiras num pool só (Grandeza, Nobre Grandeza, Pesáveis, Blocado); 35 carrinhos da Miudeza;
checkouts: 8 na Miudeza, 10 no Nobre.

> As imagens dos veículos vistos de cima (com a marca no teto) não entram neste repositório; ficam
> na pasta de tema local, fora do controle de versão.
