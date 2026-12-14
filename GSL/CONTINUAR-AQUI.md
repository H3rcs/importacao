# GSL — ponto de parada (12/12/2026, 18:50)

Pacote do Google Apps Script do GSL (Bartofil), com o módulo **Situação de Carga**.
Todos os arquivos desta pasta são os arquivos do projeto Apps Script (.gs = servidor, .html = telas/estilos).

## 1ª rodada de correções — FEITA, implantada e testada (ambiente de teste)
1. `Carga.gs` → `CargaServidor.gs` e `Aprendiz.gs` → `AprendizServidor.gs` (o editor do Apps Script não aceita .gs e .html com o mesmo nome; sem isso o salvamento falhava e a tela dava "google.script.run...is not a function").
2. `Instalacao.gs` instalar(): acerta o fuso da planilha (`setSpreadsheetTimeZone(FUSO_PADRAO)`) — antes os horários saíam 2 h atrasados.
3. Diagnóstico do Firebase: não acusa mais erro quando o Firebase está desligado.
4. Chip do pátio: carga CARREGADA não mostra mais a etiqueta da etapa.
5. Nomes longos na tabela quebram linha (`cgNomeQuebravel`).
6. Contagem de boxes: box LIVRE de loja conta como reservado, não como livre.

## 2ª rodada — IMPLANTADA no teste (versão 4 da implantação, 12/12 19:01) e parcialmente testada
Pedidos do Hércules:
- **Envio forçado** do relatório de situação (quando acusa "igual ou mais velho"): caixinha "Enviar mesmo assim" (`#cg-forcar`), parâmetro `forcar` no servidor; envio igual é substituído, envio mais velho entra só no histórico. Grava `OBSERVACAO` em CARGA_SNAPSHOTS.
- **Coletores** no mesmo esquema das paleteiras: pool COLETOR (padrão 12), consumido 1 por SEPARADOR, depósitos GRANDEZA, NOBRE_GRANDEZA, PESAVEIS, BLOCADO.
- **Carrinhos da Miudeza**: 1 por separador da MIUDEZA (antes não contava, ficava tudo livre).
- **Checkouts**: o código já conta conferentes de MIUDEZA/NOBRE; não deu para reproduzir o "tá tudo livre" no teste (sem Quadro do CD). Pedir print da produção.
- **Saída no fim do turno / hora extra**: pessoa alocada sai sozinha no fim do turno dela (A/B/C/ADM), a menos que esteja marcada em hora extra (coluna `HORA_EXTRA_ATE` em CARGA_EQUIPE). 45 min antes do fim aparece uma faixa perguntando quem fica de hora extra (modal com caixinhas e horário de saída, máx. 6 h). Funções: `acaoHoraExtraCarga`, `cgFimDaHoraExtra_`, `cgSaidaAuto_`, `cgFimDoTurnoIso_` (servidor); `cgFaixaHoraExtraHtml`, `cgAbrirHoraExtra`, `cgSalvarHoraExtra` (tela).
- **Ocorrências** (pedido do gerente): supervisor registra problema (falta, equipamento, atraso, segurança, outro); fica contando o tempo na tela até o coordenador resolver e escrever o que foi feito. Aba nova "Ocorrências" + faixa vermelha. Tabela nova `CARGA_OCORRENCIAS`. Funções: `acaoOcorrenciaCarga` (abrir/resolver/reabrir), `cgOcorrenciasDaTela_`, `cgResumoOcorrencias_(7)`.
- **Resumo no painel da Apresentação**, logo abaixo de "Apresentações da reunião": `App.html` → `ocorrenciasDaApresentacao(d.ocorrencias)`; `Central.gs` dadosApresentacao manda `ocorrencias`.
- Esquema subiu para `VERSAO_ESQUEMA = '8.17'` (migra sozinho na primeira abertura).

Arquivos mexidos na 2ª rodada: CargaServidor.gs, Instalacao.gs, Codigo.gs (mapa de ações horaExtraCarga/ocorrenciaCarga), Central.gs, Carga.html, CargaEstilo.html, App.html, Estilo.html.

## Testado no navegador (12/12, 19:03–19:10) — tudo OK, sem erro no console
- Esquema 8.17 migrou sozinho ao abrir.
- Ocorrências: registrar (aba ganha o selo "1"), resolver com o texto do que foi feito, lista "Resolvidas nas últimas 36 h".
- Painel da Apresentação: cartão "Ocorrências do CD — últimos 7 dias" logo abaixo das apresentações (1 ocorrência, 0 abertas, 1 resolvida, por turno/tipo e o que foi feito).
- Pool "Coletores do CD" (12) na Supervisão e "Carrinhos da Miudeza" (35) na Miudeza, agora ligados aos separadores.

## O que falta fazer
1. Testar com gente alocada (o ambiente de teste não tem o Quadro do CD): coletor/carrinho/check-out em uso; faixa e janela de hora extra (aparece 45 min antes do fim do turno); saída automática no fim do turno.
2. Testar o envio forçado (precisa subir de novo um PDF igual: a caixinha "Enviar mesmo assim" aparece). Não dá para escolher o arquivo pela automação — o Hércules seleciona o PDF.
3. Checkouts "tudo livre" na produção: provavelmente porque não há conferentes alocados naquele depósito (o check-out só entra em uso quando um conferente é alocado lá). Confirmar com print da produção.
3. Depois de aprovado pelo Hércules: zipar com senha (zip chamado `teste`) e subir no git — só quando ele aprovar.
4. Ponto de atenção: a primeira carga da tela de Carga levou ~14 s no teste (não tratado).

## Regras do projeto (não quebrar)
- Nada de `//` ou `/*` dentro de strings, templates ou regex no JavaScript das telas (o HtmlService quebra).
- Não usar e-mail da Bartofil para teste.
- Ambiente de teste: conta pessoal hercullito123@gmail.com, projeto "GSL TESTE 12-12 (v4)".

## 13/12 (madrugada) — sessão não cai mais à toa (implantado: versão 5 da implantação de teste)
Pedido: "esse negócio de ficar desconectando não vai dar certo, principalmente no modo TV".
- `Auth.gs`: `SESSAO_OCIOSA_MS` passou de 1 hora para **12 horas** sem usar.
- `App.html`: o relógio da tela acompanha (fecha 10 min antes do servidor e avisa 20 min antes). Mensagem da tela de entrada fala em 12 horas.
- `App.html`: `telaDeTv()` — com o **Modo TV** ligado na Situação de Carga, a tela conta como "em uso" o tempo todo e renova a sessão sozinha a cada 10 min: **a TV nunca desconecta**.
- O botão Sair continua encerrando na hora (para computador compartilhado).

## 14/12 — EM TESTE (ainda não implantado na Bartofil; testar à noite no GSL de teste)
Arquivos: App.html, Banco.gs, BufferCarga.gs, Calendario.gs, Carga.html, CargaEstilo.html, CargaServidor.gs, Codigo.gs, Instalacao.gs.
- **Agente no GSL inteiro** (BufferCarga.gs): toda tabela do ESQUEMA menos AGENTE_FORA (LOG, SESSOES, CARGA_SNAPSHOTS,
  importações do RH, ACESSOS/PERFIS/FILIAIS/PARAMETROS). Válvula: propriedade AGENTE_TABELAS_FORA. Toda tabela do agente é
  "só texto" (Banco.gs tabelaSoTexto_). Desempenho: caderninho no cache (só as linhas mudadas), cópia de segurança gzip,
  aquecimento das tabelas (bufAquecerTodas_ no aquecerCache), painel "Agente Sincronizador" no Diagnóstico.
  Testado num simulador (fora do Google): /home/claude/agente — aleatorio.js compara agente x gravação direta com falhas.
- **Retirada pelo cliente** (carga da loja pronta): botão "✓ Cliente retirou" (op 'retirada' em acaoCarregamentoCarga).
- **Irregularidade de depósito** (esquema 8.18, tabela CARGA_IRREGULARIDADES): entre dois envios do PDF, no mesmo depósito,
  carga DEPOIS das CARGA_SEQ_EM_CURSO primeiras da fila (ordem da Sequência) andou enquanto uma das primeiras ficou parada.
  Cria atividade no Calendário (ID ...-AV-<turno>-IRR) para o coordenador do turno (os dois perto da troca), e-mail vermelho,
  e a tela fica VERMELHA (html.gsl-irregular / .cg-irregular) até um ADMIN aprovar (acaoValidar só aceita ADMIN nessas).
  A ordem da Sequência agora só é mexida por COORDENADOR, GERENTE ou ADMIN (cgPodeSequencia_).
  Parâmetros: CARGA_IRREG_ATIVO, CARGA_IRREG_MIN_LOTES, CARGA_IRREG_TROCA_MIN.
- **Gargalo** = depósito com mais lotes faltando (já está no git).

## 14/12 (tarde) — irregularidade de depósito com análise do administrador
- A detecção não cria mais atividade: grava a irregularidade como ABERTA (para analisar) e manda e-mail para os administradores.
- O administrador analisa na aba "Irregularidades" da Situação de Carga ou no quadro da Apresentação: "Enviar atividade…" (escolhe coordenadores e/ou supervisores) ou "Não é irregularidade…" (dispensa com motivo). Ação: irregularidadeCarga (só ADMIN).
- Tela vermelha (para todos, app inteiro: fundo, topo, barra lateral) enquanto houver irregularidade ABERTA ou ENVIADA sem aprovação.
- Esquema 8.19: CARGA_IRREGULARIDADES ganhou SNAPSHOT, ANALISADA_EM, ANALISADA_POR, ANALISE, DESTINATARIOS.
- Simulação: pasta simulacao-irregularidade/ na raiz do repositório (2 PDFs no modelo do relatório real).
