# 06 — Algoritmos Logísticos e Matemática Operacional

## 1. Slotting Científico — Índice COI (Cube-per-Order Index)
Ordenar SKUs no endereçamento pelo COI (e não apenas Curva ABC financeira):
- Fórmula: `COI_i = V_i / F_i`
  - `V_i`: Volume médio ocupado pelo SKU no picking (m³).
  - `F_i`: Frequência de visitas ao endereço (número de linhas de pedido por período, NÃO unidades).
- **Regra:** Menor `COI_i` fica mais próximo da doca de expedição e na **Golden Zone** (altura 0,80m a 1,50m).
- **Restrição física:** Caixas com peso bruto > 15 kg ficam no piso e na entrada do corredor (base do carrinho/palete de separação).

## 2. Roteirização de Corredores (`locations.pick_sequence`)
Pré-calcular `pick_sequence` no cadastro do endereço usando heurística **S-Shape (Serpentina)**:
```
pick_sequence = (zona_seq * 1_000_000)
              + (rua_num * 10_000)
              + (CASE WHEN rua_num % 2 = 1 THEN predio_num ELSE (999 - predio_num) END) * 10
              + nivel_num
```
- Ruas ímpares percorrem sentido crescente (`01 -> N`); ruas pares percorrem sentido decrescente (`N -> 01`).
- Reduz 25% a 40% da caminhada com ordenação simples `ORDER BY pick_sequence ASC` em $O(n \log n)$.

## 3. Cubagem, Peso e Sequência LIFO de Carregamento
- **Peso Total:** `W_total = SUM(qty * gross_weight_g)`. Bloquear inclusão de pedido se exceder `vehicle_max_weight_g`.
- **Volume Efetivo:** `V_efetivo = SUM(qty * (L * W * H / 1e9))`.
- **Ocupação %:** `(V_efetivo / (V_veiculo * load_efficiency_factor)) * 100` (fator padrão `0.82` para carga fracionada).
- **Carregamento LIFO:** Ordenar embarque por `outbound_orders.delivery_sequence DESC` (última parada da rota entra primeiro no fundo do baú; 1ª parada fica na porta).

## 4. Produtividade Justa (LMS — Engineered Labor Standards)
- `T_padrao = SUM(T_base + Q_k * T_un + D_k * T_metro)`
- `Eficiencia_% = (T_padrao / T_real_trabalhado) * 100`
