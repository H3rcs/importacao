
## 15/12 (noite) — teste das filiais
- Criada a filial de teste "CD Teste" (TST) no ambiente de teste: criação leva ~100 s; troca de filial do ADM ok; dados separados (Situação de Carga vazia na TST).
- Coordenador sem a filial no cadastro não entra nela nem pela URL (?filial=TST). Depois de liberada em Pessoas › Editar › Filiais, aparece "Trocar filial" e ele entra normalmente.
- Correção: o selo "N alterações na fila" contava a fila de todas as filiais. Agora conta só a da filial aberta (BufferCarga.gs bufStatusCarga_(soDaFilial) + CargaServidor.gs dadosCarga). Implantado no teste como versão 9.

## 16/12 — Master, Entrevistas do Jovem Aprendiz e novo visual
- Nível MASTER: o dono (EMAIL_ADMIN) vira MASTER na migração 8.20. Só o MASTER vê todas as filiais, cria/liga/desliga filial, libera "todas" e mexe no MASTER. O ADMIN fica nas filiais do cadastro (vê e edita só as pessoas delas).
- Jovem Aprendiz ganhou a aba Entrevistas (EntrevistasServidor.gs + EntrevistasQuadro.html): Candidatos, Relatório e Painel BI lendo a planilha-banco do formulário de entrevista, ligada por filial (parâmetros APRENDIZ_ENTREVISTAS e APRENDIZ_ENTREVISTAS_FORM). Acompanhamento, correção, exclusão e meta gravam direto na planilha do formulário. Acesso pelo menu Jovem Aprendiz (sem PIN).
- Módulo Jovem Aprendiz redesenhado na identidade da Bartofil (topo azul, tarja verde/amarela, abas em pastilha, ícones no lugar de emojis).
- formulario (antes avaliacao-jovem-aprendiz) agora é só o formulário (Nova avaliação). Testes: testes/servidor.test.js.
- Arquivos do GSL alterados: Acoes, App, Aprendiz, AprendizServidor, Auth, Calendario, CargaServidor, Codigo, Desempenho, Emails, Filiais, Instalacao, Paineis, Permissoes + novos EntrevistasServidor e EntrevistasQuadro.
- No teste: versão 10 implantada; falta conferir no navegador (filial Ponte Nova + planilha "BANCO — Avaliação Jovem Aprendiz (TESTE)").

## 16/12 (manhã) — Motor de análise da sequência (irregularidade de depósito)
- Novo MotorSequencia.gs: pontua cada caso de 0 a 100 com motivos (posições puladas, lotes andados, frente nem começou / parada de novo) e descontos (24 h, sequência mexida entre os PDFs, posição automática, falta de produto provável, ocorrência registrada, intervalo longo). Conferência esperando a separação da mesma carga não conta.
- Classes: >= CARGA_MOTOR_LIMIAR (70) IRREGULAR (vermelho + e-mail); >= CARGA_MOTOR_OBSERVAR (30) OBSERVACAO; abaixo DESCARTADA_MOTOR. Tudo gravado em CARGA_IRREGULARIDADES (PONTOS, CLASSE, MOTIVOS, FEEDBACK) — esquema 8.21.
- Um e-mail por PDF (antes um por depósito).
- Aba Irregularidades: painel do motor (último PDF analisado, calibração com "Era irregular"/"Não era", limiar sugerido, motivos dos alarmes falsos) e "Reanalisar um dia" (regra antiga x motor, sem gravar).
- Arquivos: MotorSequencia.gs (novo), CargaServidor.gs, Carga.html, CargaEstilo.html, Codigo.gs, Instalacao.gs. Testes: /home/claude/agente/motor.js e fluxo_motor.js.
- 16/12: confirmação da sequência a cada PDF: depois do envio abre a janela "Confirme a sequência" (próxima carga de cada depósito e as primeiras da fila); na aba Sequência, faixa amarela até confirmar. A ordem confirmada fica em CARGA_SNAPSHOTS.SEQ_CONFIRMADA e é a regra do motor no intervalo seguinte (+5 confirmada; -10 não confirmada; "mexida" = alterada depois de confirmar).
- 16/12: botão "Copiar relatório para análise" na reanálise do dia (texto com cada PDF, depósito, pontos e motivos, para colar na conversa).

## 21/12 (noite) — cena nova dos boxes, boxes de descarga, registro de atividades e barra azul das abas (esquema 8.26)
- Boxes: veículos de frente gerados com o Gemini (pelo Figma) e logo oficial aplicada; a parede do CD com as portas em cima, o veículo de ré, número na cobertura. Imagens em CargaVeiculos.html (carreta, truck, toco, tresquartos, vuc, fiorino, fornecedor, fachada, fachadaaberta, piso). Duas filas por padrão, "Ver numa fila só" guarda a escolha no navegador; na TV sempre uma fila.
- Boxes de descarga (Recebimento): parâmetro CARGA_BOXES_DESCARGA (vazio = 38-27 em Feira, nenhum nas outras), coluna BOX em CARGA_DESCARGAS, ajuste em Turnos › Ajustes.
- Registro de atividades (Configuração › Registro de atividades, tela 'atividades'): toda gravação que passa por executarAcao vira uma linha ACAO no LOG. Espera em propriedades ATV_* e desce de 5 em 5 min (aquecerCache), de carona ou ao abrir a consulta. Nunca grava PIN, senha ou código. ADMIN vê a filial dele; MASTER pode ver todas. Código no fim do Codigo.gs + atvTocou_ no Banco.gs + pintarAtividades no App.html.
- Barra das abas em azul, botões em relevo e aba aberta em amarelo; caminhão novo no título dos boxes (22/12).
- Arquivos: App.html, Banco.gs, Carga.html, CargaEstilo.html, CargaServidor.gs, CargaVeiculos.html, Codigo.gs, Instalacao.gs, Permissoes.gs. Testes: atv.js, v22.js e os anteriores.

## 22/12 — visual novo em todas as telas e Modo TV (carimbo 2026.12.24)
- Imagens.html (arquivo NOVO, tipo HTML): as imagens das telas em WebP, por grupo (gsl, carga, objetos, tv). O navegador pede pela ação 'imagens' e guarda até o carimbo mudar (IMAGENS_CARIMBO no App.html e a linha GSL-IMAGENS do arquivo). Sem o arquivo, a tela usa os desenhos antigos e o administrador vê o aviso "Atualização incompleta".
- Situação de Carga: fachada do CD com a luz da hora, depósitos com foto, caminhão que enche conforme o andamento, equipamentos em imagem, pessoas como crachá, avisos num quadro só.
- Outras telas: cabeçalho com foto do módulo, barra azul de abas, miniaturas em Estoque e Nobreaks. O menu inicial ficou no modelo antigo (sem fotos), a pedido.
- Modo TV refeito (fim do Carga.html, bloco "MODO TV"; estilo no fim do CargaEstilo.html): palco de 1080 de altura ampliado para a TV; cenas Agora no CD, Depósitos, Próximas cargas, Boxes, Descargas, Atenção, Equipe, um depósito em foco e Irregularidade; destaques por 8 s quando algo acontece; ajustes por computador (localStorage gsl_tv). Teclado: setas trocam, espaço pausa, Esc sai.
- Arquivos: App.html, Aprendiz.html, Calendario.gs, Carga.html, CargaEstilo.html, Central.gs, Codigo.gs, Estilo.html, Paineis.html e Imagens.html (novo). Sem mudança no banco de dados.
- Falta: imagens dos produtos de limpeza no estoque da Limpeza e as fotos novas do guia.
