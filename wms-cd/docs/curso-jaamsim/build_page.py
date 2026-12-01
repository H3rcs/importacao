#!/usr/bin/env python3
"""Monta a página do curso de JaamSim (docs/curso-jaamsim/index.html) com os arquivos dos laboratórios embutidos."""
import html
import json
import os

D = os.path.dirname(os.path.abspath(__file__))
L = lambda n: open(os.path.join(D, 'labs', n), encoding='utf-8').read()

MODS = [
{'id': 'instalar', 'tag': 'MÓDULO 1', 't': 'Instalar e conhecer a tela', 'goal': 'Deixar o JaamSim rodando no notebook e saber para que serve cada janela.',
 'steps': [
  'Faça em casa, no notebook: a rede da empresa bloqueia o GitHub.',
  '<b>Baixar o JaamSim:</b> no navegador, abra <b>github.com/jaamsim/jaamsim/releases/tag/v2026-09</b>. Desça até <b>Assets</b> e clique em <b>JaamSim2026-09.exe</b>. Ele baixa para a pasta Downloads.',
  'Abra o <b>Explorador de Arquivos</b>, clique em <b>Este Computador › Disco Local (C:)</b>, clique com o botão direito num espaço vazio › <b>Novo › Pasta</b> e dê o nome <b>JaamSim</b>.',
  'Arraste o <b>JaamSim2026-09.exe</b> da pasta Downloads para <b>C:\\JaamSim</b>. Ele não precisa de instalação.',
  '<b>Baixar o gêmeo:</b> se você ainda não tem a pasta importacao-main, siga o passo 2 ao 4 do LAB 00 do curso do WMS (baixar e extrair o importacao-main.zip).',
  'Vá em <b>Downloads › importacao-main › importacao-main › wms-cd › entregas</b>. Clique com o botão direito em <b>gemeo_digital_cd.zip</b> › <b>Extrair tudo...</b>.',
  'No campo do caminho, apague o que estiver escrito, digite <b>C:\\gemeo_digital_cd</b> e clique em <b>Extrair</b>.',
  'Dê dois cliques em <b>C:\\JaamSim\\JaamSim2026-09.exe</b>. Se aparecer “O Windows protegeu o computador”, clique em <b>Mais informações</b> › <b>Executar assim mesmo</b>.',
  'Conheça as janelas que abrem: <b>Control Panel</b> (barra de cima, com Play/Pause, relógio e velocidade), <b>Model Builder</b> (à esquerda: as peças para arrastar), <b>View</b> (a janela 3D no centro), <b>Object Selector</b> (a lista dos objetos), <b>Input Editor</b> (embaixo: as configurações do objeto selecionado) e <b>Output Viewer</b> (os resultados do objeto selecionado).',
  'Se faltar alguma dessas janelas, clique no menu <b>Tools</b> e marque o nome dela.',
  'Abra o gêmeo: menu <b>File › Open</b> › <b>C:\\gemeo_digital_cd</b> › <b>wms_cd.cfg</b> › <b>Abrir</b>. Espere de 20 a 40 segundos.',
  'Mexa a câmera na janela 3D: botão esquerdo arrastando move, botão direito arrastando gira e a rodinha dá zoom.'],
 'see': 'O CD em 3D. No Object Selector aparecem centenas de objetos, os mesmos nomes que você vai estudar no Módulo 7.',
 'why': 'O JaamSim é gratuito, de código aberto e roda sem instalação. Isso facilita levar para o servidor da empresa.',
 'ch': 'Com o modelo do CD aberto, clique num caminhão parado e veja o nome dele no Input Editor. A que tipo de objeto ele pertence (a linha "Define")?',
 'ans': 'O caminhão é uma <b>SimEntity</b>, uma cópia do protótipo <code>Caminhao_TRUCK</code> (ou CARRETA, TOCO...). Quem cria as cópias é o <b>EntityGenerator</b> <code>Chegada_TRUCK</code>.'},
{'id': 'primeiro', 'tag': 'MÓDULO 2', 't': 'Primeiro modelo: a portaria', 'goal': 'Montar pela tela, com as próprias mãos, o modelo mais clássico de simulação: chega, espera na fila, é atendido, sai.',
 'steps': [
  '<b>File › New</b>.',
  'No Model Builder, abra <b>Process Flow</b> e arraste para a janela 3D, da esquerda para a direita: <b>EntityGenerator</b>, <b>Queue</b>, <b>Server</b> e <b>EntitySink</b>. Arraste também uma <b>SimEntity</b>.',
  'Renomeie cada objeto: clique com o botão direito no nome dele, no <b>Object Selector</b>, › <b>Rename</b>. Use: Chegada, Fila_Portaria, Porteiro, Patio e Caminhao.',
  'Em <b>Probability Distributions</b>, arraste uma <b>ExponentialDistribution</b> (renomeie para Intervalo_Chegada) e uma <b>UniformDistribution</b> (Tempo_Portaria).',
  'Selecione <b>Intervalo_Chegada</b> e, no Input Editor, preencha: UnitType = <code>TimeUnit</code>, Mean = <code>10 min</code>.',
  'Selecione <b>Tempo_Portaria</b>: UnitType = <code>TimeUnit</code>, MinValue = <code>4 min</code>, MaxValue = <code>9 min</code>.',
  'Selecione <b>Chegada</b>: PrototypeEntity = <code>Caminhao</code>, InterArrivalTime = <code>Intervalo_Chegada</code>, NextComponent = <code>Porteiro</code>.',
  'Selecione <b>Porteiro</b>: WaitQueue = <code>Fila_Portaria</code>, ServiceTime = <code>Tempo_Portaria</code>, NextComponent = <code>Patio</code>.',
  'Clique em <b>Simulation</b> no Object Selector: RunDuration = <code>8 h</code>.',
  'Aperte <b>Play</b>. Para ir mais rápido, aumente o número ao lado de <b>Real Time</b> ou desmarque Real Time.',
  'No fim, selecione o Porteiro e leia no Output Viewer <b>Utilisation</b>. Na Fila_Portaria, leia <b>AverageQueueTime</b>.',
  'Salve: <b>File › Save As</b> › C:\\gemeo_digital_cd\\meu_lab02.cfg.'],
 'see': 'Caixinhas andando da Chegada até o Patio. O porteiro fica ocupado perto de metade do tempo (Utilisation ≈ 0,5), uns 35 caminhões passam em 8 h e a espera média na fila fica em poucos minutos.',
 'why': 'Fila + atendimento é a base de tudo: portaria, checkout, doca, empilhadeira. Quem domina isto modela o CD inteiro.',
 'file': 'lab02_portaria.cfg',
 'ch': 'Se os caminhões chegarem a cada <b>6 min</b> (Mean = 6 min), o que acontece com a utilização e com a fila?',
 'ans': 'A utilização sobe para perto de 100%, porque o porteiro leva em média 6,5 min por caminhão. A fila cresce sem parar: o sistema está <b>saturado</b>. É o sinal de que precisa de um segundo porteiro.'},
{'id': 'checkout', 'tag': 'MÓDULO 3', 't': 'Dois conferentes e as estatísticas', 'goal': 'Dois atendentes dividindo a mesma fila, tempo de conferência realista e leitura dos resultados.',
 'steps': [
  'Abra o gabarito: <b>File › Open</b> › C:\\gemeo_digital_cd\\curso_lab03_checkout.cfg (ou monte você mesmo, copiando o seu lab02).',
  'Repare: os dois Servers (<code>Conferente1</code> e <code>Conferente2</code>) apontam para a <b>mesma</b> WaitQueue. Quem ficar livre primeiro puxa o próximo volume.',
  'Repare na <b>TriangularDistribution</b>: mínimo 1 min, mais comum 2 min, máximo 3,5 min. É a melhor distribuição quando você só sabe o "mínimo, normal e máximo" que a operação te conta.',
  'Rode 8 h e anote a Utilisation dos dois conferentes e o AverageQueueTime da fila.',
  'Agora apague o Conferente2 (botão direito › <b>Delete</b>) e rode de novo.'],
 'see': 'Com 2 conferentes: cerca de 85% a 90% de ocupação cada um, espera média de uns 4 minutos e perto de 390 volumes conferidos. Com 1 conferente, a fila explode.',
 'why': 'É aqui que a simulação vira argumento: mostra o gargalo antes de ele acontecer no chão.',
 'file': 'lab03_checkout.cfg',
 'ch': 'Onde se vê o número de volumes que passaram pelo Conferente1?',
 'ans': 'Selecione o Conferente1 e veja no Output Viewer <b>NumberProcessed</b> (ou NumberAdded). Some com o do Conferente2 e compare com o <b>NumberAdded</b> da Doca.'},
{'id': 'tresd', 'tag': 'MÓDULO 4', 't': 'Pôr em 3D: pátio, caminhão e painel', 'goal': 'Usar o modelo 3D do caminhão do gêmeo, desenhar o piso e as faixas, fazer o caminhão andar por um trajeto e mostrar um painel na tela.',
 'steps': [
  'Abra C:\\gemeo_digital_cd\\curso_lab04_patio3d.cfg. Ele precisa estar <b>nessa pasta</b>, porque usa o arquivo models\\cam_TRUCK.dae.',
  'Aperte Play e acompanhe: o caminhão chega pela direita, encosta de ré no box, fica parado e sai pela esquerda.',
  '<b>ColladaModel</b> (M_Caminhao) aponta para o arquivo 3D. A <b>SimEntity</b> Caminhao usa esse modelo em <b>DisplayModel</b>, com o tamanho real em <b>Size</b> (2,6 × 10 × 3,9 m).',
  '<b>EntityDelay</b> é um "tempo de percurso" com desenho: em <b>Points</b> vão os pontos do trajeto, e em <b>Duration</b>, quanto tempo leva. A entidade anda pela linha.',
  '<b>ShapeModel</b> + <b>DisplayEntity</b> desenham o piso de asfalto e as faixas amarelas: só enfeite, não participa do fluxo.',
  '<b>OverlayText</b> é texto fixo na tela. O DataSource usa <code>format(...)</code> com resultados de outros objetos, como <code>[Despachado].NumberAdded</code>.',
  'Mude a câmera: selecione <b>Camera_Patio</b> e altere ViewPosition.'],
 'see': 'O caminhão azul do gêmeo andando no pátio e o painel "Despachados" contando.',
 'why': 'O 3D é o que convence quem não é da área. Por baixo, é o mesmo fluxo do Módulo 2.',
 'file': 'lab04_patio3d.cfg',
 'ch': 'As linhas pretas dos trajetos aparecem no piso. Como esconder?',
 'ans': 'Em cada EntityDelay (Encosta, NoBox, Sai), coloque <b>Show</b> = <code>FALSE</code> no Input Editor, na aba Graphics. O trajeto some e o caminhão continua andando. É o que o gêmeo do CD faz.'},
{'id': 'replay', 'tag': 'MÓDULO 5', 't': 'Replay: horários vindos de um arquivo', 'goal': 'Entender o segredo do gêmeo: em vez de sortear, o JaamSim lê do arquivo exportado do WMS quando cada coisa acontece.',
 'steps': [
  'Abra C:\\gemeo_digital_cd\\curso_lab05_replay.cfg.',
  'Abra também C:\\gemeo_digital_cd\\data\\chegadas.txt no Bloco de Notas. Cada linha é um caminhão: <b>minuto da chegada</b>, <b>box</b> e <b>minutos parado</b>.',
  '<b>FileToMatrix</b> (Dados) carrega o arquivo. <code>[Dados].Value(2)(3)</code> é linha 2, coluna 3.',
  '<b>EntityGenerator</b>: FirstArrivalTime e InterArrivalTime calculam a espera até a próxima linha do arquivo, e MaxNumber = 5 para no fim.',
  'A <b>SimEntity</b> tem atributos próprios (AttributeDefinitionList: linha, box e parado). Cada caminhão carrega os seus.',
  '<b>Assign</b> preenche os atributos lendo a linha do arquivo. <b>Branch</b> manda para Box1, Box2 ou Box3 conforme <code>this.obj.box</code>.',
  'Rode e confira: 2 caminhões no box 1, 1 no box 2 e 2 no box 3.'],
 'see': 'Os 5 caminhões nos horários e boxes do arquivo, sempre iguais a cada rodada: não há sorteio.',
 'why': 'É exatamente o que o gêmeo faz com as 658 separações e os 24 caminhões do turno. Por isso o 3D bate com o banco.',
 'file': 'lab05_replay.cfg', 'extra': ('data/chegadas.txt', 'chegadas.txt'),
 'ch': 'Acrescente uma 6ª linha no arquivo: <code>60  2  25</code>. O que mais precisa mudar no modelo?',
 'ans': 'Na Chegada: <b>MaxNumber</b> = <code>6</code> e, no InterArrivalTime, troque <code>this.NumberGenerated &lt; 5</code> por <code>&lt; 6</code>. O gerador do gêmeo escreve esse número sozinho a partir do tamanho do arquivo.'},
{'id': 'cenarios', 'tag': 'MÓDULO 6', 't': 'Cenários: quantos conferentes?', 'goal': 'Responder a uma pergunta de gestão com números: quantos conferentes o checkout precisa no pico?',
 'steps': [
  'Abra C:\\gemeo_digital_cd\\curso_lab06_cenarios.cfg.',
  'Aqui os conferentes são um <b>Resource</b> (equipe) com <b>Capacity</b> = 8. O volume pega um conferente (<b>Seize</b>), é conferido (<b>EntityDelay</b>) e libera o conferente (<b>Release</b>).',
  'Rode 8 h e anote: AverageQueueTime da Fila_Checkout, UnitsInUseAverage de Conferentes e NumberAdded da Doca.',
  'Mude Capacity para 6, rode e anote. Depois 7, depois 10.',
  'Monte a sua tabela e compare com a do gabarito abaixo.'],
 'see': '<table><tr><th>Conferentes</th><th>Espera média</th><th>Fila média</th><th>Volumes em 8 h</th></tr><tr><td>6</td><td>≈ 45 min</td><td>150</td><td>1.317</td></tr><tr><td>7</td><td>≈ 15 min</td><td>50</td><td>1.529</td></tr><tr><td>8</td><td>≈ 1 min</td><td>4</td><td>1.611</td></tr><tr><td>10</td><td>≈ 9 s</td><td>0,5</td><td>1.611</td></tr></table>',
 'why': '“Com 8 conferentes a fila praticamente some. Com 10, a produção não aumenta: são 2 pessoas paradas. Com 6, a fila chega a 45 minutos e o turno fecha com 300 volumes a menos.” É uma decisão de gestão tomada antes de gastar.',
 'file': 'lab06_cenarios.cfg',
 'ch': 'O pico dobrou: separações a cada 0,15 min. Quantos conferentes mantêm a espera abaixo de 2 minutos?',
 'ans': 'Mude o <b>Mean</b> do Intervalo_Separacao para <code>0.15 min</code> e teste Capacity 15 e 16. O trabalho médio é 2,17 min por volume ÷ 0,15 min entre volumes ≈ 14,5 conferentes ocupados o tempo todo. Com <b>15</b> a espera já fica em ≈ 1,6 min, e com 16 cai para ≈ 30 s. A regra: <b>trabalho ÷ intervalo</b> dá o mínimo, e a simulação mostra a folga necessária.'},
{'id': 'gemeo', 'tag': 'MÓDULO 7', 't': 'Por dentro do gêmeo do CD', 'goal': 'Saber ler e mexer no wms_cd.cfg: onde está cada parte e como o gerador escreve o modelo.',
 'steps': [
  'Abra C:\\gemeo_digital_cd\\wms_cd.cfg no <b>Bloco de Notas</b> (botão direito › Abrir com › Bloco de Notas). É texto puro.',
  'No topo ficam as linhas <b>Define</b>: tipo do objeto e lista de nomes. Embaixo, uma linha por configuração: <code>Objeto Palavra-chave { valor }</code>.',
  'Mapa dos nomes: <b>Separacao_&lt;depósito&gt;</b> gera os separadores, <b>Montagem_&lt;depósito&gt;</b> as cargas, <b>V_...</b> são os trajetos nas ruas, <b>Conferencia_MIUDEZA/NOBRE</b> os checkouts, <b>Doca01..26</b> as faixas de doca, <b>Chegada_&lt;veículo&gt;</b> e <b>Encosta/NoBox/Sai##</b> os caminhões, <b>Ressuprimento</b> e <b>PaleteDesce</b> as empilhadeiras, <b>Rua##_E/D</b> os porta-paletes e <b>Passeio_Automatico</b> a câmera.',
  'Teste uma mudança: procure <code>Simulation RealTimeFactor</code> e troque 96 por 48. Salve, abra no JaamSim e veja o turno rodar na metade da velocidade.',
  'Os arquivos em <b>data\\</b> são as tabelas do turno exportadas do WMS (o Módulo 5 em grande escala).',
  'O arquivo é escrito pelo gerador <code>twin/gen_jaamsim.py</code>. Para mudanças permanentes (cores, câmeras, caminhões), mude o gerador e gere de novo. Veja o Lab 11 do curso do WMS.'],
 'see': 'O turno mais lento depois de trocar o RealTimeFactor.',
 'why': 'Você entende o 3D por dentro e consegue explicar e ajustar na frente da diretoria.',
 'ch': 'Qual palavra-chave do wms_cd.cfg define a velocidade quando o modelo abre, e qual define a câmera que abre primeiro?',
 'ans': '<code>Simulation RealTimeFactor</code> define a velocidade. A câmera que abre é a View com <code>ShowWindow { TRUE }</code> (Visao_Geral). Para abrir direto no passeio, ponha TRUE em <code>Passeio_Automatico ShowWindow</code> e FALSE na Visao_Geral.'},
{'id': 'consulta', 'tag': 'MÓDULO 8', 't': 'Consulta rápida', 'goal': 'As peças e a sintaxe que mais aparecem.', 'ref': True},
]

REF = [
 ('EntityGenerator', 'Cria entidades. PrototypeEntity, FirstArrivalTime, InterArrivalTime, MaxNumber, NextComponent.'),
 ('SimEntity', 'A coisa que anda: volume, caminhão, separador. DisplayModel, Size, AttributeDefinitionList.'),
 ('Queue', 'Fila. Saídas: QueueLengthAverage, AverageQueueTime.'),
 ('Server', 'Atendente único. WaitQueue, ServiceTime, NextComponent. Saída: Utilisation.'),
 ('Resource + Seize + Release', 'Equipe com Capacity. Seize pega uma unidade, Release devolve. Saída: UnitsInUseAverage.'),
 ('EntityDelay', 'Tempo com trajeto desenhado. Points, Duration, Show.'),
 ('Assign / Branch', 'Assign muda atributos (this.obj.x = ...). Branch escolhe o próximo pela Choice (1, 2, 3...).'),
 ('EntitySink', 'Fim do fluxo. Saída: NumberAdded.'),
 ('FileToMatrix', 'Lê um arquivo de números: [Nome].Value(linha)(coluna).'),
 ('Distribuições', 'ExponentialDistribution (Mean), UniformDistribution (MinValue, MaxValue), TriangularDistribution (MinValue, Mode, MaxValue). Sempre com UnitType = TimeUnit.'),
 ('ColladaModel / ShapeModel', 'Modelo 3D de arquivo .dae / forma simples (RECTANGLE) com FillColour.'),
 ('Text / OverlayText', 'Texto no 3D / texto fixo na tela (DataSource com format(...)).'),
 ('View', 'Câmera: ViewCenter, ViewPosition, ShowWindow, ScriptedViewPosition (passeio).'),
 ('Unidades', 'Números com unidade entre chaves: { 10 min }, { 8 h }, { 2.6 10 3.9 m }. Dentro de expressão: 1[min].'),
 ('Expressões', "Entre aspas simples: 'this.obj.box', '[Doca].NumberAdded', 'this.SimTime'."),
 ('Arquivo .cfg', 'Define Tipo { nomes } e depois Objeto Palavra { valor }. # no começo da linha é comentário.'),
]

esc = lambda s: html.escape(s, quote=False)
mods_json = []
for m in MODS:
    mm = dict(m)
    if 'file' in m:
        mm['code'] = esc(L(m['file']))
        mm['fname'] = 'curso_' + m['file']
    if 'extra' in m:
        mm['xcode'] = esc(L(m['extra'][0]))
        mm['xname'] = m['extra'][1]
    mods_json.append(mm)
page = open(os.path.join(D, 'template.html'), encoding='utf-8').read()
page = page.replace('/*MODS*/', json.dumps(mods_json, ensure_ascii=False)).replace('/*REF*/', json.dumps(REF, ensure_ascii=False))
open(os.path.join(D, 'index.html'), 'w', encoding='utf-8').write(page)
print('ok', len(page))
