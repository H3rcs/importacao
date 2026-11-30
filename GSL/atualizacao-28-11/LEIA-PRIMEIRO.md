# Atualização de 28/11 — todos os arquivos do GSL

Agente Sincronizador (Situação de Carga grava na hora), tela de BOX nova com os caminhões vistos de cima,
formulário grande de registro, Miudeza corrigida, menos abas e FlowRack com 4 andares. Inclui tudo da de 27/11.

## Como publicar
1. **Substitua todos** os arquivos que já existem no projeto do Apps Script pelos desta pasta (abra, apague o conteúdo, cole o novo).
2. **Crie** os que ainda não existem, pelo botão **+**, com o nome exatamente igual e sem a extensão:
   - `BufferCarga` (+ › Script)
   - `CargaVeiculos` (+ › HTML) — imagens dos caminhões
   - se ainda não publicou a de 27/11: `Desempenho` (+ › Script), `LeitorPdf` e `LeitorPdfTrabalhador` (+ › HTML)
3. Implantar › Gerenciar implantações › lápis › Versão: **Nova versão** › Implantar
   (mantenha "Executar como: Eu" e "Qualquer pessoa em Bartofil").

Se faltar algum arquivo, a faixa amarela "Atualização incompleta" diz qual.

**Importante:** com o Sincronizador ligado, não edite à mão as 10 abas CARGA_EQUIPE, CARGA_EQUIPAMENTOS, CARGA_SEQUENCIA,
CARGA_PRESENCA, CARGA_PASSAGEM, CARGA_BOXES, CARGA_CARREGAMENTO, CARGA_PESSOAS, CARGA_ALOCACOES e CARGA_CADASTRO
(antes, clique em "Sincronizar" no selo da Situação de Carga). Para desligar o Sincronizador: Propriedades do script ›
BUFFER_CARGA_ATIVO = NAO.

Detalhes: ../LEIA-ME.md, seção "Entrega de 28/11".
