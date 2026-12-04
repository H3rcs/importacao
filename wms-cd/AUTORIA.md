# Autoria

**WMS do CD + gêmeo digital 3D**

Autor e responsável pelo projeto: **Hércules Santos da Silva Lima**
Administrador de sistemas · Engenheiro eletricista
Feira de Santana, BA · início em novembro de 2026

## O que é do autor

- **Concepção:** a ideia de um WMS próprio, modular, construído do zero, e a estratégia de apresentar primeiro um modelo funcional com simulação, antes de entrar com os dados reais.
- **Pacote técnico:** o conjunto de documentos que define o sistema (CLAUDE.md e os documentos 01 a 19 em `docs/context-pack/`): invariantes do motor de estoque, fluxos de recebimento, armazenagem, separação, conferência e expedição, regras de ressuprimento e de corte, integração com o ERP e as fases de implantação.
- **Levantamento do CD real**, que o modelo reproduz:
  - as 39 ruas: 35 com porta-paletes e 4 de blocado no chão;
  - os 120 prédios por rua, com ímpar à esquerda e par à direita, e os 5 níveis;
  - as apanhas inteira, meia e 1/3, e as ruas 07 a 11 mais curtas;
  - os depósitos Nobre Grandeza, Miudeza, Grandeza e Blocado;
  - o flowrack com a esteira e os checkouts do Nobre e da Miudeza;
  - as 8 centrais de supervisão;
  - os 26 boxes na ordem 26→1 e os tipos de veículo.
- **Regras de negócio** tiradas da operação: Situação de Carga como referência do turno, conferência, ruptura e corte, ressuprimento por paleteira e empilhadeira, carregamento por box.
- **Arquitetura e decisões de projeto:** PostgreSQL como motor transacional, API, simulador de turno, Google Colab para rodar a demonstração e JaamSim como gêmeo digital 3D. Cada fase só seguiu depois da aprovação do autor.
- **Validação:** conferência dos resultados (auditoria do Kardex, turno completo despachado, contagens do 3D batendo com o banco) e revisão do modelo 3D contra o CD real.

## Ferramentas usadas

PostgreSQL 16, Node.js/TypeScript (Fastify), Python, JaamSim, Google Colab e assistente de IA (Claude) para acelerar a escrita do código, sob direção e revisão do autor.

## Como comprovar a autoria e a data

1. **Histórico do Git:** cada versão fica registrada com data e autor no repositório particular do autor (`H3rcs`).
2. **Marco datado:** a tag `wms-demo-v0.1` congela a versão apresentada.
3. **Impressão digital dos arquivos:** `MANIFESTO-SHA256.txt` traz o código SHA-256 de cada arquivo dessa versão. Qualquer alteração posterior muda o código, então dá para provar que um arquivo é exatamente o desta data.
4. **Assinatura no próprio sistema:**
   - o modelo 3D mostra o nome do autor no cabeçalho;
   - a API responde o autor em `GET /api/v1/health`;
   - o `package.json` registra o autor.

## Direitos

© 2026 Hércules Santos da Silva Lima. Todos os direitos reservados.
Sem autorização por escrito do autor, ninguém pode copiar, distribuir ou usar o código, os documentos ou o modelo 3D.
