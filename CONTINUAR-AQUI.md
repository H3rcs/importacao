
## 15/12 (noite) — teste das filiais
- Criada a filial de teste "CD Teste" (TST) no ambiente de teste: criação leva ~100 s; troca de filial do ADM ok; dados separados (Situação de Carga vazia na TST).
- Coordenador sem a filial no cadastro não entra nela nem pela URL (?filial=TST). Depois de liberada em Pessoas › Editar › Filiais, aparece "Trocar filial" e ele entra normalmente.
- Correção: o selo "N alterações na fila" contava a fila de todas as filiais. Agora conta só a da filial aberta (BufferCarga.gs bufStatusCarga_(soDaFilial) + CargaServidor.gs dadosCarga). Implantado no teste como versão 9.

## 16/12 — Master, Entrevistas do Jovem Aprendiz e novo visual
- Nível MASTER: o dono (EMAIL_ADMIN) vira MASTER na migração 8.20. Só o MASTER vê todas as filiais, cria/liga/desliga filial, libera "todas" e mexe no MASTER. O ADMIN fica nas filiais do cadastro (vê e edita só as pessoas delas).
- Jovem Aprendiz ganhou a aba Entrevistas (EntrevistasServidor.gs + EntrevistasQuadro.html): Candidatos, Relatório e Painel BI lendo a planilha-banco do formulário de entrevista, ligada por filial (parâmetros APRENDIZ_ENTREVISTAS e APRENDIZ_ENTREVISTAS_FORM). Acompanhamento, correção, exclusão e meta gravam direto na planilha do formulário. Acesso pelo menu Jovem Aprendiz (sem PIN).
- Módulo Jovem Aprendiz redesenhado na identidade da Bartofil (topo azul, tarja verde/amarela, abas em pastilha, ícones no lugar de emojis).
- avaliacao-jovem-aprendiz agora é só o formulário (Nova avaliação). Testes: testes/servidor.test.js.
- Arquivos do GSL alterados: Acoes, App, Aprendiz, AprendizServidor, Auth, Calendario, CargaServidor, Codigo, Desempenho, Emails, Filiais, Instalacao, Paineis, Permissoes + novos EntrevistasServidor e EntrevistasQuadro.
- No teste: versão 10 implantada; falta conferir no navegador (filial Ponte Nova + planilha "BANCO — Avaliação Jovem Aprendiz (TESTE)").
