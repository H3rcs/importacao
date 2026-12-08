# GSL 4.2.2 — o que mudou e como publicar

O código-fonte está na pasta `GSL/`. O `GSL-v4.2.2.zip` tem o projeto inteiro até o pedido de 13/10. Os arquivos que mudaram em 14/10 estão listados no pedido de 14/10 e foram enviados à parte, no `GSL-ferias-14-10-v2.zip` (a aba Férias refeita; substitui o `GSL-ferias-14-10.zip`). Os de 19/10 estão no pedido de 19/10 e no `GSL-19-10.zip`; os de 20/10, no pedido de 20/10 e no `GSL-20-10.zip`; os de 21/10, no pedido de 21/10 e no `GSL-21-10.zip`. **A entrega de 26/11 (GSL 4.3) traz o projeto inteiro no `GSL-4.3-26-11.zip`** — veja a seção dela, logo abaixo. **A entrega de 27/11** (desempenho, login, leitor de PDF, envio da situação de carga) vai por cima dela, e **a de 28/11** (Agente Sincronizador da Situação de Carga) vai por cima da de 27/11 (depois vêm a de 08/12, correção do envio, e **a de 09/12, a Situação de Carga pronta para o Firebase**, desligada até o projeto existir): as seções delas, logo abaixo, listam os arquivos para colar. A `4.2.2` parte da `4.2.1` que você enviou. Ela corrige o que impedia o sistema de abrir e tudo o que duas rodadas de revisão completa encontraram:
- 1ª rodada: 57 achados; 55 confirmados e corrigidos.
- 2ª rodada (sobre as próprias correções e sobre os painéis): 39 achados; 37 confirmados e corrigidos.

## Por que o sistema ficava travado na entrada

O erro da foto (`Uncaught SyntaxError: Failed to execute 'write' on 'Document': Unexpected token 'class'`) não vinha do login. Vinha do jeito como o Google entrega a página.

Ao servir a página, o Apps Script apaga tudo o que **parece** comentário de JavaScript (`//` e `/*`). Ele faz isso sem entender textos entre crases (os "templates" que o GSL usa para montar as telas). Dentro de um desses textos, o campo de anexo da atividade tinha `accept="image/*,..."`. O Google tomava aquele `/*` como começo de comentário e apagava o código até o próximo `*/`. Com isso, **o App.html inteiro deixava de rodar**: a página ficava parada em "Abrindo o sistema…" e nenhum botão respondia. A 4.0/4.1, a 4.2 e a 4.2.1 tinham esse trecho.

Havia ainda outras quatro coisas que prendiam a pessoa na entrada, principalmente no servidor em nuvem:
- **várias contas Google no mesmo navegador:** o Google recusa a conversa com `PERMISSION_DENIED`, e a reserva só reagia ao erro 403;
- **`Conversas.gs` antigo esquecido no projeto:** o Apps Script recusava carregar o projeto inteiro;
- **fonte do Google bloqueada ou lenta:** a abertura esperava a fonte;
- **`location.reload()` dentro da moldura do Google:** a tela voltava em branco.

## Depois da primeira publicação

- **O ADMIN tem todas as telas e permissões.** A tabela PERFIS podia vir incompleta de versões antigas, e o administrador não via Filiais e painéis, Nobreaks, Limpeza, Quadro do CD (onde se liga a planilha do BI) e Estoque de TI. Agora o ADMIN tem todas as telas e permissões, sem depender da tabela PERFIS. Nos painéis vale o estado de cada filial (desde 19/10): **Oculto** aparece só para o administrador, com o selo **oculto**; **Desativado** e **Não usar nesta filial** somem até para ele. Se um painel sumiu do seu menu, ligue-o como Ativo ou Oculto em **Configuração › Filiais e painéis**.
- **Cadastrar outro CD** (Campina Grande, Ponte Nova…): **Configuração › Filiais e painéis › Nova filial**. Informe nome, cidade, código (ex.: CPG, PNV) e os painéis. O sistema cria a planilha da filial sozinho.
- **Estoque de TI** abre direto na aba **Estoque**:
  - Busca grande no topo: digite "mouse" e a lista filtra na hora.
  - Colunas: **Material de Informática CD/Loja** (o mesmo material serve para o CD e para a loja), **Estoque**, **Estoque mínimo** e **Estoque ideal**.
  - **Alerta:** quando um material chega ao estoque mínimo (ou zera), aparece uma faixa vermelha no topo com os itens, e a linha fica marcada. Clicar na faixa mostra só os que precisam repor.
  - **+ Entrada** em cada linha: chegou material, digite a quantidade e aperte Enter (a data já vem com hoje).
  - **− Saída** em cada linha: quantidade, data da saída, **setor** e **usuário que recebeu** (pelo menos um dos dois). Os setores e usuários já usados aparecem como sugestão.
  - As abas **Resumo**, **Movimentações** e **Inventário** continuam.
  - Em **Colar da planilha**, a última coluna é o estoque ideal. O esquema subiu para 8.4 e a coluna nova é criada sozinha.
- **Planilha do BI do Quadro do CD:** abra o painel **Quadro do CD**. Se ainda não houver planilha ligada, a tela mostra o campo para colar o link e o botão **Ligar planilha**; depois, o botão **Trocar planilha** fica no alto da tela. É a planilha com as abas GERAL, CADMITIDOS (ou CDADMITIDOS), CDESLIGADOS e FÉRIAS (veja os pedidos de 13/10 e 14/10). O nome da aba pode variar em maiúsculas, acentos e espaços; o título acima do cabeçalho é ignorado; a data de admissão pode ser data, texto (02/09/2025) ou mês ("ago/2025"). Depois de mudar a planilha, clique em **Atualizar dados** no Quadro: ele lê na hora. Sem isso, a tela guardada pode levar de 10 a 15 minutos para mostrar a mudança. Ela precisa estar compartilhada com a conta dona do script (a que publicou o GSL). Cada filial liga a sua.
- **Nobreaks:**
  - **Hora só com números:** `0830` vira 08:30 e `14` vira 14:00 (não precisa dos dois pontos). Hora que não existe fica vermelha e não é gravada.
  - O **Histórico** tem a mesma cara da folha de lançamento: dia agrupado, entrada em azul, saída em verde, carga e alerta em vermelho. O mês pode ser "Todos (últimos 120 dias)".
  - **Exportar Excel** gera um `.xlsx` com duas abas: Leituras e Resumo por nobreak.
  - **Exportar PDF** abre o relatório pronto (A4 deitado) e a janela de impressão. Escolha "Salvar como PDF". O relatório exporta o que está filtrado na tela. Se nada abrir, libere pop-ups para o site.
- **Trocar PIN:** botão **Trocar PIN**, abaixo do seu nome no menu lateral. Pede o PIN atual e o novo duas vezes. Quem esqueceu o PIN pede ao administrador: **Pessoas e acessos › Zerar PIN**.

## Entrega de 09/12 (Situação de Carga no Firebase — desligada até o projeto existir)

Esta entrega vai **por cima da de 08/12**. Ela traz a Situação de Carga pronta para o **Firebase (Cloud Firestore)**, o primeiro módulo do GSL a sair da planilha. **Enquanto a propriedade `FIREBASE_CARGA_ATIVO` não for `SIM`, nada muda**: tudo continua na planilha e no Agente Sincronizador, como em 08/12. O banco não muda de versão (continua na 8.16) e nenhum dado é apagado.

### O que muda quando ligar
- **Ao vivo de verdade.** Cada tela aberta recebe a mudança do Firebase na hora (no teste, a alocação salva num computador apareceu no outro entre 0,2 s e 0,8 s; antes, até 6 s). A pergunta de 6 em 6 s ao servidor para.
- **Salvar a alocação, marcar falta, mudar paleteira/check-out/carrinho e enviar o PDF** gravam direto no Firebase, sem esperar o Apps Script. As contas do envio (resumo, ritmo, acompanhamento) são as mesmas do servidor (há um teste que confere uma contra a outra).
- O resto da Situação de Carga continua pelo servidor do GSL, que agora grava no Firebase.
- **Mesmo link, mesma entrada (usuário + PIN), mesma matriz de acesso.** Quem só **vê** não grava e quem não tem a filial não lê — conferido pelo próprio Firebase (regras), não só pela tela.
- **As abas `CARGA_*` viram cópia**, atualizada a cada 15 minutos (relatórios e BI continuam lendo). Não edite essas abas à mão depois de ligar.
- Selo no cabeçalho: **"Ao vivo · Firebase"**; se um computador não alcançar o Firebase, **"Firebase fora · pelo servidor"** e a tela funciona como antes.

### Como ligar
Siga o guia **`docs/firebase-setup.md`** (para o gerente e a TI): criar o projeto na conta da Bartofil (Firestore em `southamerica-east1`), registrar o app da Web, gerar a chave da conta de serviço e colar nas **Propriedades do script** (`FIREBASE_CONFIG` e `FIREBASE_SA_JSON` — a chave **nunca** por e-mail ou chat), publicar as regras (`firebase/firestore.rules`), liberar na rede `firestore.googleapis.com`, `identitytoolkit.googleapis.com` e `securetoken.googleapis.com`, e então, na Situação de Carga → **Diagnóstico** (administrador): **Simular migração** → **Migrar e ligar o Firebase**.

**Desligar:** Diagnóstico → **Exportar cópia para a planilha agora** e `FIREBASE_CARGA_ATIVO` = `NAO`. Para religar depois, rode **Migrar e ligar** de novo.

### Arquivos para colar no Apps Script
**Substituir** (abra cada um no Apps Script, apague o conteúdo e cole o novo da pasta `GSL/`):
- `Banco.gs`
- `Carga.gs`
- `Codigo.gs`
- `App.html`
- `Carga.html`
- `CargaEstilo.html`

**Criar:**
- `Firebase` (Script) — conteúdo de `Firebase.gs`
- `FirebaseSdk` (HTML) — conteúdo de `FirebaseSdk.html` (o SDK do Firebase comprimido: uma linha comprida de letras e números; cole inteiro)

Depois: **Implantar › Gerenciar implantações › editar (lápis) › Versão: Nova versão › Implantar**, mantendo **"Executar como: Eu"** e **"Quem pode acessar: Qualquer pessoa em Bartofil"**. O endereço `/exec` continua o mesmo.

Se aparecer a faixa **"Atualização incompleta do GSL"**, ela diz qual arquivo ficou para trás (os desta entrega têm o carimbo `2026.12.09`; `BufferCarga.gs` continua com `2026.12.08`; `Instalacao.gs` e `CargaVeiculos.html` com `2026.11.28`; `Emails.gs`, `Desempenho.gs`, `Estilo.html`, `Index.html` e os leitores de PDF com `2026.11.27`; os outros com `2026.11.26`). O `FirebaseSdk` só é conferido com a chave ligada.

## Entrega de 08/12 (correção do envio da situação de carga)

Esta entrega vai **por cima da de 28/11** e corrige o "envio o PDF (ou o texto colado) e nada acontece": a tela continuava em **"Nenhuma situação de carga enviada ainda"** em todas as abas. O banco não muda de versão (continua na 8.16) e nenhum dado é apagado.

### O que acontecia
O envio **era gravado** na aba `CARGA_SNAPSHOTS` (por isso o selo do Agente Sincronizador mudava), mas a tela não o enxergava. No Google de verdade, uma célula que não está com o formato **Texto sem formatação** converte o que recebe: a data de emissão `2026-11-25T08:48:58` vira **data** do Sheets, número vira número e texto que começa com `=`, `+` ou `-` vira fórmula. A tela procurava a emissão como texto, não achava e descartava o envio em silêncio — e, como ela não via o envio, o mesmo PDF podia ser enviado de novo sem a recusa de "já foi enviada". No emulador dos nossos testes a aba sempre estava como texto, por isso lá funcionava. Esse caso agora está reproduzido nos testes (a aba sem o formato texto) e corrigido.

### O que mudou
- **As abas da Situação de Carga (`CARGA_*`) só guardam texto.** Cada gravação marca o trecho que vai escrever como texto **antes** de escrever (inclusive linha nova além do fim da grade e a descida do Agente Sincronizador). O que a planilha já tinha convertido em data (os envios "sumidos") volta a ser lido como o texto do GSL: **os envios que você já mandou aparecem** depois de publicar esta versão.
- **O texto das cargas** (colunas `CARGAS`, `CARGAS_2`, `CARGAS_3`, até 45 mil caracteres cada) é cortado num ponto seguro: nenhum pedaço começa com aspa simples, `=`, `+`, `-`, `@` ou espaço, e nenhum emoji é partido ao meio.
- **Se o Google recusar a gravação das propriedades do script** (loja cheia), o envio continua aparecendo: as cópias velhas do cache saem na hora, em vez de valerem por até 30 minutos.
- **Depois de "Salvar situação", a tela diz o que o servidor gravou**: uma faixa verde no topo com o número de cargas, a emissão, a hora da gravação e o número do envio, **conferidos pelo servidor** (ele relê a planilha e a leitura da tela depois de gravar). Se o servidor gravou e a tela não estiver lendo, aparece uma **janela vermelha** com o motivo. Se a recusa vier do servidor (PDF mais velho, repetido, sem cargas), ela continua aparecendo dentro da janela do envio.
- **Envio gravado que a tela não consegue ler** (por exemplo, uma linha digitada à mão na planilha) agora aparece como um **aviso vermelho** no topo, em vez de a tela ficar como se nada tivesse sido enviado.

### Diagnóstico da Situação de Carga (só o administrador)
Na Situação de Carga, botão **Diagnóstico** no cabeçalho (ao lado de "Modo TV"). Funciona também no computador em que o Google barra a conversa (vai pela página). Ele mostra:
- **Veredito** no topo (verde: a tela lê os envios; vermelho: o que está errado).
- **Banco e filial**: a filial e a planilha que a tela lê, se é o banco mestre e as versões.
- **Fusos**: o do projeto do Apps Script, o usado pelo GSL e o da planilha.
- **Aba CARGA_SNAPSHOTS**: linhas (com as excluídas), colunas que faltam e o **formato** da coluna `EMITIDO_EM` (o certo é `@`).
- **As 3 últimas linhas**: o valor bruto de `EMITIDO_EM` e `ENVIADO_EM` **com o tipo** (`String` é o certo; `Date` é a conversão do Sheets), o que a tela entende dele, o tamanho das células `CARGAS` e quantas cargas foram lidas.
- **O que a tela lê**, **cópias e gerações** (inclui o tamanho das propriedades do script, de 500 KB), a fila do sincronizador e os **últimos erros do servidor** (envios recusados, gerações não publicadas e as falhas de Situação de Carga e PDF do medidor de Desempenho).
- **Testar leitor de PDF**: baixa o leitor do projeto, descomprime e lê um PDF de teste neste computador; mostra de onde o leitor veio e quanto tempo levou.
- **Copiar**: copia tudo em texto. Se algo ficar vermelho, mande a cópia para o suporte do GSL.

Se o mesmo PDF foi enviado várias vezes enquanto a tela não mostrava nada, esses envios aparecem agora no **Histórico**. Para tirar o mais recente, use **Desfazer este envio** no Histórico, como antes (um por vez, do mais novo para o mais velho).

### Arquivos para colar no Apps Script
**Substituir** (abra cada um no Apps Script, apague o conteúdo e cole o novo da pasta `GSL/`):
- `Banco.gs`
- `BufferCarga.gs`
- `Carga.gs`
- `Codigo.gs`
- `App.html`
- `Carga.html`
- `CargaEstilo.html`

**Criar:** nenhum arquivo novo.

Depois: **Implantar › Gerenciar implantações › editar (lápis) › Versão: Nova versão › Implantar**, mantendo **"Executar como: Eu"** e **"Quem pode acessar: Qualquer pessoa em Bartofil"**. O endereço `/exec` continua o mesmo.

Se aparecer a faixa **"Atualização incompleta do GSL"**, ela diz qual arquivo ficou para trás (os 7 desta entrega têm o carimbo `2026.12.08`; `Instalacao.gs` e `CargaVeiculos.html` continuam com `2026.11.28`; `Emails.gs`, `Desempenho.gs`, `Estilo.html`, `Index.html` e os leitores de PDF com `2026.11.27`; os outros com `2026.11.26`).

**Para conferir em produção:** publique, abra a Situação de Carga com o usuário administrador e clique em **Diagnóstico**. Os envios antigos devem aparecer (o veredito fica verde) e, nas últimas linhas, `EMITIDO_EM` pode ainda aparecer como `Date` (é a linha antiga; a leitura já entende). Envie um PDF novo: a faixa verde "Envio salvo e conferido pelo servidor" tem de aparecer, e no Diagnóstico a última linha passa a ter `EMITIDO_EM` como `String` e formato `@`.

## Entrega de 28/11 (Agente Sincronizador, tela de BOX nova, Miudeza, abas e FlowRack)

Esta entrega vai **por cima da de 27/11** e traz **todos os arquivos** do GSL (cole tudo por cima; veja a lista de arquivos novos no fim desta seção). O banco não muda de versão (continua na 8.16) e nenhum dado é apagado.

### Tela de BOX nova (Situação de Carga › Boxes)
- **Situação dos BOXs** com as docas de verdade, vistas de cima, na mesma ordem e cores da planilha (26 até 1, número no amarelo, Livre verde, Ocupado vermelho; boxes 1–2 da Loja Feira de Santana e 3 da Loja Vitória da Conquista): pátio com as vagas pintadas, os **caminhões da Bartofil vistos de cima, de ré** (Carreta, Truck, Toco, 3/4, VUC e Fiorino, imagens geradas com o Gemini, com a marca no teto), a parede com as portas e a luz da doca, e as cargas de cada box em cartõezinhos com separação, conferência e o gargalo.
- Tocar no box abre um **painel lateral grande** com as ações (Chegou, Carregando, Carregada, Editar, Registrar carga neste box, Bloquear/Liberar).
- **Registrar carga** é um formulário grande, sem rolagem lateral: andamento da carga enquanto digita, motorista do cadastro preenchendo a placa, sugestões de destino, boxes livres primeiro e o tipo de veículo escolhido pela figura.
- **Tela da Miudeza corrigida** (os carrinhos eram desenhados com um valor errado e a aba parava). Se uma aba der erro, a mensagem aparece nela mesma e as outras continuam.
- **Menos abas:** saíram Grandeza, Blocado, Pesáveis e Nobre Grandeza (estão juntas na Supervisão G·NG·P·B).
- **FlowRack com 4 andares (1º a 4º)**; quem já estava alocado foi remanejado sozinho (o térreo virou o 1º).

### O que você vai notar
- **A Situação de Carga grava na hora.** Antes, cada clique (mover uma pessoa, salvar a alocação, registrar uma carga, chegou, box, paleteira…) abria a planilha do banco, escrevia, esperava o Google confirmar e só então respondia. Agora o servidor guarda a alteração na memória dele (o cache do Apps Script) e numa **cópia de segurança** (as propriedades do script) e responde em seguida. A planilha recebe tudo **de uma vez, a cada 5 minutos**. No teste com o modelo de tempo do Google, o servidor passou de **~3 s para ~0,4 s** por clique (salvar 5 pessoas em lote: de ~8 s para ~0,9 s). Os números de verdade aparecem no painel **Desempenho** (a coluna **Servidor** agora inclui as gravações).
- **Selo no cabeçalho da Situação de Carga:** **"Planilha em dia"** (verde) ou **"N alterações na fila · Sincronizar"** (amarelo). As alterações da fila **já estão salvas** e já aparecem para todo mundo; o selo só diz que a planilha do banco ainda não as recebeu. Quem edita a Situação de Carga pode clicar em **Sincronizar** para gravar na planilha na hora.
- **Alocação em lote mais leve:** o **Salvar** da Equipe (várias pessoas de uma vez) grava a cópia de segurança uma vez por tabela, não uma vez por pessoa.
- **Ao vivo mais rápido:** as outras telas e a TV do CD veem a alteração em até **6 s** (antes, 12 s).
- **Funciona de madrugada também:** a descida para a planilha roda a qualquer hora (o turno da noite grava normalmente), no mesmo gatilho do aquecimento (de 5 em 5 minutos). Ele precisa estar ligado (**Ligar rotinas automáticas**, como antes).

### Quais tabelas
Só as 10 tabelas leves da Situação de Carga: `CARGA_EQUIPE`, `CARGA_EQUIPAMENTOS`, `CARGA_SEQUENCIA`, `CARGA_PRESENCA`, `CARGA_PASSAGEM`, `CARGA_BOXES`, `CARGA_CARREGAMENTO`, `CARGA_PESSOAS`, `CARGA_ALOCACOES` e `CARGA_CADASTRO`. Os envios do PDF (`CARGA_SNAPSHOTS`) e todos os outros módulos continuam gravando direto na planilha, como sempre.

### Não mexa à mão nestas 10 abas (entre uma descida e outra)
O GSL é o dono dessas 10 abas. Na descida, ele escreve **só as células que o GSL mudou** desde a última descida (e as linhas novas no fim); o resto da aba fica como está. Por isso:
- Uma célula que **você** mudou à mão e que **o GSL também mudou** no mesmo intervalo **volta ao valor do GSL**.
- O que você digitar à mão só aparece nas telas depois da próxima descida ou do botão **Atualizar dados**.

Se precisar corrigir algo à mão: clique em **Sincronizar** (o selo fica **"Planilha em dia"**), faça a correção na planilha e clique em **Atualizar dados** (barra lateral). As linhas excluídas continuam na planilha (exclusão lógica, `EXCLUIDO = SIM`), como antes.

### Segurança dos dados
- Uma gravação só é confirmada na tela depois que a **cópia de segurança** foi gravada. Se o cache do Google se perder (ou a execução cair antes da descida), a tabela é remontada da planilha **mais** a cópia de segurança — nunca só da planilha antiga.
- Se a fila crescer demais (mais de 180 KB numa tabela ou 320 KB no total; a loja de propriedades do Google aceita 500 KB) ou as propriedades falharem, aquela gravação vai **direto para a planilha** na hora (só fica mais lenta, como era antes).
- Na atualização do banco (versão nova do esquema), no **Atualizar dados** e na instalação, a fila desce para a planilha antes; durante a atualização do banco tudo grava direto na planilha.

### Como desligar (chave de emergência)
No Apps Script: **Configurações do projeto (engrenagem) › Propriedades do script › Adicionar propriedade**: `BUFFER_CARGA_ATIVO` = `NAO`. Vale na próxima chamada: o que estiver na fila desce para a planilha **antes**, e daí em diante tudo grava direto na planilha, como antes desta entrega (o selo fica "Planilha em dia"). Para religar, apague a propriedade (ou ponha `SIM`). Não precisa publicar versão nova para ligar ou desligar.

### Arquivos para colar no Apps Script
Abra o projeto do GSL no Apps Script e, da pasta `GSL/`:

**Substituir todos** os arquivos que já existem no projeto pelos da pasta `GSL/` (abra cada um no Apps Script, apague o conteúdo e cole o novo).

**Criar** os que ainda não existem (no Apps Script: **+ › Script** para `.gs` e **+ › HTML** para `.html`, com o nome exatamente igual, sem a extensão). Se você publicou a entrega de 27/11, os novos agora são:
- `BufferCarga` (Script)
- `CargaVeiculos` (HTML) — as imagens dos caminhões
Se ainda não publicou a de 27/11, crie também `Desempenho` (Script), `LeitorPdf` (HTML) e `LeitorPdfTrabalhador` (HTML).

Depois: **Implantar › Gerenciar implantações › editar (lápis) › Versão: Nova versão › Implantar**, mantendo **"Executar como: Eu"** e **"Quem pode acessar: Qualquer pessoa em Bartofil"**. O endereço `/exec` continua o mesmo.

Se aparecer a faixa **"Atualização incompleta do GSL"**, ela diz qual arquivo ficou para trás (os desta entrega têm o carimbo `2026.11.28`; `Emails.gs`, `Desempenho.gs`, `Estilo.html`, `Index.html` e os leitores de PDF continuam com `2026.11.27`; os outros, com `2026.11.26`).

## Entrega de 27/11 (desempenho, login, leitor de PDF, envio da situação de carga)

Esta entrega vai **por cima da de 26/11** (GSL 4.3). O banco não muda (continua na 8.16) e nenhum dado é mexido.

### O que você vai notar
- **Enviar a situação de carga "não fazia nada" — corrigido.** Eram três problemas juntos:
  1. **Texto colado do visor de PDF do Chrome** (Ctrl+A, Ctrl+C no PDF aberto no navegador): o visor entrega cada pedaço da linha numa linha separada, e o GSL só entendia o texto no formato de uma linha por carga. Ele lia **0 cargas** e o botão **Salvar** ficava apagado, sem dizer por quê. Agora o GSL lê os dois formatos e, se algum número de carga não for lido, diz qual e o motivo.
  2. **Salvar apagado sem explicação** (relatório sem a data de emissão, igual ou mais velho que o último, nenhuma carga): agora o motivo aparece embaixo do botão.
  3. **Computador que barra o Google** (o envio vai "pela página"): aos 6 s aparecia um "Continuar" que mandava o mesmo envio de novo no meio da gravação, e a tela voltava com a situação de antes. Agora a tela só avisa que o Google está demorando, e o servidor, se receber o mesmo envio repetido, espera o primeiro terminar. Se o envio for recusado, aparece uma janela **"A situação de carga NÃO foi salva"** com o motivo (antes era um aviso que sumia em 7 s).
- **Leitor de PDF dentro do GSL.** O leitor de PDF (pdf.js) agora vem do próprio projeto do Apps Script (arquivos `LeitorPdf` e `LeitorPdfTrabalhador`), sem depender de um site de fora (cdnjs), que alguns computadores da rede bloqueavam. Na primeira vez ele fica guardado no navegador; nas seguintes abre na hora. Se mesmo assim não abrir, a tela explica o caminho do texto colado (Ctrl+A, Ctrl+C, Ctrl+V) com um botão que já abre a caixa.
- **Entrada mais confiável ("problema de conexão com o Google").**
  - Se a conexão com o Google piscar (rede instável, Google ocupado), o Entrar **tenta de novo sozinho**, com uma pequena espera, sem pedir outro clique.
  - Se o computador barra a conversa com o Google, a entrada já vai **pela página** (recarrega com o menu), sem esperar.
  - O botão nunca fica preso em "Entrando…" ou "Abrindo…": com **20 s** sem resposta do Google, ele volta com o aviso, e o próximo clique vai pela página, que não depende dessa conversa. O mesmo vale para o **F5** e o "Continuar como…".
- **Página mais leve na abertura.** A tela de entrada chega sem os módulos pesados (Painéis, Jovem Aprendiz e Situação de Carga); eles vêm por trás enquanto a pessoa digita o PIN. Abrir uma tela que falhou por rede **tenta de novo sozinho**; nenhuma tela fica parada em "Carregando…" para sempre.
- **Modo leve automático.** Em computador sem placa de vídeo (área de trabalho remota, "cloud"), o GSL liga sozinho o **modo leve** (sem sombras, desfoques e animações). O botão ⚡ do menu liga e desliga; a escolha da pessoa vale nas próximas aberturas.
- **Aquecimento de 5 em 5 minutos.** O servidor "acorda" a cada 5 min das 5h às 21h, para quem chega não pegar o Google frio. Não precisa fazer nada: o gatilho antigo (de 15 em 15) passa sozinho para 5 em 5 na primeira vez que rodar. Liga e desliga no painel Desempenho.
- **Situação de Carga: alocação em lote.** Na Equipe, arrastar várias pessoas e marcar faltas só muda a tela; a barra mostra as alterações pendentes com **Salvar** (grava tudo de uma vez) e **Descartar**. Se outra pessoa mudou alguém no meio, o GSL avisa e reaplica a sua edição por cima. Sair da tela com alterações pendentes pergunta antes.
- **Situação de Carga: saiu a aba "Escala 5x2".** A regra da escala continua igual (subturnos, folgas, disponíveis, alocação automática). Os subturnos (A1/A2, C1/C2) agora se marcam na **Equipe**, pelo botão **Subturnos** (em lote) ou pelo menu de cada pessoa.

### Painel de Desempenho (só o administrador)
**Configuração › Sistema › Desempenho.** Cada computador mede o que a pessoa sente (abrir a página, entrar, abrir telas, gravar, desenhar a tela) e manda para o servidor; nada de dado das telas, só nomes de tela, tempos e a descrição do computador. Como ler:
- **p50** é o tempo normal (metade das vezes foi mais rápido); **p90** é o "dia ruim" (9 de cada 10 vezes); **Pior** é a vez mais lenta.
- **Servidor** é quanto do tempo foi o Apps Script trabalhando. O resto (p50 menos servidor) é o caminho: internet, Google e o computador.
- **Por computador:** dê um nome a cada computador no campo "Nome deste computador" (ex.: "Cloud expedição 2"). Abrir a página lento **só em alguns** computadores = o computador ou a rede dele; lento **em todos** = o Google (veja se o aquecimento está ligado).
- **Falhas** e **Pela página** altos num computador = o Google recusando a conversa ali (normalmente várias contas Google no mesmo navegador): use um perfil do Chrome só com a conta @bartofil.com.br.
- **Desenhar a tela** alto = computador sem placa de vídeo (o modo leve ajuda).
- **Últimos erros** (6 h) e **Por dia** (14 dias) mostram quando e onde. **Exportar** baixa tudo numa planilha CSV.

### Arquivos para colar no Apps Script
Abra o projeto do GSL no Apps Script e, da pasta `GSL/`:

**Substituir** (abra o arquivo no Apps Script, apague todo o conteúdo e cole o novo):
- `App.html`
- `Banco.gs`
- `Carga.gs`
- `Carga.html`
- `CargaEstilo.html`
- `Codigo.gs`
- `Emails.gs`
- `Estilo.html`
- `Index.html`

**Criar novos** (no Apps Script: **+ › Script** para o `.gs` e **+ › HTML** para os `.html`; digite o nome exatamente assim, sem a extensão, e cole o conteúdo):
- `Desempenho` (Script) — conteúdo de `Desempenho.gs`
- `LeitorPdf` (HTML) — conteúdo de `LeitorPdf.html`
- `LeitorPdfTrabalhador` (HTML) — conteúdo de `LeitorPdfTrabalhador.html`

Os arquivos `LeitorPdf` e `LeitorPdfTrabalhador` são grandes (uma linha comprida de letras e números: é o leitor de PDF comprimido). Cole inteiros.

Depois: **Implantar › Gerenciar implantações › editar (lápis) › Versão: Nova versão › Implantar**, mantendo **"Executar como: Eu"** e **"Quem pode acessar: Qualquer pessoa em Bartofil"**. O endereço `/exec` continua o mesmo.

Se aparecer a faixa **"Atualização incompleta do GSL"**, ela diz qual arquivo ficou para trás (os desta entrega têm o carimbo `2026.11.27`; os outros continuam com `2026.11.26`). A faixa também avisa se `LeitorPdf` ou `LeitorPdfTrabalhador` faltarem ou estiverem com outro nome.

## Entrega de 26/11 (GSL 4.3: acessos em 3 faixas, pasta compartilhada, Plano de Ação novo, Situação de Carga, visual novo)

**Pacote:** o `GSL-4.3-26-11.zip` tem o projeto inteiro (pasta `GSL/` para colar no Apps Script, a pasta `GSL-Local/` já montada, as ferramentas e os testes). Nesta entrega **quase todos os arquivos mudaram**: cole todos os `.gs` e `.html` da pasta `GSL/` por cima dos atuais e crie os novos: `Carga.gs`, `Carga.html`, `CargaEstilo.html` e `PlanoEstilo.html` (no Apps Script: **+ › Script** para o `.gs` e **+ › HTML** para os `.html`, com o nome sem a extensão). Depois: **Implantar › Gerenciar implantações › editar › Nova versão**.

**Banco:** sobe sozinho da 8.11 para a **8.16** na primeira abertura, sem apagar nada:
- 8.12: matriz de acesso em 3 faixas (`PERFIS.TELA_<menu>` = OCULTO/VER/EDITAR, `ACESSOS.AJUSTES`, `ATIVIDADES.ENTREGUE_POR`);
- 8.13: situações e parecer no Plano de Ação (`ACOES.PRIORIDADE`, `PARECER`, `TRATATIVA`, `AUTOR`, `DESTINATARIO`, `LEGENDAS`…);
- 8.14: Situação de Carga (`CARGA_SNAPSHOTS`, `CARGA_EQUIPE`, `CARGA_EQUIPAMENTOS`);
- 8.15: Situação de Carga, fase 2 (`CARGA_SEQUENCIA`, `CARGA_PRESENCA`, `CARGA_PASSAGEM`, `CARGA_BOXES`, `CARGA_CARREGAMENTO`, `CARGA_EQUIPE.RUA`);
- 8.16: Situação de Carga, fase 3 (`CARGA_PESSOAS` com o subturno, `CARGA_ALOCACOES`, `CARGA_CADASTRO`, `CARGA_CARREGAMENTO.DESCRICAO`, check-outs por depósito; parâmetros novos `CARGA_BOXES_ORDEM` e `CARGA_BOXES_LOJA`). Os passos da carga são protegidos: se um falhar, a versão não é marcada e ele tenta de novo na próxima abertura; rodar de novo não duplica nada.

Se aparecer a faixa **"Atualização incompleta do GSL"**, ela diz qual arquivo ficou para trás (todos têm o carimbo `2026.11.26`).

### Perfis de acesso: Oculto, Ver, Ver e editar (8.12)
- Em **Pessoas e acessos › Níveis de acesso**, cada menu tem uma de três faixas por nível: **Oculto** (o menu não existe para a pessoa: sem cartão, sem link, sem dado), **Ver** (abre e lê tudo, exporta; nenhum botão de gravar, e o servidor recusa qualquer gravação) e **Ver e editar**.
- Cada pessoa pode ter um **ajuste por menu** por cima do nível dela.
- Quem decide, nesta ordem: o painel na filial (Desativado/Não usar some para todos; Oculto só o administrador vê) → o ajuste da pessoa → a faixa do nível. A única trava: no nível ADMIN, **Pessoas e acessos** é sempre "Ver e editar" (ninguém se tranca do lado de fora).
- Toda ação do sistema diz de qual menu é; o servidor confere a faixa antes de qualquer coisa. Um teste passa por todas as ações e todas as faixas.
- Regra nova: **ninguém valida a própria entrega**.
- O banco antigo é convertido sozinho (tela liberada + permissão que gravava = Ver e editar; liberada sem permissão = Ver; não liberada = Oculto). Menu novo ganha o padrão de cada nível: a **Situação de Carga** entra como Ver e editar para GERENTE e COORDENADOR e Ver para CONSULTA.
- Para confirmar: o coordenador precisa de "Ver e editar" no Plano de Ação para concluir as ações dele; "Ver" na Assiduidade mostra nomes e fichas.

### GSL na pasta compartilhada (GSL-Local)
- A pasta `GSL-Local/` abre o GSL direto do servidor de arquivos da Bartofil (`\\servidor\GSL\GSL.html`, no Chrome), sem programa instalado. As telas rodam no computador; os dados, os e-mails, as planilhas e as fotos continuam no Google, pela mesma implantação.
- **Configurar uma vez:**
  1. No Apps Script, **Implantar › Gerenciar implantações › editar**: "Executar como: eu" e **"Quem pode acessar: Qualquer pessoa"** (a pasta local não carrega a conta Google). A entrada continua sendo e-mail e PIN.
  2. Copie o endereço `/exec` da implantação para o `gsl-config.js` da pasta (ou monte a pasta com `node ferramentas/montar-local.js --url https://script.google.com/macros/s/SEU_ID/exec`).
  3. Copie a pasta `GSL-Local` inteira para a pasta compartilhada.
- **Atualizar:** a cada entrega, monte a pasta de novo e copie por cima (o `gsl-config.js` é preservado). Se a pasta ficar de outra versão, o GSL avisa.
- Segurança com o endereço aberto: só as portas da API entram sem sessão (entrada, sonda); o resto exige a sessão do PIN. **PIN errado:** 5 erros travam 10 minutos e, a partir de 26/11, **20 erros no dia travam a entrada daquele e-mail até o dia seguinte** (o administrador destrava zerando o PIN; fica no LOG).
- Ainda falta testar no Google de verdade: o acesso entre a pasta e o `/exec` e os gatilhos agendados com a implantação aberta.

### Entrada só com o usuário
Na tela de entrada basta digitar o usuário (`joao.silva`); o `@bartofil.com.br` fica fixo no campo e o servidor completa. Quem digitar o e-mail inteiro (outro domínio, conta do administrador) entra como antes.

### Plano de Ação: situações e parecer do gerente (8.13)
O Plano de Ação (Calendário e Limpeza) segue o modelo do "Relatório de Ocorrências e Ações". Quem tem "Ver e editar" registra uma **situação**: título, prioridade (**Alta, Média, Normal**), descrição com negrito, itálico, sublinhado, destaque e listas, fotos com legenda e o gerente que vai decidir. O gerente recebe um e-mail e dá o **parecer**:
- **Tratar / Incluir ação:** como será tratado, responsáveis e prazo; a situação vira ação, com comentários, @menções e conclusão com foto, como antes;
- **Outro momento:** com data para rever;
- **Nada a fazer.**

A tela tem o placar (Total, Tratar/Ação, Outro momento, Sem ação, Pendente), filtros por parecer e situação, busca e cartões numerados com a grade de fotos. O botão **Relatório** gera o PDF A4 no layout Bartofil. A situação aparece para quem registrou, para o gerente, para os responsáveis e para quem foi marcado. A **ação direta** (reuniões de turno) continua. As ações que já existiam viram "Tratar", com os mesmos responsáveis, prazo e histórico, e continuam visíveis para as mesmas pessoas. Na Limpeza, a criticidade virou a prioridade (Baixa = Normal).

### Situação de Carga (8.14 e 8.15)
Módulo novo, o primeiro do menu. Quem tem "Ver e editar" envia o PDF **"Situação de Expedição das Cargas em Processo"** várias vezes por dia: o GSL lê o arquivo no próprio navegador (cargas, depósitos, separação e conferência, as cargas de **24 h** pelo "*" e pela faixa amarela, a hora da emissão), mostra uma prévia e guarda cada envio. Envio repetido ou mais velho que o último é recusado; o último pode ser desfeito. As células a/b do relatório são **lotes** (6/9 = 6 de 9 lotes prontos).
- **Cargas:** uma linha por carga; o "-" (depósito sem lote naquela carga) fica apagado e não entra em conta nenhuma; o depósito **gargalo** de cada carga fica marcado; a carga só está pronta quando todos os depósitos que têm lote nela terminam.
- **Painel do CD** e **Todos os depósitos:** os seis depósitos (Grandeza, Miudeza, Blocado, Pesáveis, Nobre, Nobre Grandeza) com %, lotes que faltam, ritmo (lotes/h), previsão, pessoas e equipamentos; **Equilíbrio entre depósitos** (Equilibrado / Atenção / Desequilibrado, com sugestão de quem mover) e as **cargas travadas** (um depósito pronto e outro atrás).
- **Supervisão G · NG · P · B:** Grandeza, Nobre Grandeza, Pesáveis e Blocado lado a lado (a mesma supervisão), com o pool de **12 paleteiras**.
- **Equipe:** as pessoas vêm do Quadro do CD e são arrastadas (ou tocadas, no celular) para cada depósito e função. Os **turnos pelo horário** (padrão A 06:50–16:14, B 16:04–01:01, C 23:00–07:00, editáveis) mostram primeiro quem está em serviço; na sobreposição, as duas equipes. **Faltou:** a pessoa fica vermelha e não pode ser alocada até o fim do turno dela.
- **Paleteiras e check-outs** seguem as pessoas: cada separador da supervisão G·NG·P·B usa uma das 12 paleteiras e cada conferente da Miudeza e do Nobre usa um check-out do próprio depósito (**8 na Miudeza, 10 no Nobre**); falta de equipamento aparece como "faltam N". A **Miudeza** conta os **35 carrinhos**. Manutenção é marcada à mão. As quantidades se editam na tela.
- **Nobre (flowrack):** o prédio com térreo e 1º ao 4º andar, as ruas de cada andar (6 por andar, ajustável) e as pessoas por andar ou rua.
- **Sequência:** a fila de trabalho do supervisor (arrastar, ou ⤒ ↑ ↓ no celular), gravada para todos e conferida com o PDF: em curso, deveria ter começado, fora de sequência, 24 h fora do topo. Cargas novas entram no fim; um botão traz as 24 h para o topo.
- **Boxes e pátio:** o controle das docas **dentro do GSL**, no lugar da planilha do carregamento: 26 boxes (ajustável), o veículo desenhado por tipo com a marca Bartofil (leve, VUC, 3/4, toco, truck, carreta), motorista, situação (a mesma lista da planilha), chegada, **Chegou / Carregando / Carregada**, bloqueio de box e avisos cruzados com o PDF (carga pronta sem veículo, veículo encostado com carga longe de pronta, box diferente do relatório, prioridade com problema, carga de fora num box de loja). "Importar da planilha antiga" lê uma vez o estado atual (nunca grava na planilha).
- **Passagem de turno:** na sobreposição, o resumo (cargas abertas com as 24 h primeiro, gargalos, alocação, manutenção, faltas); quem sai confirma e quem entra marca **Ciente**.
- **Histórico:** abrir qualquer situação já lançada (só leitura) e comparar dois envios.
- **Modo TV** passa pelas telas sozinho; tudo atualiza para todos em cerca de 12 s. Se um dia ficar lento, a parte "ao vivo" está isolada para trocar por Firebase sem mexer no resto (sinal de que é hora: as telas demorando visivelmente para mostrar o que outro arrastou, ou o Google recusando chamadas por excesso).
- Os limites do equilíbrio, o peso das cargas de 24 h, os turnos, a ordem das docas, os boxes das lojas e as cargas "em curso" ficam em **Configuração › Outros parâmetros** ou na própria tela (Turnos › Ajustes).
- Na versão da pasta compartilhada, o leitor de PDF vai junto, na pasta `vendor/`.
- **A confirmar:** os horários definitivos dos turnos (os de hoje são os do exemplo da escala 5x2) e quantas ruas tem cada andar do flowrack. A escala de café ainda não entrou.

### Situação de Carga, fase 3 (8.16): escala 5x2, alocação automática, boxes como a planilha
- **Escala 5x2 (aba nova):** o Turno A tem os subturnos **A1** (folga domingo e segunda) e **A2** (folga domingo e terça) — no sábado trabalham os dois; o Turno C tem **C1** e **C2** do mesmo jeito; o B trabalha de segunda a sexta; o Recebimento do Turno A e a equipe ADM seguem o horário ADM (08:00–17:48, segunda a sexta). A aba mostra a disponibilidade de cada dia da semana por turno, subturno e depósito, quem está de folga hoje e quem ainda não tem subturno marcado (marca-se em lote). Em **Equipe**, os disponíveis vêm pela escala, com quem está de folga hoje à parte.
- **Alocação automática:** quando o turno começa, cada separador e conferente do turno vai sozinho para o depósito e a função do Quadro do CD (menos quem está de folga ou com falta; quem já foi alocado à mão fica onde está; no Nobre, para o andar com menos gente). Quando o turno termina, o turno sai da alocação. Uma nota na Equipe diz o que foi feito, por quem e quando, com **Desfazer**. **Alocar pela função** faz o mesmo na hora, para quem estiver marcado.
- **Check-outs por depósito:** 8 da Miudeza e 10 do Nobre (as quantidades se editam); cada conferente usa um do depósito dele.
- **Boxes › Situação dos BOXs (a vista que abre primeiro):** a cópia da aba da planilha, que é a planta das docas do CD — a faixa com o caminhão da Bartofil e "BOX DE CARREGAMENTO FEIRA DE SANTANA" e **uma fila de docas, da esquerda para a direita 26, 25 … 2, 1** (a ordem se ajusta em Turnos › Ajustes). Em cada doca, de cima para baixo: o pátio cinza com o veículo e a faixa do tipo nas cores da planilha (truck/toco azul-escuro, 3/4 azul, leve azul-claro, outro roxo), o número no amarelo, a situação escrita em pé (**Livre** verde, **Ocupado** vermelho, Carregando, Reservado, Bloqueado) e as cargas do box (número curto, com a separação e a conferência do PDF em duas barrinhas). Os avisos aparecem como selo na doca. **Toque na doca** abre o painel com as cargas e os botões Chegou, Carregando, Carregada, editar, registrar e bloquear; **arraste** uma carga do pátio, de outra doca ou da grade Controle (pela alça ⠿) para a doca. Na TV as 26 docas cabem numa linha; no celular a fila rola de lado. **Imprimir o quadro** sai em A4 deitado com o mesmo desenho; o Excel traz a aba Situação dos BOXs na ordem das docas.
- **Boxes › Controle:** a grade com as colunas da planilha (CARGA, COMPLEMENTO, PRIORIDADE, BOX, CARRO, DESCRIÇÃO, MOTORISTA, CARREGADA?, OBSERVAÇÃO, HORÁRIO CHEGADA): escrever na célula grava, colar várias linhas do Excel/Google Planilhas grava todas, a última linha cria carga, filtro e ordenação por coluna, exportar Excel/CSV e imprimir. Em cima, a fila compacta das docas para soltar as cargas. **Cadastros:** motoristas (código, nome, placa), destinos, horários e a lista de observações, que completam a grade. **Detalhes:** os cartões das docas da versão anterior. O resumo no alto: caminhões, caminhões carregados, cargas, cargas carregadas, boxes livres e ocupados e caminhões por tipo.
- **Boxes das lojas:** os boxes **1 e 2 são reservados para as cargas da loja de Feira de Santana** e o **3 para as da loja de Vitória da Conquista** (ajustável em Turnos › Ajustes, ou "nenhum"). A carga que vem no PDF com o box de uma loja (normalmente sem veículo, às vezes com várias cargas no nome, como "762787/762788/762789/762790") é marcada **Loja** e entra sozinha no box dela, sem registro e sem veículo; não gera os avisos de "pronta sem veículo", "sem registro no pátio" nem "box diferente" e continua contando na separação, na conferência e na sequência. No painel da doca: **Carregada** (registra já carregada) ou **Registrar**. Uma carga que não é da loja posta nos boxes 1–3 gera aviso.
- **Saiu:** o tempo de veículo encostado e o aviso de permanência no box (a hora da chegada continua aparecendo e gravada).

### Visual novo
Saíram as estrelas, a nebulosa e o rosa. Entrou o azul Bartofil: barra lateral em degradê azul-marinho, faixa azul no topo de cada tela, cartões brancos, títulos em Poppins e texto em Inter, tarja verde e amarela da Bartofil, ícones desenhados no menu, tabelas com cabeçalho fixo e a Configuração, Pessoas e acessos, Filiais e painéis e Relatos de erro no padrão de sistema corporativo. Tema escuro em azul-noite. Nenhuma função, dado ou permissão mudou.

## Pedido de 21/10 (férias com programação, ações só para os citados, relatórios Bartofil, planilha do aprendiz)

**Férias: programar a data e acompanhar até a saída**

A aba Férias foi refeita em cima das quatro datas da aba FÉRIAS:
- **pa_inicio e pa_fim:** o período aquisitivo.
- **DTA_LIMITE:** a data em que a pessoa **pode sair** de férias. Uns 60 dias antes dela, a pessoa entra em **Programar**. Sem DTA_LIMITE, vale o dia seguinte ao pa_fim.
- **DTA_LIMITEMAX:** o **limite máximo para sair**, o último dia para começar as férias. Ele não pode passar.

**Programar:** quem pode trocar a planilha do Quadro clica em **Programar** e escolhe o início (entre "pode sair a partir de" e o limite máximo) e os dias (5 a 30, padrão 30). A janela mostra a volta e até quando entregar o aviso. A programação fica gravada no GSL; a planilha continua só de leitura. **Reprogramar** muda a data. Na ficha da pessoa ficam **Cancelar programação** e **Desfazer confirmação**.

**As cores acompanham o tempo:**

| Cor | Sem programação | Programada |
|---|---|---|
| **Azul** (no prazo) | Programar: pode sair a partir de… | Programada para… · aviso até… / Sai em… |
| **Amarelo** (atenção) | Já pode sair desde… — sem programação | Entregar o aviso até… (a semana do aviso) |
| **Laranja** (urgente) | Programe já: limite máximo em até 60 dias | Sai em N dias (a semana da saída) / Saída prevista — confirme |
| **Vermelho** (crítico) | Programe hoje (o aviso já não cabe antes do limite) / Limite máximo vencido | Saiu de férias em…? Confirme (3 dias depois) / Programada depois do limite máximo |
| **Verde** (resolvido) | — | De férias (STATUS da GERAL) / Férias cumpridas |
| **Cinza** (nada a fazer) | Em dia: ainda falta para poder sair | — |

- **Confirmar saída** fecha a programação. Quando a extração nova chega sem o período (o RH fechou), as férias contam como cumpridas sozinhas.
- **Buscar pelo nome**, no alto da aba, acha qualquer pessoa, sem precisar de acento. Mostra também quem está em dia, para programar com antecedência.
- A lista tem dois grupos, **Programar** e **Programadas**, e a linha "N de férias agora · N cumpridas nos últimos 60 dias". O calendário, a ficha, a Visão geral, o Copiar resumo e o Excel seguem a mesma lógica. O número na aba conta quem está em vermelho ou laranja.
- **Parâmetros:** aviso de férias (30 dias); entra em Programar quantos dias antes de poder sair (60); urgente com o limite máximo em até (60); dias para confirmar a saída (3). Os parâmetros "Avisar" e "Programar" da versão anterior não são mais lidos.
- Continua sem nenhuma palavra de multa.
- Na primeira entrada depois de publicar, o banco de cada filial ganha sozinho a tabela FERIAS_PROG (esquema 8.11).

**Plano de Ação: cada ação só aparece para quem está citado nela**
- Nos dois planos (Calendário e Limpeza), uma ação só aparece para os **responsáveis** e para quem foi **marcado** num comentário dela. Isso vale para a lista, os filtros, a bolinha do menu, a Gestão da Limpeza, o link do e-mail, as fotos e os comentários.
- O administrador, a gerência, a consulta e quem criou a ação **não veem** as ações em que não estão citados. Quem gere o plano continua criando ações. Editar, reabrir, cancelar e excluir só valem nas ações que a pessoa vê.
- Quem cria uma ação sem ficar entre os responsáveis recebe o aviso "Ação criada. Ela aparece só para quem está citado nela: …", e a ação sai da lista dele.
- Para quem gere o plano ficam só os números do plano inteiro (ranking por turno, total em aberto e atrasadas), sem mostrar nenhuma ação.
- **Exceção:** ação sem responsável com e-mail (as que vieram da planilha antiga da Limpeza) fica com quem gere o plano até alguém ser escolhido como responsável em Editar.

**Relatórios nas cores da Bartofil**
- Todo relatório exportado (Nobreaks, Quadro do CD, Conferência, Férias, Estoque de TI e da Limpeza) sai com a marca.
- **Excel:** título em azul, tarja verde e amarela, cabeçalho azul com texto branco, linhas zebradas, cabeçalho congelado e com filtro, e rodapé "GSL Bartofil · filial · Página X de Y". As situações vêm coloridas como na tela.
- **PDF:** logo da Bartofil, título em azul, tarja azul/verde/amarela, tabelas com cabeçalho azul e o rodapé "GSL Bartofil" em toda página. As cores saem mesmo com "Gráficos de plano de fundo" desligado.
- O vermelho só aparece como alerta: a marca não tem vermelho.

**Jovem Aprendiz: leitura da planilha corrigida**
- A aba de respostas é achada mesmo renomeada, em inglês ("Form Responses 1") ou com a Cronograma como primeira aba. Com o formulário religado, vale a aba nova ("Respostas ao formulário 2"). Antes, nesses casos, todos apareciam como "Não realizada".
- Ligar a planilha agora exige as duas abas e diz qual falta.
- Na Cronograma, rótulos como "Férias:", "Fim de contrato:", "Média Geral", o título e o cabeçalho não viram mais aprendiz. Bloco curto não pega os setores do vizinho. O contrato e as férias aparecem sem o rótulo.
- Setor repetido no cronograma conta uma vez. A avaliação num setor fora do cronograma não deixa o aprendiz "Concluído". A lista e o painel mostram o mesmo.
- A mais recente é sempre a do carimbo de data/hora, qualquer que seja a ordem da aba.
- Nota em branco não conta como zero e aparece como "—".
- Avaliação nova aparece em até 5 minutos para todos. "Trocar planilha" com o mesmo link lê na hora.
- **Conferir na planilha:** o nome do aprendiz na Cronograma não pode ter data nem dois-pontos.

**Arquivos desta entrega** (carimbo `2026.10.21`; enviados no `GSL-21-10.zip`). São os 9 que mudaram desde o pacote de 20/10:
- `Acoes.gs`, `Aprendiz.gs`, `Codigo.gs`, `Instalacao.gs`, `Quadro.gs`;
- `App.html`, `Aprendiz.html`, `Paineis.html`, `PaineisEstilo.html`.

Como publicar: cole os 9 por cima, crie uma **Nova versão** da implantação e recarregue a página (F5). Se faltar algum, a faixa amarela diz qual.

**Para conferir:**
1. **Férias:** abra o Quadro do CD › Férias, busque uma pessoa pelo nome, clique em **Programar** e salve. Ela passa para **Programadas**, com a cor do prazo.
2. **Plano de Ação:** como administrador, as ações em que você não é responsável nem marcado não aparecem mais.
3. **Relatórios:** exporte o Excel do Estoque de TI e o PDF dos Nobreaks. Os dois saem nas cores da Bartofil.
4. **Jovem Aprendiz:** abra o painel e confira se cada aprendiz está com os setores e as avaliações certas.

## Pedido de 20/10 (Google bloqueando a conexão, excluir item do estoque, primeira foto HEIC)

**"O Google bloqueou a conversa": as fotos e as gravações vão pela rota que funciona**

Em alguns computadores (várias contas Google no mesmo navegador, cookies barrados), o Google recusa a conversa direta com o sistema. O GSL já tinha a rota de reserva: grava recarregando a página. Mas essa rota deixava as fotos de fora, e era aí que o erro aparecia toda hora. Agora:
- **Ação, comentário e conclusão com foto** vão pela rota de reserva junto com as fotos. A página recarrega e a ação aparece com as fotos. A foto HEIC vai como veio e o visor converte depois.
- **O Google recusou o clique** (erro 403 ou "PERMISSION_DENIED"): nesse caso nada foi gravado, então o mesmo clique segue sozinho pela rota de reserva. Não aparece mais o erro pedindo para clicar de novo. Se o navegador exigir, aparece o botão **Continuar**.
- **A página que veio pela reserva** começava achando que o Google estava bloqueado e recusava foto e arquivo sem tentar. Por isso a primeira foto do visor dava erro e, passando para a próxima e voltando, abria. Agora o sistema confere antes e só recusa se o bloqueio for real.
- Uma **queda passageira da rede** (servidor ocupado, internet oscilando) não aparece mais como "o Google bloqueou". A mensagem diz que a conexão caiu e pede para conferir se a gravação foi feita. O visor de fotos ganhou o botão **Tentar de novo**.
- Continua precisando da conversa direta (quando o bloqueio é real): abrir uma foto no visor e anexar arquivo na entrega de atividade. Nesses casos, o melhor é usar uma janela do Chrome só com a conta @bartofil.com.br.

**Estoque (TI e Limpeza): Excluir exclui**
- **Remover** no cadastro do item agora abre uma confirmação, que diz quantas movimentações o item tem.
- **Excluir mesmo assim** apaga o item e todas as movimentações dele: saem do saldo, do histórico e dos relatórios. Um item novo com o mesmo código começa do zero. Na planilha, as linhas ficam marcadas como excluídas (EXCLUIDO = SIM), como em todo o GSL.
- **Desativar (manter o histórico)** tira o item de uso e guarda o histórico, como antes.
- Item sem movimentação: **Excluir** apaga direto.

**Arquivos desta entrega** (carimbo `2026.10.20`; enviados no `GSL-20-10.zip`). São só os 4 que mudaram desde o pacote de 19/10:
- `App.html`, `Paineis.html`, `Estoque.gs` e `Codigo.gs` (no `Codigo.gs` mudou só o carimbo).

Como publicar: cole os 4 por cima, crie uma **Nova versão** da implantação e recarregue a página (F5). Se você ainda não colou o pacote de 19/10, cole primeiro os 15 dele (`GSL-19-10.zip`) e depois estes 4.

**Para conferir:**
1. Num computador em que o Google bloqueia a conversa, crie uma ação com foto. A página recarrega e a ação aparece com a foto.
2. Abra uma ação com fotos HEIC: a primeira foto abre direto.
3. No Estoque de TI, abra um item com movimentações, clique em **Remover** e depois em **Excluir mesmo assim**. O item some das listas.

## Pedido de 19/10 (rotinas do calendário, comentários e fotos HEIC nas ações, painel desativado)

**Calendário › Rotinas: o dia nos botões, e a mudança vale também para o que já foi gerado**

Em **Configuração › Calendário › Rotinas**:
- O campo que pedia número saiu. A rotina agora tem **Repete**:
  - **Toda semana:** escolha o dia nos botões **Seg Ter Qua Qui Sex Sáb Dom**. Embaixo aparecem as próximas datas, por exemplo "Toda quarta-feira · próximas: 21/10, 28/10, 04/11". Sábado e domingo também valem.
  - **Todo mês:** 1ª segunda-feira, última sexta-feira ou um dia fixo (1 a 31). Se o mês não tiver o dia (31 em setembro), vale o último dia do mês. Continua uma por turno no mês: mudar o dia do mês não cria uma segunda atividade se a do mês já foi feita.
  - **Vagas sem data:** de 1 a 10 vagas por mês. O gerente agenda cada vaga em "Treinamentos e vagas".
- **Rotina nova** entra na hora no mês atual e no seguinte (os que já foram gerados), só de hoje em diante. Nenhuma atividade nasce atrasada.
- **Mudar o dia** (de quarta para sexta, por exemplo): as atividades pendentes de hoje em diante vão para a sexta da mesma semana, com a nota "Remarcada de … para …: a rotina mudou para toda sexta.". Antes de gravar, a tela diz quantas vão mudar. As remarcadas à mão ficam no dia escolhido, e a confirmação diz quantas ficam. Se a sexta desta semana já passou, a desta semana fica como está. Desmarcando **Ajustar também as atividades já geradas**, a mudança vale só para os meses que ainda vão ser gerados.
- **Desativar** (botão na lista): as pendentes de hoje em diante são canceladas, inclusive as remarcadas à mão. Elas saem do calendário e ficam no "Arquivo — atividades canceladas" do mês, com o motivo "Cancelada pela rotina". **Ativar** traz essas atividades de volta (a remarcada à mão volta no dia que tinha sido escolhido, se ele ainda não passou).
- **Remover** pede confirmação e cancela as pendentes de hoje em diante. O histórico continua. Mudar o turno ou a frequência também cancela as que a regra nova não gera, e as confirmações avisam.
- **Nunca mudam:** atividades entregues ou validadas, com anexo, canceladas à mão, vagas já agendadas e datas que já passaram.
- A **sigla** não muda depois que a rotina gerou atividades, porque ela está no código delas. Para usar outra sigla, crie uma rotina nova e desative a antiga.
- **"Exige setor"** agora vale para qualquer rotina, não só para a vistoria: o gerente escolhe o setor na atividade e o turno recebe o aviso.
- **Gerar mês** num mês que já existe só completa de hoje em diante.
- Depois de gravar, o recado diz o que aconteceu no calendário, por exemplo "Rotina salva. No calendário: 6 mudaram para sexta." ou "Rotina desativada. 6 atividades pendentes canceladas (OUT 2026: 2 · NOV 2026: 4)." Os recados longos ficam mais tempo na tela.
- Duas pessoas editando a mesma rotina: quem salvar com a janela aberta antes da mudança da outra recebe "Esta rotina foi alterada por outra pessoa enquanto a janela estava aberta. Feche e abra de novo." Nada é desfeito.

**O que ficou da versão anterior (vale conferir uma vez depois de publicar):**
- **Rotina que você desativou antes desta versão** e cujas atividades ainda aparecem no calendário: na lista ela aparece como "parada · 6 ainda no calendário". Clique em **Tirar do calendário (6)**.
- **Rotina que você removeu antes desta versão** e cujas atividades ficaram no calendário: aparece embaixo da lista, em **Atividades de rotinas removidas** (por exemplo "RON — 6 pendentes de hoje em diante"). Clique em **Tirar do calendário**.
- **Atividades que ficaram no dia antigo** (a versão anterior não mexia no calendário quando a rotina mudava) ou que foram mudadas direto na planilha: abra a rotina e clique em **Salvar**. A tela pergunta "Levar para o dia da rotina?": **Levar para quarta** move as atividades (com a nota "Remarcada de … para …: dia da rotina (toda quarta)."), **Deixar como estão** salva sem mexer nelas.

**Plano de Ação: selo de comentário e marcar uma pessoa** (Calendário e Limpeza)
- Cada cartão mostra no topo o selo **💬 N**, com o número de comentários. Ele aparece também na tabela da **Limpeza › Gestão**. Conta só o que alguém escreveu: concluir, reabrir ou cancelar sem texto não conta. Clicar no selo abre o histórico.
- **novo:** o selo fica cheio, com a palavra "novo", quando outra pessoa comentou nas últimas 72 horas e você ainda não abriu o histórico naquele aparelho (nem respondeu depois).
- **Marcar alguém:** no comentário, digite **@** e o começo do nome, da função ou do turno (não precisa de acento), ou use o botão **@ Marcar pessoa**, que mostra todas as pessoas do plano. Escolha com o dedo, o mouse, ou as setas e Enter. A linha "Vai avisar por e-mail: @Nome ×" mostra quem será avisado; o × tira a pessoa, e apagar o "@Nome" do texto também. Até 10 pessoas por comentário, entre quem abre aquele Plano de Ação na filial.
- Escreveu o nome inteiro sem escolher na lista? Ao clicar em **Registrar comentário**, a pessoa entra em "Vai avisar por e-mail" com um aviso. Confira e clique de novo para gravar.
- Cada pessoa marcada recebe um e-mail com o comentário, os dados da ação e o botão **Abrir a ação no GSL**. Depois do e-mail e do PIN, ele abre direto o histórico da ação, na filial certa (na Limpeza, na aba Plano de Ação). Responder o e-mail vai para quem marcou, mas o que entra no histórico é a resposta pelo botão.
- Quem foi marcado passa a ver **aquela** ação e pode comentar nela. Não conclui, não edita e não muda a situação. No cartão aparece "Marcados: …" e, para quem foi marcado, o selo **@ você**, até a pessoa responder.
- **Marcou por engano?** Em **Editar** a ação (gestão), a caixa **Marcados (veem e comentam esta ação)** deixa desmarcar: a pessoa deixa de ver a ação.
- Na primeira entrada depois de publicar, o banco de cada filial ganha sozinho as colunas MARCADOS (aba ACOES) e MENCOES (aba COMENTARIOS). É a versão 8.10 do esquema; ninguém precisa rodar nada.

**Fotos HEIC no Plano de Ação**
- A foto HEIC que o Chrome não abre (copiada do iPhone para o computador, ou o HEIF de alguns Android) agora é convertida pelo Google no momento em que é escolhida. Enquanto isso, o campo mostra "Convertendo IMG_0001.HEIC para JPG — leva alguns segundos…". Depois ela segue como as outras: prévia, JPEG de até 1600 px, gravada como .jpg. Vale na ação, no comentário e na conclusão, nos dois planos.
- No computador, o seletor de arquivos passa a mostrar os .heic. Pelo iPhone (câmera ou Fototeca), nada muda: o próprio iPhone entrega a foto em JPEG.
- Se o Google ainda não tiver preparado a foto, ou a conexão falhar, ela vai como veio, com um aviso, e aparece normalmente quando alguém abrir a ação.
- As fotos HEIC gravadas antes desta versão também abrem no visor, e o **Baixar** entrega .jpg.
- Arquivo que não abre como foto (TIFF, PDF…) é recusado na hora: "Envie JPG, PNG ou HEIC."
- A cópia temporária usada na conversão é apagada de vez do Drive (não fica ocupando a lixeira).

**Painel desativado some do menu de todos**
- Em **Configuração › Filiais e painéis**, cada painel tem um estado por filial:
  - **Ativo:** aparece para quem tem o nível liberado;
  - **Oculto:** só o administrador vê, com a etiqueta **oculto**. Bom para montar e testar (e ligar a planilha) antes de mostrar para a equipe;
  - **Desativado** e **Não usar nesta filial:** some do menu de todos, **inclusive do administrador**. Os dados continuam guardados: é só voltar para Ativo.
- Vale na hora, sem F5: o cartão some ou volta. Quem estava com o sistema aberto vê o cartão sumir ao voltar ao menu. Se clicar no cartão antigo, ou recarregar a página, volta ao menu com o aviso "Este painel foi desligado nesta filial."
- O administrador nunca fica trancado: Configuração, Pessoas e acessos, Filiais e painéis e Relatos de erro continuam sempre abertos para ele. Numa filial com todos os painéis desligados, o menu diz "Nenhum painel ligado nesta filial." e tem o botão para religar.
- **Editar nome** da filial grava só o nome e a cidade. Antes ele podia religar um painel que tinha acabado de ser desligado.

**Arquivos desta entrega** (carimbo `2026.10.19`; enviados no `GSL-19-10.zip`). São os 15 que mudaram desde o pacote de 14/10:
- `Acoes.gs`, `Auth.gs`, `Banco.gs`, `Calendario.gs`, `Codigo.gs`, `Config.gs`, `Emails.gs`, `Filiais.gs`, `Instalacao.gs`, `Permissoes.gs`;
- `App.html`, `Paineis.html`, `Index.html`, `Estilo.html`, `PaineisEstilo.html`.

Como publicar:
1. Cole os 15 por cima dos de mesmo nome (os outros arquivos do projeto não mudam).
2. Crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão). Se faltar algum arquivo, a faixa amarela no topo diz qual. Com um arquivo faltando, nada se perde: a parte nova recusa com "Atualização incompleta do GSL…" até o arquivo ser colado.
3. **Recarregue a página (F5).** Quem estiver com o GSL aberto durante a implantação também precisa recarregar.
4. Os e-mails de quem foi marcado usam o envio de e-mail que o GSL já tem: não pede autorização nova.

**Para conferir:**
1. **Rotinas:** em Configuração › Calendário › Rotinas, abra uma rotina semanal, troque o dia e salve. No Calendário, as pendentes de hoje em diante estão no dia novo. Veja se alguma rotina aparece como "parada · N ainda no calendário" ou se há "Atividades de rotinas removidas", e use **Tirar do calendário**.
2. **Comentários:** num cartão do Plano de Ação, abra Comentários, digite **@** e escolha uma pessoa. Ela recebe o e-mail, e o selo 💬 aparece no cartão.
3. **HEIC:** no computador, anexe uma foto .HEIC numa ação. Ela aparece com prévia e é gravada como .jpg. Confira também se uma foto **em pé** continua em pé.
4. **Painéis:** em Filiais e painéis, ponha um painel em Desativado: o cartão some do seu menu na hora. Volte para Ativo.

## Pedido de 14/10 (Quadro do CD: aba Férias e barra lateral que recolhe)

**A planilha: aba FÉRIAS**

Extraia as férias do sistema e cole numa aba chamada **FÉRIAS**, na mesma planilha da GERAL. Pode colar como sai do sistema:
- a ordem das colunas não importa;
- um título acima do cabeçalho é ignorado;
- o nome da aba pode variar em maiúsculas, acentos e espaços (FERIAS, CD FÉRIAS, BASE FÉRIAS, CONTROLE DE FÉRIAS…).

| Coluna | Para que o GSL usa |
|---|---|
| **Matricula** | liga a linha à pessoa da GERAL: são os 3 últimos números do RH |
| **Nome** | confirma a ligação; se a matrícula não servir, liga pelo nome |
| **cc** | só as linhas do centro de custo do CD (655) entram; as outras são de outros setores |
| **pa_inicio** e **pa_fim** | o período aquisitivo: depois do pa_fim (ou do DTA_LIMITE, que repete a data), a pessoa já pode tirar as férias |
| **DTA_LIMITEMAX** | a data limite para sair de férias: todos os prazos contam a partir dela |

- **Matricula, Nome, pa_fim e DTA_LIMITEMAX são obrigatórias.** Sem o DTA_LIMITEMAX, a aba Férias diz que falta a coluna e que o GSL não sabe o prazo de ninguém. Sem Matricula, Nome ou pa_fim, um aviso no alto da aba diz qual coluna falta, e a Conferência explica o efeito. Sem Matricula e Nome juntas, nenhuma linha é lida, e a aba mostra só esse aviso no lugar da lista.
- As outras colunas (Empresa, Filial, Descrição, turno, admissão, dias vencidos, codfuc, tipfuncao) podem vir na extração. A equipe e a função que aparecem na tela são as da GERAL.
- Datas podem ser data do Sheets ou texto (10/06/2026).
- Uma pessoa com dois períodos em aberto tem duas linhas: a ficha mostra os dois, e a lista mostra a pessoa pelo mais urgente.

**Como o GSL liga a FÉRIAS à GERAL**
- Pelos 3 últimos números do RH: o RH 100123 da GERAL é a matrícula 123 da FÉRIAS. Zeros à esquerda não contam ("0123" = "123").
- O nome confere a ligação. A grafia pode mudar, porque a GERAL é digitada à mão e a FÉRIAS sai do sistema:
  - THIAGO e TIAGO, LUIZ e LUIS, SOUZA e SOUSA, WELLINGTON e WELINGTON valem como o mesmo nome;
  - o nome pode vir sem o primeiro nome ("PAULA SOUZA" = "ANA PAULA DE SOUZA") ou com a inicial ("J CARLOS SILVA").
  
  Se for outro nome, o GSL não liga as férias e aponta na Conferência: elas seriam de outra pessoa. Só o sobrenome em comum não basta.
- Mais de uma pessoa com o mesmo final de RH (100123 e 109123):
  - vale primeiro quem bate mais números da matrícula: a matrícula 1456 é do RH 101456, e a 456 não é dele;
  - depois, quem está ativo (quem já saiu só fica com a linha se nenhuma pessoa ativa servir);
  - depois, o nome mais parecido: o nome igual vem antes do só parecido, e um nome que contradiz o outro (cada lado com um nome que o outro não tem) vale pouco;
  - uma pessoa da GERAL fica com uma matrícula só, e a mesma matrícula com outro nome é outra pessoa.
  
  Se ainda empatar, a Conferência aponta "linha que serve a mais de uma pessoa".
- Quem está **sem RH** na GERAL é achado pelo nome exato, se for a única pessoa ativa com esse nome.
- Só entram pessoas **ativas** na GERAL. Quem já saiu fica fora das férias do quadro.
- As linhas de **outro centro de custo** só entram se a matrícula bater e o nome for o mesmo (ou o mesmo primeiro nome e mais um nome em comum). As outras são de outros setores e não geram aviso.
- O que não fecha vai para a **Conferência**, como **atenção**, com a linha da aba FÉRIAS e o botão que abre a planilha nela:
  - **Férias: matrícula de outra pessoa:** o final do RH é de alguém da GERAL com outro nome, e o GSL não liga as férias a essa pessoa. Ou o RH está errado na GERAL, ou o nome está escrito diferente demais;
  - **Férias: linha que serve a mais de uma pessoa:** a matrícula (ou o nome) bate com mais de uma pessoa ativa, e o nome não desempata;
  - **Férias: do CD, mas fora da GERAL:** a linha tem o centro de custo do CD, mas ninguém da GERAL é o dono dela. Se alguém da GERAL tem o mesmo nome com outro RH, o aviso diz quem é: ou é a mesma pessoa e o RH está errado, ou é um homônimo;
  - **Férias: sem linha na aba FÉRIAS:** a pessoa está ativa na GERAL, mas não tem linha ligada a ela. O aviso diz o motivo: a matrícula não veio na extração, ou veio com outro nome. Sem a linha, o GSL não tem como avisar o prazo.

**A aba Férias**

> A lógica de prazos e os parâmetros desta parte foram substituídos em 21/10 (programação das férias): veja o pedido de 21/10.

A aba fica entre Movimentação e Conferência. A primeira versão desta aba (régua, duas colunas, escalonar, tira de meses, calendário com duas marcas por pessoa, mapa por turno) ficou cheia demais. Ela foi refeita no mesmo dia: agora é **um cartão só, "O que fazer e até quando"**. Cada pessoa aparece uma vez, com um verbo e uma data. A data é a de agir e fica numa folhinha de calendário no começo da linha.

Os prazos contam os dias até o DTA_LIMITEMAX (a data limite para sair de férias), com a data de hoje:

| Grupo | Quem | O que fazer |
|---|---|---|
| **Precisam sair de férias** (■ vermelho) | prazo vencido, ou data limite a menos de 30 dias (o aviso de 30 dias já não cabe) | combinar a data com a pessoa e com o RH. A folhinha mostra a data limite: "Prazo vencido · há 35 dias" ou "Sair até · em 13 dias" |
| **Avisar** (▲ âmbar) | data limite entre 30 e 60 dias | entregar o aviso de férias até a data da folhinha ("avisar até" = data limite menos 30; com a data limite a 30 dias, o aviso é hoje). A linha também diz o "sair até" |
| **Programar** (relógio azul; fechado, abre em **Mostrar**) | data limite entre 61 e 90 dias | ainda há tempo: escolher o mês |
| **Em dia** (só o número, no rodapé) | data limite a mais de 90 dias, ou período ainda em aquisição | nada por agora |

- **Ordem:** o prazo vencido há mais tempo vem primeiro; depois, pela data.
- **Etiquetas**, só quando valem:
  - **de férias agora**: pelo STATUS da GERAL. Se as férias forem deste período, está resolvido;
  - **afastado**: as férias ficam para depois da volta;
  - **2 períodos completos**;
  - **período sem data**: outro período da pessoa veio sem DTA_LIMITEMAX. Veja a ficha;
  - **consta como desligado**: está na CDESLIGADOS e ainda ativo na GERAL (a mesma pessoa da faixa vermelha do painel). Corrija o STATUS na GERAL; se ela saiu mesmo, as férias vão na rescisão.
- **Tocar na linha** abre a ficha da pessoa.
- **Ninguém para avisar nem para sair:** a linha diz quem é o próximo aviso e até quando.
- **Rodapé:**
  - quantos estão **em dia**;
  - quantos estão **sem dados de férias** (tocar abre a lista, com o motivo de cada um) e, se alguém está sem linha na aba FÉRIAS, o link **ver na Conferência**. Sem ninguém assim, linhas da aba FÉRIAS que não fecham com a GERAL aparecem como "N linhas da aba FÉRIAS para conferir";
  - **Baixar Excel** e **Parâmetros** (este, só para quem pode trocar a planilha);
  - embaixo, a frase: "Marcou férias no sistema? Cole a extração nova na aba FÉRIAS e use Atualizar dados."
- **Cada pessoa conta num lugar só.** Os grupos, "em dia" e "sem dados" somam as pessoas do filtro.
- **Calendário** (botão ao lado de **Lista**; o GSL lembra a escolha naquele computador):
  - o mês no desenho da tela Calendário, com cada pessoa uma vez, no dia de agir: vermelho = sair até, âmbar = avisar até, azul = programar, cinza = em dia;
  - quem está com o prazo vencido fica numa faixa vermelha acima da grade;
  - até 3 nomes por dia; com mais, **+N no dia** abre a lista daquele dia;
  - **‹ ›** troca de mês, e **Hoje** volta ao mês atual.
- **Tela estreita** (celular, tablet, notebook com zoom): a linha vira três andares, e o calendário mostra só os símbolos de cada dia. Tocar no dia abre a lista dele.
- **O número na aba** (visto das outras abas) conta quem precisa sair de férias (■). Se não houver ninguém, conta quem é para avisar (▲). Com a aba Férias aberta, o número some, porque já está na lista.
- **O GSL nunca diz "ninguém para avisar" sem saber.** Com a aba FÉRIAS vazia, sem a coluna DTA_LIMITEMAX ou sem as colunas Matricula e Nome, a aba, o cartão da Visão geral e o Copiar resumo dizem que o GSL não sabe o prazo de ninguém (e o que corrigir). Quem não tem linha na aba FÉRIAS, ou tem como período mais urgente um sem DTA_LIMITEMAX, entra em "sem dados de férias", e o texto passa a dizer "entre quem tem prazo".

Fora da aba:
- **Ficha da pessoa:** a seção Férias mostra cada período em aberto numa linha do tempo (aquisição → pode tirar → aviso → data limite), com três datas: pode tirar desde, avisar até e **sair até (data limite)**. A situação de cada período é Prazo vencido, Urgente: sair até a data, Avisar, Programar, Em dia ou Sem data limite na aba FÉRIAS.
- **Visão geral:** o cartão Férias mostra quantos precisam sair de férias, quantos são para avisar, o próximo aviso e quantos estão sem dados.
- **Copiar resumo:**
  - na aba Férias, copia as listas PRECISAM SAIR DE FÉRIAS, AVISAR e SEM DADOS DE FÉRIAS, para o WhatsApp;
  - nas outras abas, o resumo ganha a linha "Férias: 6 precisam sair de férias, 11 para avisar, 2 sem dados de férias".
- **Baixar Excel:** todos os períodos do filtro, com a situação (PRAZO VENCIDO, URGENTE, AVISAR, PROGRAMAR, EM DIA, SEM DATA LIMITE), as datas, a coluna "SAIR ATÉ (DATA LIMITE)" e os dias até a data limite.

**Palavras da tela.** Quem vê o Quadro pode ser o próprio colaborador, então a tela usa só palavras neutras: prazo, data limite, sair até, avisar até, programar, em dia. Nenhum texto fala em multa ou em férias em dobro: nem a aba, nem a ficha, nem a Visão geral, nem o Excel, o Copiar resumo, os Parâmetros ou as mensagens do servidor. Um teste confere.

Se a planilha não tiver a aba FÉRIAS, o cartão diz como criar. O resto do Quadro continua igual.

**Parâmetros (editáveis na própria tela)**

Link **Parâmetros** no rodapé da aba Férias (ou no cartão "Falta a aba FÉRIAS"). Só aparece para quem pode trocar a planilha do Quadro (nível com a permissão de programar, como o ADMIN). Os parâmetros valem para a filial e para todo mundo que vê o Quadro.

| Parâmetro | Padrão | Faixa |
|---|---|---|
| Centro(s) de custo do CD | 655 | um ou mais, separados por vírgula |
| Quantos números do fim do RH formam a matrícula | 3 | 1 a 8 |
| Aviso de férias: dias antes da saída | 30 | 0 a 120 |
| "Avisar": data limite em até quantos dias | 60 | maior que o aviso |
| "Programar": data limite em até quantos dias | 90 | maior que o "Avisar" |

**Salvar** relê a planilha com os parâmetros novos. **Voltar ao padrão** devolve todos os valores da tabela. Os dois parâmetros do escalonar saíram junto com ele. Se você chegou a salvar os parâmetros na primeira versão da aba, a tabela PARAMETROS pode ter as linhas FERIAS_ESCALONAR_DIAS e FERIAS_ESCALONAR_MESES. Elas não são mais lidas e podem ser apagadas.

**Barra lateral que recolhe**

Antes do título de cada tela há um botão (o ícone de painel) que **esconde a barra lateral**: a tela ocupa a largura toda. Clicar de novo traz a barra de volta. O GSL lembra a escolha naquele computador. No celular, a barra é a faixa de cima da tela, e o botão a esconde do mesmo jeito.

**Arquivos desta entrega** (carimbo `2026.10.14b`; `Estilo.html` continua `2026.10.14`; enviados no `GSL-ferias-14-10-v2.zip`). São só os sete que mudaram desde o pacote de 13/10. A aba refeita substitui a primeira versão: use este pacote, não o `GSL-ferias-14-10.zip` anterior.
- `Quadro.gs`;
- `Paineis.html`;
- `PaineisEstilo.html`;
- `Codigo.gs`;
- `App.html`;
- `Index.html`;
- `Estilo.html`.

Como publicar:
1. Cole os sete por cima dos de mesmo nome. Se você já tinha colado a primeira versão de 14/10, bastam os cinco que mudaram desde ela: `Quadro.gs`, `Paineis.html`, `PaineisEstilo.html`, `Codigo.gs` e `App.html` (o `Index.html` e o `Estilo.html` são iguais).
2. Crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão). Se faltar algum arquivo, a faixa amarela no topo diz qual.
3. **Recarregue a página (F5).** Quem estiver com o GSL aberto durante a implantação também precisa recarregar.
4. Abra o Quadro e clique em **Atualizar dados**.

**Para conferir:**
1. Cole a extração na aba FÉRIAS, abra o Quadro do CD e clique em **Atualizar dados**. A aba **Férias** aparece entre Movimentação e Conferência.
2. Escolha uma pessoa do grupo **Avisar**. A folhinha é o "avisar até", 30 dias antes da data limite; o "sair até" da linha é o DTA_LIMITEMAX da linha dela na aba FÉRIAS.
3. Toque em **Calendário**: a mesma pessoa aparece no dia do "avisar até".
4. Em **Conferência**, veja os grupos que começam com "Férias:". "Sem linha na aba FÉRIAS" lista quem está ativo na GERAL e não veio na extração.
5. Clique no botão à esquerda do título: a barra lateral some e a tela se alarga. Clique de novo para trazer a barra.

## Pedido de 13/10 (Quadro do CD: uma aba só, a GERAL, e um painel novo)

**A planilha: só a aba GERAL**

O Quadro agora lê uma aba só, a **GERAL**, na mesma planilha, e separa os turnos sozinho. As abas APOIO TA, TB e TC podem continuar na planilha, mas o GSL não as lê mais. Ele só volta a elas se a planilha ficar sem a aba GERAL; assim o quadro nunca fica vazio na troca. Admitidos e desligados continuam vindo da CADMITIDOS e da CDESLIGADOS.

| Coluna | O que é |
|---|---|
| **EQUIPE** | `1° TURNO`, `2° TURNO`, `3° TURNO` ou `ADM` |
| **COD** | número do produtivo |
| **PROD** | nome do colaborador |
| **DESCRIÇÃO** | função |
| **RH** | matrícula no RH |
| **STATUS** | se a pessoa ainda está na empresa |

- A ordem das colunas não importa, e um título acima do cabeçalho é ignorado.
- **Células mescladas** (por exemplo, "1° TURNO" mesclado no bloco do turno) valem para todas as linhas da mesclagem.
- **DESCRIÇÃO** escrita de dois jeitos (com e sem acento, ou com espaço a mais) conta como uma função só, com a grafia mais usada na GERAL. Números contam: "ANALISTA 1" e "ANALISTA 2" são funções diferentes.
- **EQUIPE:** além do jeito do pedido, o GSL entende "1º" (com o "º"), "TURNO 1", "T1" e as letras antigas TA/TB/TC ou A/B/C (1°, 2° e 3° TURNO). Com outro valor (ex.: "TURNO 4"), a pessoa conta no CD, mas fica sem turno, e a Conferência aponta a linha.
- **STATUS:** está **fora da empresa** quem tem INATIVO, DESATIVADO, DESLIGADO, DEMITIDO, DEMISSÃO, RESCISÃO, EX-…, SAIU, FORA, BAIXA, NÃO, ENCERRADO, DISPENSADO ou TRANSFERIDO.
  - **FÉRIAS** e **AFASTADO** (também licença, atestado, INSS e auxílio) continuam na empresa, só que fora do posto.
  - Qualquer outro valor (ATIVO, vazio, EM TREINAMENTO, EXPERIÊNCIA) conta como ativo.
  - Na Conferência, "Como o GSL leu a planilha" mostra como cada valor escrito foi entendido.

**Desligado com STATUS ativo**

Quando alguém está na CDESLIGADOS e o STATUS na GERAL ainda é ativo, o GSL aponta a inconsistência em dois lugares:
- uma **faixa vermelha** no alto do Quadro, com o nome, o turno, a data do desligamento e quantas pessoas o CD teria sem esses desligados;
- a aba **Conferência**, com a linha da GERAL e o botão que abre a planilha nessa linha.

Como o GSL acha a pessoa:
- primeiro pelo COD, depois pela matrícula (RH);
- se a CDESLIGADOS não tiver nenhum dos dois, pelo nome, sem diferenciar acento nem maiúscula. Nesse caso o aviso diz "Achado pelo nome — confira se é a mesma pessoa";
- **mesmo nome, mas outro COD ou RH:** pode ser um homônimo, um número digitado errado ou uma recontratação com número novo. O GSL não tem como saber, então aponta como **atenção** (sem a faixa vermelha), no grupo "Mesmo nome de um desligado", dizendo os dois números. Se foi recontratação, ponha na CADMITIDOS a data da nova admissão, com o COD (ou o RH) e o nome como estão na GERAL, e o aviso some. Se o número foi digitado errado, acerte-o. Se for um homônimo, não mude nada na GERAL;
- valores de preenchimento no COD ou no RH ("-", "0", "#N/A") não contam como número.

Casos especiais:
- **Desligamento sem data** na CDESLIGADOS também é conferido. Ele só fica fora dos gráficos e das contas por período. Uma data impossível (mês 13, ou 09/15/2026 colado no formato americano) conta como sem data.
- **Desligamento com data futura** (aviso prévio) ainda não é inconsistência: a pessoa ainda trabalha.
- **Recontratação:** se a pessoa aparece de novo na CADMITIDOS com o mesmo COD ou RH (ou o número novo que está na GERAL), **o mesmo nome** e data **posterior** ao desligamento, não há aviso: o quadro está certo. A saída antiga continua na CDESLIGADOS, porque conta no turnover. Não contam como recontratação:
  - uma admissão achada só pelo nome, porque pode ser um homônimo;
  - uma admissão com o mesmo número e **outro nome** (número reaproveitado, digitado errado, ou o nome escrito de outro jeito). O aviso diz "A CADMITIDOS tem o COD … com outro nome (…): se for a mesma pessoa, escreva o nome como na GERAL; se não for, confira o número";
  - uma admissão com data **no futuro** (ano digitado errado ou pré-cadastro). O aviso pede para conferir a data;
  - uma saída anotada só com o mês ("out/2026" ou "2026-10") e uma admissão no mesmo mês: a admissão precisa ser de um mês seguinte. O aviso pede o dia da saída.

  Em cada caso, o aviso continua vermelho e diz o que falta: a data da nova admissão, o COD ou o RH na linha da CADMITIDOS, o nome como na GERAL, ou a data (ou o dia) da saída. Uma saída mais antiga que a readmissão não gera aviso, porque vale a mais recente.

A faixa vermelha também aparece se a GERAL estiver **sem a coluna PROD, EQUIPE ou STATUS**: ela explica o efeito ("por isso os nomes não aparecem", "por isso todos estão contando como ativos"). Se a planilha não tiver a aba GERAL, o Quadro diz isso, em vez de mostrar um quadro vazio.

A Conferência também aponta, como **atenção** (sem a faixa vermelha):
- linha sem nome (PROD vazio);
- EQUIPE fora do padrão;
- COD repetido;
- matrícula (RH) repetida;
- admitido que não entrou na GERAL.

**O nome que sumia**

A causa estava em como o GSL achava o cabeçalho e a coluna do nome:
- A coluna do nome se chama **PROD**. O GSL procurava "COLABORADOR" ou "NOME" e, sem achar, deixava o nome vazio.
- Quando o título acima do cabeçalho tinha a palavra "COLABORADORES", o GSL tomava o título pelo cabeçalho. O nome virava "COD" ou um número.

Agora o cabeçalho é a primeira linha, entre as 15 primeiras, com pelo menos dois nomes de coluna conhecidos. Cada coluna é procurada primeiro pelo nome exato e só depois por parte do nome. Uma leitura antiga guardada no cache é descartada e lida de novo.

**O painel novo**

São quatro abas. A linha de filtros (Equipe e Função) vale para tudo o que está abaixo dela. Cor quer dizer equipe (azul 1°, laranja 2°, verde-água 3°, amarelo ADM), sempre com o nome escrito ao lado. Vermelho e âmbar só aparecem para problema, sempre com ícone e palavra.
- **Visão geral:**
  - o CD inteiro e um cartão por equipe: pessoas, a fatia do CD, disponíveis, de férias e afastados, liderança ("1 para cada N", pelas funções de líder, supervisor, coordenador…), saídas em 90 dias e os alertas;
  - o **mapa de calor Função × Turno**, com os grupos Liderança e Administrativo (este começa recolhido numa linha). Tocar num número abre a lista daquelas pessoas;
  - **Desfalques de hoje**: funções com metade ou menos das pessoas disponíveis, segundo o STATUS;
  - **Movimentação dos últimos 90 dias**, comparada com os 90 anteriores, com um mini-gráfico de 6 meses.
- **Quadro por turno:**
  - o quadro de parede de cada turno, em blocos por função, com busca por nome, COD ou RH (Enter com um resultado só abre a ficha);
  - os recortes No quadro, Disponíveis, Fora do posto, Novos, Com pendência e Fora da empresa, e a ordem A–Z;
  - **Imprimir quadro** (um turno por página) e **Exportar Excel** (abas Quadro e Conferência);
  - tocar num nome abre a **ficha**: COD, RH, STATUS, como o GSL entendeu, a linha da GERAL (o botão abre a planilha nessa linha), admissão, desligamento e pendências.
- **Movimentação:**
  - o período, de 30 dias até tudo;
  - saídas (comparadas com o período anterior, só quando há histórico), entradas e turnover de saída (% ao mês). O saldo saiu: sem data de admissão ele enganava;
  - entradas e saídas por mês (com "Ver em tabela"), os motivos agrupados por tipo (pedido do colaborador × decisão da empresa) e onde as pessoas saem (por turno e por função);
  - a lista de quem entrou e saiu, por mês, com os avisos "ainda ativo na GERAL" e "não está na GERAL". Tocar num mês ou num motivo recorta tudo abaixo.
- **Conferência:** o que corrigir na planilha, agrupado e na ordem das linhas, com "o que é" e "como corrigir"; **Baixar lista (Excel)**; e **Como o GSL leu a planilha** (as colunas achadas e como cada STATUS e EQUIPE foi entendido).
- **Copiar resumo** (no alto da tela): copia 4 ou 5 linhas com o quadro do recorte, para colar no WhatsApp ou no e-mail.

O coordenador abre o Quadro já no turno dele (A = 1° TURNO, B = 2°, C = 3°). No computador compartilhado, quem entra depois não herda os filtros de quem saiu. **O nível COORDENADOR não vê o Quadro por padrão.** Para liberar para alguém: **Pessoas e acessos › Quem vê cada módulo**, coluna **Quadro do CD**, opção **Ver**.

**Arquivos desta entrega** (carimbo `2026.10.13b`; se você já colou o pacote anterior de 13/10, cole estes cinco por cima): `Quadro.gs`, `Paineis.html`, `PaineisEstilo.html`, `Codigo.gs` e `App.html`. Cole os cinco e crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão). Se faltar algum arquivo, a faixa amarela no topo diz qual. Depois, **recarregue a página (F5)**, abra o Quadro e clique em **Atualizar dados**. As telas guardadas pela versão anterior são descartadas sozinhas na implantação nova. Quem estiver com o GSL aberto durante a implantação também precisa recarregar (F5): uma aba antiga pode mostrar "O Quadro.gs desta implantação é da versão anterior" ou "O GSL foi atualizado", e isso se resolve recarregando.

**Para conferir:**
1. Abra o Quadro do CD. O subtítulo diz "Aba GERAL de «…» · lida hoje às hh:mm", e o cartão CD inteiro mostra quantas pessoas estão no quadro.
2. Compare o número de cada cartão com a planilha (filtro na coluna EQUIPE, só STATUS ativo, férias e afastados).
3. Se aparecer a faixa vermelha, toque no nome. A ficha abre, e o botão leva à linha da GERAL.
4. Em **Conferência › Como o GSL leu a planilha**, confira se cada STATUS foi entendido como você espera.

## Pedido de 10/10 (desempenho: computador que barra o Google, sessão que caía sozinha, bolinha das ações em aberto)

**O que acontecia**
- **Computador que barra a conversa com o Google** (várias contas Google no navegador, ou bloqueio da rede): cada clique tentava primeiro o caminho normal, e o Google demorava para recusar. Só depois aparecia o "Continuar" e a página recarregava. Daí o "lento, lento, lento".
- **Saía sozinho da conta:** a sessão ficava só no cache do Google, e o Google apaga o que está no cache quando precisa de espaço (mais ainda com muita gente usando). Quando isso acontecia, o sistema pedia e-mail e PIN de novo, com a pessoa no meio do trabalho.

**O que mudou**
1. **O computador que barra o Google vai direto pela página.** Na primeira recusa, o sistema anota que aquele computador está barrado (a anotação vale 12 horas) e passa a usar direto o caminho da página: um clique, uma recarga, sem espera e sem a tela de "Continuar". Isso vale para abrir telas, trocar de filial e também para **gravar** (salvar, concluir, comentar), que antes falhava nesses computadores. No máximo a cada 10 minutos, o sistema testa sem a pessoa perceber se a conversa voltou.
   - **F5** volta na mesma tela, com os filtros. Se a página pedir, é um clique em **Continuar como <nome>**, sem PIN. Se não for você, use **Não é você? Entrar com outro e-mail**.
   - **Gravação em andamento:** enquanto a página da gravação não volta, outro clique mostra "Aguarde: a gravação anterior ainda está sendo feita" e não atropela a gravação.
   - **Página recusada pelo Google** (o Google às vezes apaga a "senha" de uso único da página): aparece **Continuar como <nome>**, sem PIN. Se era uma gravação, a tela avisa que **ela não foi feita** e é preciso fazer de novo.
   - **Exceção:** enviar arquivo ou foto ainda precisa da conversa direta com o Google. Nesses computadores, a tela avisa para usar outro computador, ou um perfil do Chrome só com a conta da Bartofil.
2. **A sessão não cai mais sozinha.** Além do cache, o sistema guarda uma segunda cópia da sessão no próprio script: o e-mail e a hora, numa chave que é um resumo do código da sessão (nunca o código em si, nunca o PIN). Se o cache perder a sessão, a cópia salva. Se o Google demorar a responder na hora de conferir, a pessoa vê "tente de novo" e continua dentro; antes, voltava para o e-mail e o PIN. A regra de 1 hora parada continua, com três melhorias:
   - quem está mexendo na tela (clicando, digitando, rolando) tem a sessão renovada sozinha;
   - com 40 minutos sem usar o sistema, aparece um aviso com o botão **Continuar conectado**;
   - com 50 minutos sem ninguém mexer na tela, a sessão termina sozinha e a tela se fecha, para o próximo a usar o computador não ver os dados de quem saiu.

   **Sair** encerra as duas cópias. Um pedido que já estava a caminho não traz a sessão de volta.
3. **Mais agilidade no servidor:**
   - cada pedido consulta o cache uma vez só (antes eram várias idas);
   - as tabelas que as telas leem ficam guardadas no cache por até 30 minutos e se renovam sozinhas a cada gravação feita pelo sistema;
   - gravar já devolve a tela atualizada: uma ida só, sem a lista piscar em "Carregando…";
   - o aquecedor (a cada 15 minutos, das 5h às 21h) prepara as tabelas de todas as filiais para todo mundo. Antes ele só montava as telas do administrador.
4. **Bolinha no cartão do módulo.** No menu, os cartões do **Calendário** (Plano de Ação) e da **Limpeza** mostram uma bolinha com o número de ações em aberto **da pessoa**: é o mesmo número do "Em aberto" da tela do plano. A bolinha fica **vermelha com "!"** quando alguma está atrasada. Sem ação em aberto, ela não aparece. Ela se atualiza depois de salvar ou concluir, e ao voltar para o menu (no máximo a cada 2 minutos). Funciona também nos computadores que barram o Google.

**Importante: editou a planilha à mão?** Mudanças feitas pelo sistema aparecem na hora. Se alguém editar o GSL_BANCO direto na planilha, clique em **Atualizar dados**: as cópias no cache duram até 30 minutos. Exceção: **Pessoas e acessos** e **níveis** (as abas ACESSOS e PERFIS) valem em no máximo 5 minutos. Assim, desativar alguém direto na planilha tira a pessoa do sistema em até 5 minutos, mesmo sem o clique.

**O melhor conserto para os computadores do CD (para o TI):** o Google barra a conversa quando há várias contas Google abertas no navegador e a da Bartofil não é a primeira. Qualquer uma destas resolve:
- deixar a conta **@bartofil.com.br como a primeira** do navegador (sair de todas, entrar primeiro com a da Bartofil, depois nas outras);
- criar um **perfil do Chrome só para o GSL**, com apenas a conta da Bartofil.

Com isso o sistema usa o caminho direto, que é mais rápido e permite enviar fotos.

**Diagnóstico:** `…/exec?diagnostico=1` agora mostra também quantas sessões o cache perdeu e a cópia salvou nas últimas 6 horas, e quantas sessões estão guardadas. Cada sessão salva seria um "saiu sozinho" na versão anterior. As sessões paradas há mais de 1h15 são apagadas pelo aquecimento (a rotina de 15 em 15 minutos). Sem as rotinas ligadas, uma entrada a cada 2 horas apaga algumas.

**Arquivos desta entrega:** `App.html`, `Index.html`, `Estilo.html`, `Codigo.gs`, `Auth.gs`, `Banco.gs`, `Acoes.gs` e `Filiais.gs`. Cole todos e crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão). Se faltar algum, a faixa amarela no topo diz qual. Agora ela confere também o `Index.html` e o `Estilo.html`. Colado pela metade, o sistema continua entrando e saindo normalmente (foi testado com cada arquivo da versão anterior). Num computador que barra o Google, ele não tenta gravar com o `Codigo.gs` antigo: avisa que a atualização está incompleta.

**Para conferir num computador do CD que barra o Google:**
1. Entre com e-mail e PIN. A página recarrega uma vez e abre o menu, sem a tela de "Continuar".
2. Abra um módulo. Uma recarga e a tela aparece, sem esperar.
3. Aperte F5. A página volta na mesma tela (no máximo um clique em "Continuar como …").
4. Conclua uma ação do Plano de Ação. Ela é gravada, e a bolinha do Calendário diminui.
5. Clique em Sair e aperte F5. A página pede e-mail e PIN de novo.

## Pedido de 09/10 (Jovem Aprendiz: o Portal RH Aprendiz dentro do GSL)

O "Portal RH Aprendiz" virou um módulo do GSL: card **Jovem Aprendiz** no menu, tela **Portal RH Aprendiz**. A cara e as contas são as do programa antigo:
- barra azul com a lista de aprendizes (🟢 Concluído, 🔵 Pendente, ⚪ Não realizada);
- aba **Relatório e Avaliações**: fim de contrato e férias, média geral, setores vivenciados, linha do tempo dos setores, média por setor, radar das competências, detalhamento por avaliação e o feedback de cada avaliador;
- aba **Cronograma Geral dos Setores**, com a busca por nome.

**A mudança pedida:** no Cronograma Geral, os cartões vêm **em ordem de fim de contrato**: o contrato que vence primeiro aparece primeiro. Quem não tem a data no cronograma vai para o fim.

**O que mudou por ter entrado no GSL:**
- O cronograma geral agora é lido da aba **Cronograma** da planilha. No programa antigo ele estava escrito à mão dentro da página. Mudou na planilha, muda na tela.
- Ano com 2 dígitos (15/03/27) aparece com 4 (15/03/2027).
- Os gráficos são desenhados pelo próprio GSL, sem a biblioteca Chart.js da internet. Os números são os mesmos; o gráfico de competências usa uma cor só.
- **Avaliação nova sem a fórmula da média.** O Formulário acrescenta a linha nova sem a fórmula da coluna M ("Média por setor"). O portal antigo mostrava **0** até alguém puxar a fórmula para baixo; o GSL já faz a mesma conta da fórmula (a média das notas).
- Linha em branco dentro de "Pontos positivos" ou "Pontos a melhorar" não vira um tópico vazio.

**Ligar a planilha (uma vez em cada filial):** abra o módulo. Sem planilha, a tela mostra o campo para colar o link da **Imersão Corporativa (respostas)** e o botão **Ligar planilha**. Depois, o botão **Trocar planilha** fica no alto da tela. O link também aparece em **Configuração › Sistema › Outros parâmetros** (`APRENDIZ_PLANILHA`). A planilha precisa estar compartilhada (leitura basta) com a conta dona do GSL, a que publicou o sistema. A leitura fica guardada por 5 minutos; **Atualizar dados** lê de novo na hora.

**Corrigir na planilha:** na aba Cronograma, as células **F14, F23, F32, F41 e F50** estão com "Periodo de Ferias: 08/02/24 a 09/02/28". A página antiga mostrava 08/02/2028 porque a lista estava escrita à mão nela. Troque o `24` por `28` nessas cinco células.

**O formulário semanal continua na planilha.** O script que atualiza o formulário toda semana (a parte do FormApp do `Código.txt`) fica no projeto da própria planilha, como já está. Ele não entrou no GSL porque pediria uma autorização nova (Formulários), e o GSL ficaria parado até alguém aceitar.

**Quem vê:** gerente e administrador, por padrão. Para liberar para outra pessoa: **Pessoas e acessos**, na pessoa, módulo **Jovem Aprendiz: Ver**. Só quem configura o sistema (permissão Programar) liga ou troca a planilha. O painel já vem ligado na filial principal; nas outras, ligue em **Filiais e painéis**. O esquema sobe para **8.9** sozinho.

**Onde fica cada coisa (manutenção):**

| O que mudar | Onde |
|---|---|
| Regras: status, médias, setores, contrato e férias, ordem do cronograma | `GSL/Aprendiz.gs` |
| Nome das abas e colunas da planilha (se o formulário ganhar ou perder pergunta) | `APZ_CONFIG`, no começo do `GSL/Aprendiz.gs` |
| A tela: textos, cores, gráficos, cartões do cronograma | `GSL/Aprendiz.html` |
| Qual planilha | botão **Trocar planilha**, ou o parâmetro `APRENDIZ_PLANILHA` |
| Card do menu, nome da tela e quem vê por padrão | `GSL/Permissoes.gs` (`MODULOS`, `TELAS`) e `GSL/Instalacao.gs` (telas do perfil GERENTE) |
| Quem pode ligar/trocar a planilha e atualizar | `GSL/Codigo.gs`, lista `ACOES` (`salvarFonteAprendiz`, `atualizarAprendiz`) |
| O painel na filial | `GSL/Filiais.gs` (`PAINEIS`) |
| A ligação da tela no sistema | `GSL/App.html` (`TELAS_PINTA`, `ICONES`) e `GSL/Index.html` (`include('Aprendiz')`) |
| Testes | `testes/paineis.js`, `testes/seguranca.js` e `testes/e2e.js` (casos "jovem aprendiz"); planilha de teste com nomes inventados em `testes/dados-aprendiz.js` |

**Arquivos desta entrega:** `Aprendiz.gs` e `Aprendiz.html` (novos), `Codigo.gs`, `Filiais.gs`, `Instalacao.gs`, `Permissoes.gs`, `App.html` e `Index.html`. Para criar os novos no Apps Script: **+ › Script** com o nome `Aprendiz` e **+ › HTML** com o nome `Aprendiz`. Cole todos e crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão). Se faltar algum arquivo deste pacote, a faixa amarela no topo diz qual.

## Pedido de 09/10 (Limpeza: estoque igual ao do TI, Plano de Ação igual ao do Calendário, fotos)

A tela **Limpeza CD** agora tem cinco abas: **Gestão**, **Plano de Ação**, **Estoque**, **Movimentações** e **Inventário**.

- **Estoque:** é o mesmo controle do Estoque de TI, usando o mesmo código. Tem catálogo (código automático LP-0001…), **estoque mínimo** com alerta, **estoque ideal**, **+ Entrada** e **− Saída** em cada linha (quantidade, data, setor/zona e quem recebeu), estorno, inventário, histórico e exportar Excel/PDF. Os produtos da limpeza ficam separados dos itens de TI (tabelas próprias: `LP_EST_ITENS` e `LP_EST_MOVIMENTOS`).
- **Plano de Ação:** é o mesmo modelo do Plano de Ação do Calendário: responsáveis (um ou mais), prazo, turno, origem, **comentários** com a etapa (Em andamento / Aguardando / Concluída) e o "depende de", histórico com quem fez cada registro, concluir, reabrir e cancelar, e-mail para o responsável (com link para a Limpeza). Na limpeza há também zona, local, criticidade e "aberta em". São **dois planos separados**: uma ação da limpeza não aparece nem pode ser mexida pelo plano do Calendário, e vice-versa.
- **Quem pode:** quem tem a permissão de gerir a limpeza (gerente, supervisor de limpeza) cria e edita. O responsável pela ação comenta e conclui as suas. Só pode ser responsável quem tem acesso ao módulo Limpeza.
- **Fotos:** dá para anexar foto na **ação** (ao criar ou editar), no **comentário** e na **conclusão** (até 5 por vez). A foto é reduzida no navegador e guardada no Google Drive como os outros anexos do GSL, em `Anexos/ACOES/<id da ação>/`. O selo 📷 abre o visor por cima da janela (o comentário que você está escrevendo não se perde). Só quem enxerga a ação vê as fotos dela. A gestão pode remover uma foto da ação pelo visor; as fotos dos comentários ficam, como o histórico.
- **Ações antigas da limpeza:** passam sozinhas para o novo Plano de Ação na primeira abertura depois da atualização, com os comentários. O que foi encontrado vira o título e a ação definida vira "o que precisa ser feito". Responsável antigo (só o nome) continua aparecendo; ao editar, marque a pessoa que acompanha.
- **Saiu da tela:** compras por lote, "acabou/reabastecer", produtos com diluição e embalagens. **Nada foi apagado**: as tabelas antigas continuam na planilha.
- **Importar planilha antiga:** traz zonas, não conformidades (para o Plano de Ação) e nomes de produtos (para o estoque, com saldo zero).
- **Aviso de versão misturada:** se algum arquivo não for colado no Apps Script, aparece uma faixa amarela no topo dizendo qual (o `Estilo.html` fica de fora dessa conferência). Foi o que causou o "Ação desconhecida: comentarAcao". O esquema sobe para **8.8** sozinho.

**Arquivos desta entrega:** `Acoes.gs`, `Codigo.gs`, `Emails.gs`, `Estoque.gs`, `Filiais.gs`, `Instalacao.gs`, `Limpeza.gs`, `App.html`, `Estilo.html` e `Paineis.html`. Cole **todos** e crie uma **Nova versão** da implantação (Implantar › Gerenciar implantações › editar › Nova versão).

## Pedido de 02/10 (assiduidade 403, relatório dos nobreaks, comentários nas ações)

- **Assiduidade — "NetworkError: falha na conexão devido a HTTP 403":** a lista de colaboradores era uma segunda chamada ao Google, e é ela que o Google barra em alguns computadores (várias contas abertas, ou tela aberta pela navegação de reserva). Agora a lista vem junto com a própria tela. Se o Google barrar a ficha, ela abre recarregando a página (botão **Abrir a ficha**).
- **Relatório dos nobreaks com o layout da folha de lançamento:**
  - **PDF:** uma folha por nobreak e por semana, com o cabeçalho do equipamento (nobreak, local, modelo, potência, tensão, semana) e a grade da folha: os 7 dias com as 3 leituras, ENTRADA em azul, SAÍDA em verde, carga, ocorrências e alertas em vermelho. Leitura não lançada sai em branco, como no papel.
  - **Excel:** uma aba **Resumo** e uma aba por folha (nobreak e semana), no mesmo layout.
- **Comentários nas ações** (Plano de Ação do Calendário e ações da Limpeza):
  - O botão **Comentários** abre o histórico da ação e o campo para registrar o que avançou, a situação e o que ela ainda espera para concluir (**Depende de**).
  - Situações do Plano de Ação: Em andamento, Aguardando ou Concluída. Situações da Limpeza: Aberta, Em andamento ou Concluída.
  - Comentar como "Concluída" conclui a ação.
  - O cartão mostra a situação, o "Depende de" e o último comentário.
  - No Plano de Ação comentam os responsáveis e a gestão. Na Limpeza, quem gere a Limpeza.
- **Identificação de quem comentou:** cada registro do histórico guarda o **e-mail** da pessoa logada (vem da sessão de e-mail e PIN, não de um campo que dê para digitar), o **nome** e a **função/turno** do cadastro (Pessoas e acessos), e a **data e hora**. O administrador que comenta enquanto simula um perfil fica registrado com o próprio nome ("simulando COORDENADOR" na função). Nenhum registro pode ser editado ou apagado pela tela.
- **Histórico completo até a conclusão:** além dos comentários, também entram no histórico, com quem fez:
  - no Plano de Ação: **Marcar como concluída**, **Reabrir** e **Cancelar** (com o motivo);
  - na Limpeza: **Concluir** e a mudança de situação pela edição.

  O topo do histórico mostra quem criou a ação e quando.
- O esquema subiu para 8.7. A tabela COMENTARIOS e as colunas novas (AUTOR_PAPEL, TIPO) são criadas sozinhas.

## Pedido de 01/10 (calendário, assiduidade, quadro, TI, limpeza, menu)

- **Plano de Ação:** os coordenadores veem a tela, e cada um vê **só as ações em que é responsável**. Gerência e admin continuam vendo todas. Uma ação pode ter **mais de um responsável** (ação conjunta): todos são avisados por e-mail, e qualquer um deles pode concluir.
- **Calendário — uma cor por situação:**
  - pendente: cinza;
  - atrasada: vermelho;
  - entregue, aguardando validação: azul;
  - aprovada: verde;
  - reprovada: laranja;
  - cancelada: cinza riscado.

  A legenda fica abaixo do calendário. O arquivo entregue aparece como um anel branco, sem trocar a cor.
- **E-mails com link para a tela certa:** o botão do e-mail abre o Calendário ou o Plano de Ação depois do e-mail e do PIN.
- **Assiduidade:** ficaram só **Colaboradores** (lista ordenada por quem mais faltou: ausências, faltas injustificadas, justificadas, disciplinares, atestados) e **Período**. Os gráficos saíram. A **ficha** mostra as ausências por tipo e o dia a dia, com filtro **De / Até** e atalhos (este mês, 3 meses, 12 meses, tudo).
- **Quadro do CD:** os admitidos da aba **CADMITIDOS** (Produtiva / Colaborador / Equipe / Função / Status, sem data) aparecem. Há uma aba nova, **Admitidos**, com totais por status, equipe e função e a lista com busca.
- **Estoque de TI:**
  - **Exportar Excel** e **Exportar PDF**, como nos Nobreaks.
  - Correção: com estoque mínimo 1, ideal 1 e estoque 1, o item não pede mais reposição. O alerta só aparece quando o estoque chega ao mínimo e ainda está abaixo do ideal.
- **Limpeza CD:**
  - Gestão enxuta: ações em aberto e atrasadas, gasto do mês, produtos acabados sem reposição e as ações que vencem primeiro.
  - A aba **Custos** virou **Compras e consumo**. Registre a compra (**lote** com vários produtos ou **individual**): data, fornecedor, NF e produtos com quantidade e preço. Não precisa cadastrar o produto antes.
  - Quando um produto acabar, aperte **Acabou**: o sistema guarda a data e mede quanto durou.
  - Depois, registre o **reabastecimento**: individual pelo botão **Reabastecer**, ou num lote novo. No lote, o sistema anota o reabastecimento sozinho.
  - A tabela **Consumo por produto** mostra a duração média, a última duração, o custo por dia e o gasto total.
  - As compras do formato antigo continuam contando no gasto do mês.
- **Nível de acesso novo: SUPERVISOR** (Supervisão de limpeza). Vê e cuida só da Limpeza CD. Aparece sozinho em **Pessoas e acessos › Nível de acesso**.
- **Configurações na barra lateral:** Configuração, Pessoas e acessos, Filiais e painéis e Relatos de erro saíram do meio da tela de módulos e ficam sempre no menu lateral. As telas e permissões são as mesmas.
- O esquema subiu para 8.5. As tabelas novas da Limpeza (LP_LOTES, LP_ITENS) e o nível SUPERVISOR são criados sozinhos na primeira abertura.

## O que foi corrigido

**Abertura e entrada**
- Removidos todos os `//` e `/*` que não são comentário (`App.html`, `Paineis.html` e os dados que vão com a página). O teste `testes/checar-htmlservice.js` confere isso.
- Se o código da página não carregar, a tela mostra o erro ("O sistema não carregou: …") em vez de girar para sempre.
- Com várias contas Google (`PERMISSION_DENIED`) ou com o erro 403, a entrada vai por formulário (POST). Se o Google demorar a recusar, a tela pede um segundo clique.
- `Conversas.gs`: o nome que colidia foi trocado. Vai também um `Conversas.gs` vazio para colar por cima do antigo.
- As fontes carregam sem travar a abertura. O sistema começa assim que a página é lida.
- O botão "Tentar de novo" e os parecidos recarregam a janela inteira, não só a moldura.

**Segurança da entrada (computador compartilhado)**
- **Primeiro acesso com código.** Antes, quem soubesse o e-mail de um colega, ou de um administrador, criava o PIN dele e entrava como ele. Agora o sistema manda um código de 6 números para o e-mail da pessoa, que o digita junto com o PIN novo. Isso não é pedido se o navegador já está na conta Google dela. O administrador também pode gerar um código em **Pessoas e acessos › Código de acesso / Zerar PIN**.
- O código da sessão não vai mais na URL. Reenviar um formulário pelo histórico (F5 ou Voltar depois de "Sair") não entra de novo, porque cada página leva um bilhete de uso único.
- **Sair** apaga a sessão no servidor, também no modo de reserva.
- Aba fechada e reaberta (Ctrl+Shift+T) pede o PIN. O F5 continua funcionando. Uma sessão parada há 1 hora acaba, e a tela diz que a sessão terminou (também no modo de reserva).
- No modo de reserva, clicar duas vezes em **Entrar** não cai mais em "esta página não pode ser reenviada". Página de entrada aberta a noite toda: a tela explica, guarda o e-mail e pede só o PIN.
- Primeiro acesso: trocar o e-mail digitado desfaz o pedido de código. Antes, quem digitava o e-mail errado ficava preso na caixa do código até recarregar a página.
- O e-mail de código tem limite: 3 por pessoa a cada 15 minutos, um teto por hora para o sistema inteiro e uma reserva da cota diária de e-mail (o resumo diário não fica sem cota). Os 3 últimos códigos enviados continuam valendo.
- Quem entra mas não tem filial ou nível vê um botão **Entrar com outro e-mail**.
- A filial de quem usou o computador antes não passa para a pessoa seguinte.
- **Funções internas fechadas.** Qualquer conta da empresa conseguia, pelo console do navegador, ler dados de pessoas, perfis, filiais, a assiduidade de cada um e até o segredo do PIN. Agora essas funções recusam chamadas que não vêm da tela. O teste `testes/seguranca.js` confere 20 delas.

**Assiduidade › Período (datas duplicadas)**
- A 4.0/4.1 não deduplicava nada: com duas folhas do RH se sobrepondo, a mesma falta aparecia duas vezes ("19/08, 19/08"). A 4.2 já tratava esse caso. A 4.2.2 fecha as outras causas:
  1. matrícula gravada como número por versões antigas (`12345`) ao lado da nova em texto (`012345`): a pessoa virava duas linhas;
  2. mesma pessoa em dois blocos da folha (troca de turno): o dia contava duas vezes e uma falta podia sumir;
  3. coluna "31" num mês de 30 dias virava o dia 1 do mês seguinte;
  4. rótulo antigo de competência (`08/2025`) permitia cadastrar o mesmo mês duas vezes.
- Depois de "Reclassificar", os códigos marcados como **Ignorar** continuavam contando: o absenteísmo aparecia menor do que era (3,7% em vez de 4,5% no teste).
- **Atualizar dados** não dá mais erro a partir do dia 21, quando a folha do mês novo ainda está vazia. Os outros meses são atualizados e a tela avisa qual está vazio.
- O seletor de competência aparece também na tela "sem dados". O diagnóstico mostra as sobras de meses renomeados e tem o botão **Limpar sobras**.

**Calendário, atividades e avisos**
- A Central e a Apresentação contam o mesmo que o Calendário. Antes, um mês 100% aprovado aparecia com 43%.
- Rotina mensal do dia 29–31 cai no último dia do mês. Antes ela pulava para o mês seguinte.
- Remover o único arquivo entregue devolve a atividade para pendente. Uma entrega **reprovada** continua reprovada e com a data da 1ª entrega.
- "Entrega recebida" abre a entrega mais nova (a corrigida), não a reprovada. O nome do PDF leva a hora.
- Um e-mail com erro não derruba mais o resumo diário (digesto) dos outros turnos.
- A entrega em PDF avisa quando o e-mail para a gestão não saiu.
- Os e-mails mostram certo textos com `<` e `>`.
- O Plano de Ação não mostra mais os dados de outra pessoa. O filtro **Geral (CD)** separa as ações do turno "Todos".
- As vagas de rotinas avulsas (não só TRE) aparecem e podem ser agendadas. Agendar uma vaga que não é treinamento manda aviso de "Atividade agendada", não "Treinamento marcado".
- A Central, mês a mês, conta só atividades com data (sem as vagas avulsas não agendadas).
- O filtro do calendário continua valendo depois de uma ação. O filtro de turno não fica mais preso num mês que não tem aquele turno.
- Numa troca de filial lenta, a filial abandonada não abre sozinha depois. A lista de colaboradores de uma filial não aparece na outra.
- Com várias contas Google, um erro ao salvar mostra a explicação certa, e não mais a janela "Falta autorizar o envio de e-mail".

**Nobreaks e Limpeza**
- Número com ponto de milhar ("7.500" VA, embalagem de "5.000" ml, "1.500" reais) era gravado 1000 vezes menor. O custo previsto por mês saía errado.
- Nobreaks: quem está em **Ver** no módulo não cadastra, edita, remove nem importa equipamento.
- Hora "8h" vira 08:00. A "última leitura" do cartão e o alerta usam a leitura mais nova do dia.
- A importação da planilha antiga de nobreaks não para quando o cadastro repete o código ("NB 04" e "NB-04").
- A importação da Limpeza guarda duas compras, duas embalagens ou duas não conformidades iguais do mesmo dia. Antes ficava uma só, e podia sumir uma ação **aberta**. Reimportar continua sem duplicar.
- Renomear um produto leva as embalagens e compras junto. Nome repetido também é recusado na edição.
- Formulários da Limpeza não trocam mais em silêncio o produto, a zona, o turno ou a origem que não estão na lista.
- Ação registrada já concluída fecha na data dela (antes era "hoje"). O formulário tem o campo "Concluída em", e conclusão antes da data da ação é recusada.
- A aba clicada (Nobreaks, Limpeza, Estoque) fica acesa.

**Estoque de TI, Filiais e Configuração**
- Tirar alguém da última filial em **Quem entra** dava a essa pessoa acesso à filial principal. Salvar Quem entra também não tira mais a filial de quem está desativado.
- Estoque: 1,1 m + 0,9 m tiram os 2 m do cabo, sem resto de conta decimal que travava a última saída. Saída estornada sai das contas do mês e perde o botão Estornar. O histórico não mostra mais saldo negativo com dois lançamentos no mesmo segundo.
- Depois de um código TI com 5 dígitos, os códigos automáticos continuam (antes davam "Já existe TI-0251" para sempre).
- Rotinas: sigla repetida (a segunda rotina nunca era gerada) e dia semanal inválido ("segunda", "9") são recusados. Se o banco já tiver duas rotinas com a mesma sigla, a tela pede outra sigla ao editar uma delas.
- DE-PARA: código repetido é recusado (valia a linha nova, e a correção da linha visível não fazia efeito). Se o banco já tiver um código repetido, apague uma das linhas antes de editar a outra. A lista de "Códigos fora da legenda" mostra os que já estão cadastrados e só esperam o **Reclassificar**.
- A atualização de versão não religa o Estoque que o administrador desligou na filial principal.
- A trava de gravação grava a planilha antes de ser solta (evita dois "último item" saírem ao mesmo tempo). O número de dígitos da matrícula não vaza de uma filial para outra nas tarefas automáticas.

**Outros**
- "Reportar erro" ou "Atualizar dados" na tela inicial de módulos levava a uma tela de erro sem saída.
- A tela "Relatos de erro" não aparecia para bancos já atualizados. O esquema subiu para 8.3.
- O menu não oferece mais telas que abririam direto num erro de permissão.

## Como publicar (passo a passo)

1. Abra o projeto do GSL no Apps Script da empresa.
2. **Apague** os arquivos `Conversas.gs` e `Login.gs`, se existirem. Se preferir não apagar, cole por cima do `Conversas.gs` o arquivo vazio desta versão.
3. Substitua o conteúdo de **todos** os arquivos pelos da pasta `GSL/`, com os mesmos nomes. São 28 arquivos `.gs` e `.html` (contando o `Conversas.gs` vazio) mais o `appsscript.json`. No editor, os `.html` aparecem como "HTML", sem a extensão no nome.
4. Salve. Em **Implantar › Gerenciar implantações**, edite (lápis) a implantação que já existe e escolha **Versão: Nova versão**. Assim o endereço continua o mesmo. Confira:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa em Bartofil**
5. Abra o endereço do sistema. A tela deve pedir e-mail e PIN. Se aparecer "O sistema não carregou: …", mande a mensagem.
6. O código de primeiro acesso vai por e-mail. Se o envio de e-mail nunca foi autorizado, rode `testarEmail` pelo editor (**Executar**) e aceite as permissões.
7. Entre como administrador e rode **uma vez** o **Reclassificar** (Configuração, parte do RH; a janela se chama "Reclassificar a base"). Assim os meses já fechados são refeitos com as contas novas. Os meses abertos se refazem sozinhos.
8. Abra `…/exec?diagnostico=1`. Se a linha "Endereço usado pelo sistema" terminar em `/dev`, copie o endereço `/exec` da implantação e cole em **Configurações do projeto › Propriedades do script**, com o nome `URL_APP`.
9. (Opcional) Atividades gravadas em dobro por versões antigas: no editor, rode `conferirAtividadesDuplicadas` e veja o **Registro de execução**. Se a lista fizer sentido, rode `limparAtividadesDuplicadas`. Ele junta os anexos na cópia que fica e marca as outras como excluídas; nada é apagado da planilha.

**Dica para o servidor em nuvem:** se várias contas Google estiverem abertas no navegador, o sistema entra pelo modo de reserva, e funciona. Mas o mais estável é usar uma janela (ou um perfil do Chrome) só com a conta `@bartofil.com.br`.

## Testes (para quem mexer no código)

Os testes rodam o GSL num emulador do Apps Script. Nos de tela, a página roda dentro de um Chromium de verdade, na mesma moldura (sandbox) que o Google usa.

```
node testes/checar-htmlservice.js     # nenhum // ou /* que o Google apagaria
node testes/seguranca.js              # funções internas fechadas ao console, PIN (janela de 10 min e teto do dia), entrada só com o usuário
node testes/assiduidade.js            # datas repetidas e contas erradas (9 casos)
node testes/atividades.js             # calendário, Central, avisos, rotinas que acertam o calendário (34 casos)
node testes/paineis.js                # Nobreaks, Limpeza, Estoque, Filiais, Configuração, PIN, Jovem Aprendiz, bolinha, Quadro do CD, Férias, fotos HEIC, marcar pessoa, ações só para os citados, situações e parecer do Plano de Ação (105 casos)
node testes/perfis.js                 # as 3 faixas menu por menu e ação por ação, ajustes por pessoa, migração do banco antigo (15 casos)
node testes/api.js                    # a API da versão local (GSL-Local) e a montagem da pasta (10 casos)
node testes/buffer.js                 # Agente Sincronizador: planilha idêntica à das gravações diretas, trava, recuperação, cotas, desligar, medida antes/depois (16 casos)
node testes/carga.js                  # Situação de Carga: leitor do PDF real, contas por depósito, equilíbrio, equipe, paleteiras e check-outs, turnos e faltas, sequência, histórico, boxes, passagem, migração (30 casos)
node testes/desempenho.js             # sessão que sobrevive ao cache, gravar pela página, cópias no cache, colagem pela metade (23 casos)
node testes/e2e.js                    # todas as telas num Chromium de verdade, inclusive a versão local, o Plano de Ação novo e a Situação de Carga (117 cenários)
```

O `e2e.js` precisa do Playwright com Chromium. Rode tudo antes de publicar: é o que impede o erro da foto de voltar.
