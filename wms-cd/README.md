# wms-cd — WMS modular (clean-room)

**Autor: Hércules Santos da Silva Lima** · projeto iniciado em novembro de 2026 · ver [AUTORIA.md](AUTORIA.md)

Sistema de gestão de armazém para CD atacadista. Etapa atual: **gêmeo digital** — o WMS roda o turno no **Google Colab** e o **JaamSim** reproduz o turno em 3D no layout real. CD em escala real, dados fictícios.

## Rodar no seu computador

1. Instale o **Docker Desktop** e o **Python 3**.
2. Abra um terminal na pasta `wms-cd` e suba o banco:
   ```
   docker compose up -d postgres
   ```
3. Monte o CD de demonstração (apaga e recria o banco `wms_core`):
   ```
   ./db/scripts/reset_demo.sh
   ```
4. Rode a prova de fogo (usa um banco descartável `wms_test`, não mexe na demo):
   ```
   ./db/scripts/test_db.sh
   ```
   Versão pesada, no layout real e com criação contínua de saldos novos:
   ```
   TEST_LAYOUT=db/layout/cd-fsa.layout.json NEWLOC_W=8 ./db/scripts/test_db.sh
   ```
   Tem que terminar com `PROVA DE FOGO APROVADA`.

> No Windows, rode os comandos dentro do **WSL** ou do **Git Bash**.

## Onde mexer

| Quero mudar... | Arquivo |
|---|---|
| Ruas, prédios, níveis, apanhas, flowrack, blocado, docas | `db/layout/cd-fsa.layout.json` |
| Produtos, operadores, clientes e cargas fictícias | `db/scripts/gen_seed.py` |
| Estrutura do banco | `db/migrations/` (nunca editar uma migration já aplicada em produção; criar a próxima) |

Depois de mudar o layout ou o seed, rode `./db/scripts/reset_demo.sh` de novo.

## Rodar no Google Colab + gêmeo digital no JaamSim (forma de apresentação)

1. Abra o Google Colab (colab.research.google.com) e vá em **Arquivo › Fazer upload de notebook**.
2. Escolha `colab/WMS_Gemeo_Digital.ipynb`.
3. Rode as células na ordem. Na primeira, envie o `wms-cd.zip` (este projeto zipado).
4. No fim, o notebook baixa o `gemeo_digital_cd.zip`: o modelo 3D do JaamSim com o turno que acabou de rodar.
5. No notebook da apresentação, siga o `COMO_ABRIR.txt` que vem dentro do zip.

Como funciona:
- `colab/pipeline.sh`: instala tudo, liga o banco, monta o CD, sobe a API, audita, gera e valida o modelo.
- `colab/run_shift.py`: roda o turno e mostra a Situação de Carga atualizando.
- `twin/export_events.sh`: exporta do WMS cada separação, ressuprimento e caminhão com horário e endereço.
- `twin/gen_jaamsim.py`: gera o modelo JaamSim — galpão (paredes, portas dos boxes, faixas, centrais de supervisão), porta-paletes posição por posição com os paletes ocupados no início do turno (`locations.csv`), flowrack, blocado, checkouts e esteira — e anima separador com carrinho/paleteira, cargas na conferência e na doca, empilhadeira com palete descendo e caminhão por tipo de veículo (modelos em `twin/dae.py`).
- Identidade visual (`twin/marca.py`): cabeçalho, painel, legenda, placas das ruas e placa com o logo aplicada no letreiro, totens, piso do pátio e baú dos caminhões. O logo **não fica no repositório**: entra na hora de gerar (`--logo arquivo.png`, ou a célula 6a do notebook). A câmera `Passeio_Automatico` percorre o CD sozinha.
- A validação roda o modelo no JaamSim **sem janela** e confere: separações, viagens dos separadores, cargas embarcadas, caminhões e paletes do JaamSim têm de bater com o WMS.

## Rodar o turno simulado no seu computador (sem Colab)

1. Instale o **Node 22** e o **pnpm** (`npm i -g pnpm`).
2. Na pasta `wms-cd`, instale as dependências:
   ```
   pnpm install
   ```
3. Monte o CD de demonstração:
   ```
   ./db/scripts/reset_demo.sh
   ```
4. Num terminal, suba a API (deixe aberto):
   ```
   pnpm api
   ```
5. Em outro terminal, rode o turno:
   ```
   pnpm sim
   ```
   O painel atualiza a cada 2 segundos e o turno termina sozinho quando todas as cargas saem.

Ajustes opcionais, antes do `pnpm sim`:

| Variável | Padrão | O que muda |
|---|---|---|
| `SIM_SPEED` | 1 | velocidade (4 = turno de ~14 min em ~3,5 min) |
| `SIM_LOADS` | 24 | quantidade de cargas |
| `SIM_SEED` | aleatório | repete exatamente o mesmo cenário |
| `SIM_SHORT_RATE` | 0.025 | chance de ruptura por separação |
| `ERP_FAIL_RATE` (na API) | 0.05 | falhas simuladas do ERP (retry e DLQ) |

Testes da API: `pnpm api:test` (18 testes, banco descartável `wms_apitest`).

## O que o simulador prova

Os operadores virtuais usam a **mesma API do coletor**: login por crachá + PIN, permissão por papel, Idempotency-Key em cada bipe e as travas de estado do banco. Durante o turno acontecem, de propósito:
- **ruptura** → endereço bloqueado → contagem cega → ajuste no Kardex → endereço liberado;
- **ressuprimento**: palete desce do pulmão e é desmontado na apanha;
- **endereço errado** (tela trava), **volume de outra carga** na doca (trava), **fora da sequência LIFO** (aviso);
- **despacho bloqueado** por volume faltando, liberado só com crachá + PIN do coordenador e motivo na auditoria;
- **Wi-Fi caindo**: o coletor reenvia o mesmo bipe e o sistema devolve a resposta original, sem duplicar;
- **ERP fora do ar**: eventos ficam no outbox e são reenviados com espera crescente.

Ao final, a auditoria tem de dar **0 diferença entre Kardex e saldos**.

## Limitações conhecidas desta etapa
- O volume (etiqueta) não "carrega" o estoque dentro dele: a baixa no despacho é do saldo da doca da carga. No embarque liberado pelo coordenador, o faltante fica registrado na auditoria e no evento ao ERP.
- O ERP é simulado (arquivo `/tmp/wms-erp-sink.jsonl`).
- O depósito **Pesáveis** ainda não tem endereços no layout.

## Logins da demonstração

| Crachá | Papel | PIN |
|---|---|---|
| CRACHA-0001 | Admin | 0000 |
| CRACHA-0100 / 0101 | Coordenação | 9999 |
| CRACHA-0500 a 0511 | Separadores | 1234 |
| CRACHA-0400 a 0402 | Empilhadeira | 1234 |
| CRACHA-0700 a 0702 | Carregadores | 1234 |
| CRACHA-0200 | Auditor | 1234 |
| CRACHA-0600 a 0603 | Conferentes | 1234 |

## Correções sobre o pacote técnico original

1. **Deadlock na ordem de travas** (`0004` e `0010`). Dois furos do motor original:
   - a alocação travava saldos em ordem de validade e o movimento em ordem de endereço;
   - um saldo recém-criado por outra transação (ainda sem confirmação) escapava do lock ordenado e era travado fora de ordem. Isso acontece em todo endereçamento para posição vazia.

   Medido no estresse com criação contínua de saldos: de 30 a 231 deadlocks por rodada antes da correção; 0 em 50.000 transações depois.
2. **Idempotência por hash** (`0002`): chave repetida com conteúdo diferente é recusada (antes passava em silêncio).
3. **Imutabilidade no banco** (`0008`): Kardex e auditoria recusam UPDATE/DELETE no próprio PostgreSQL, além da selagem em lote.
4. **Palete desmontado na apanha** (`0012`): o motor aceita LPN diferente na origem e no destino, registrado no Kardex.
5. **Máquinas de estado no banco** (`0011`): carga e tarefa não pulam etapa, venha o comando de onde vier.
6. **Particionamento do Kardex adiado** (`0009`): o modelo original quebraria a idempotência; volta na fase de blindagem, junto com uma tabela de chaves própria.
7. **Carga presa por validade** (`workers/planner.ts`): saldo na apanha com lote abaixo do mínimo de validade de saída fazia o planejador tentar alocar para sempre, e a carga nunca fechava. Agora a recusa da alocação conta como falta: desce palete com lote bom ou a linha é cortada (teste na API).
