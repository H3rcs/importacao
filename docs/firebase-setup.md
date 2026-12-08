# GSL no Firebase — como ligar (Situação de Carga, fase 1)

Este guia é para o gerente e para a TI da Bartofil. Ele explica como criar o projeto do Firebase na conta da
empresa, ligar a Situação de Carga nele e, se precisar, desligar.

**Enquanto a chave `FIREBASE_CARGA_ATIVO` não for `SIM`, nada muda no GSL.** Pode publicar esta versão antes
de o projeto existir: tudo continua na planilha, como hoje.

## O que muda quando liga

- **A Situação de Carga fica ao vivo de verdade.** Hoje cada tela pergunta ao servidor de 6 em 6 segundos se
  alguém mexeu. Com o Firebase, cada tela aberta recebe a mudança na hora: quem salva a alocação num
  computador aparece no outro em menos de 1 segundo (no teste, entre 0,2 s e 0,8 s).
- **Mover pessoas, marcar falta, mudar paleteira/check-out/carrinho e enviar o PDF** gravam direto no banco do
  Firebase (Cloud Firestore), sem passar pelo Apps Script.
- **O resto da Situação de Carga** (sequência, boxes, carregamento, passagem de turno, cadastros, ajustes,
  importar, desfazer envio) continua passando pelo servidor do GSL, que grava no Firestore.
- **O link, a entrada (usuário + PIN) e os acessos não mudam.** O GSL continua abrindo pelo mesmo endereço
  `/exec`, com a mesma tela e a mesma matriz de acesso (Oculto / Ver / Ver e editar por menu e por filial).
  Quem só tem **Ver** lê ao vivo e não grava; quem não tem a filial não lê nada dela. Isso é conferido no
  próprio Firebase (regras), não só na tela.
- **As abas `CARGA_*` da planilha viram cópia.** A cada 15 minutos o GSL copia para elas o que mudou no
  Firebase, então relatórios e BI que leem a planilha continuam funcionando (com até 15 min de atraso).
  **Não edite essas abas à mão** depois de ligar: a mudança não volta para o Firebase.
- O resto do GSL (Plano de Ação, Calendário, Nobreaks, etc.) não muda nesta fase.

## 1. Criar o projeto (TI, uma vez)

1. Entre em <https://console.firebase.google.com> com uma conta da Bartofil que possa criar projetos no
   Google Cloud da empresa.
2. **Adicionar projeto** → escolha o projeto do Google Cloud da organização (ou crie um, por exemplo
   `gsl-bartofil`). Google Analytics: **não** precisa.
3. **Plano**: ative o **Blaze (pago pelo uso)** e crie um alerta de orçamento (por exemplo US$ 10/mês). O
   consumo esperado da Situação de Carga é pequeno (alguns dólares por mês, no máximo), mas o plano gratuito
   corta a leitura no meio do dia se o limite diário (50 mil leituras) for passado.

## 2. Ligar o Firestore e a autenticação

1. **Firestore Database → Criar banco de dados**, modo **produção**, local **`southamerica-east1` (São Paulo)**.
   O local não muda depois.
2. **Authentication → Vamos começar.** Não precisa ligar nenhum provedor (o GSL entra com um "token
   personalizado" que o próprio Apps Script assina depois do PIN).

## 3. Registrar o app da Web

1. **Configurações do projeto (engrenagem) → Seus apps → `</>` (Web)**, apelido `GSL`. **Não** marque o
   Firebase Hosting.
2. Copie o objeto `firebaseConfig` que aparece, em formato JSON (com aspas nas chaves), por exemplo:
   ```json
   {"apiKey":"AIza...","authDomain":"gsl-bartofil.firebaseapp.com","projectId":"gsl-bartofil","storageBucket":"gsl-bartofil.firebasestorage.app","messagingSenderId":"1234567890","appId":"1:1234567890:web:abcdef"}
   ```
   Esses dados **não são segredo** (vão para a tela de todo mundo, como em qualquer site com Firebase).
3. Recomendado: no Google Cloud console → **APIs e serviços → Credenciais**, abra a chave de API do app e
   restrinja a **Identity Toolkit API**, **Token Service API** e **Cloud Firestore API**.

## 4. Conta de serviço (a chave que o Apps Script usa)

O Apps Script usa uma conta de serviço para duas coisas: assinar o token de entrada de cada pessoa e gravar no
Firestore (servidor).

1. **Configurações do projeto → Contas de serviço → Firebase Admin SDK → Gerar nova chave privada.**
   Baixa um arquivo `.json`. (Alternativa mais restrita: no Google Cloud console → IAM → Contas de serviço,
   crie `gsl-apps-script` com o papel **Usuário do Cloud Datastore** (`roles/datastore.user`) e gere uma chave
   JSON para ela. Se o login der "token personalizado inválido" com essa conta, use a do Firebase Admin SDK.)
2. **Não mande esse arquivo por e-mail, chat ou WhatsApp.** Ele dá acesso ao banco.
3. No Apps Script do GSL: **Configurações do projeto (engrenagem) → Propriedades do script → Adicionar
   propriedade**:
   - `FIREBASE_SA_JSON` = o conteúdo inteiro do arquivo `.json` (abra no Bloco de Notas, copie tudo e cole).
   - `FIREBASE_CONFIG` = o JSON do passo 3.
   - (opcional) `FIREBASE_EXPORTAR_MIN` = de quantos em quantos minutos a cópia vai para a planilha (padrão 15).
   - (opcional) `FIREBASE_CACHE` = `MEMORIA` para a tela não guardar a Situação de Carga no navegador (o padrão
     guarda, e abre mais rápido; o **Sair** do GSL apaga, mas quem fecha o navegador sem sair deixa a cópia ali).
   - **Não** crie `FIREBASE_CARGA_ATIVO` ainda.
4. Apague o arquivo `.json` do computador depois de colar.

## 5. Publicar as regras do Firestore

As regras (quem lê e quem grava) estão em `firebase/firestore.rules`. Duas formas:

- **Pelo console (mais simples):** Firestore Database → **Regras** → apague o que estiver lá, cole o conteúdo de
  `firebase/firestore.rules` → **Publicar**.
- **Pela linha de comando:** na pasta `firebase/`: `npm install`, `npx firebase login`,
  `npx firebase deploy --only firestore:rules --project <id-do-projeto>`.

## 6. Liberar a rede dos computadores do CD

Os computadores (e o servidor em nuvem) que abrem o GSL precisam alcançar, por HTTPS (porta 443):

| Endereço | Para quê |
|---|---|
| `firestore.googleapis.com` | o banco (leitura ao vivo e gravação) |
| `identitytoolkit.googleapis.com` | a entrada no Firebase (token personalizado) |
| `securetoken.googleapis.com` | renovar a entrada (a cada hora) |
| `www.gstatic.com` | só reserva: o SDK do Firebase já vem dentro do GSL (arquivo `FirebaseSdk`) |

O próprio Apps Script fala com `oauth2.googleapis.com` e `firestore.googleapis.com` de dentro do Google:
não há nada para liberar do lado dele.

## 7. Publicar o GSL e migrar

1. Cole os arquivos da entrega de 09/12 no Apps Script (lista no LEIA-ME) e publique uma **Nova versão** da
   implantação, mantendo **"Executar como: Eu"** e **"Qualquer pessoa em Bartofil"**.
2. Abra a **Situação de Carga** com o usuário **administrador** → **Diagnóstico**. A parte **Firebase** mostra
   o projeto, a conta de serviço e o SDK.
3. Clique **Simular migração para o Firebase**. O relatório diz, por filial e por tabela, quantas linhas vão.
   Nada é gravado.
4. Num momento calmo (ninguém salvando alocação), clique **Migrar e ligar o Firebase**. O GSL:
   - desce a fila do Agente Sincronizador para a planilha;
   - copia as abas `CARGA_*` de todas as filiais para o Firestore (com os mesmos números de registro);
   - grava sozinho a propriedade `FIREBASE_CARGA_ATIVO = SIM`.
   Rodar de novo é seguro: regrava o mesmo.
5. Atualize a tela. O selo do cabeçalho passa a ser **"Ao vivo · Firebase"**.

**Para conferir:** abra a Situação de Carga em dois computadores, arraste uma pessoa num deles e clique
**Salvar**: o outro mostra na hora. Envie um PDF: a faixa verde "Envio salvo e conferido pelo servidor"
aparece e o outro computador mostra a situação nova em poucos segundos.

Se um computador não conseguir falar com o Firebase (rede), o selo fica **"Firebase fora · pelo servidor"** e
aquela tela continua funcionando como antes (grava pelo servidor e confere a cada 6 s).

## Desligar (emergência)

1. Situação de Carga → **Diagnóstico** → **Exportar cópia para a planilha agora** (garante a planilha em dia).
2. Apps Script → Propriedades do script → `FIREBASE_CARGA_ATIVO` = `NAO`.

Vale na próxima abertura da tela: o GSL volta a ler e gravar na planilha, como antes. **Para religar**, como a
planilha pode ter mudado nesse meio tempo, rode de novo **Migrar e ligar o Firebase** pelo Diagnóstico (com a
chave em `NAO`).

## Perguntas frequentes

- **A senha/PIN vai para o Firebase?** Não. A pessoa entra no GSL como sempre; o servidor do GSL confere o PIN
  e só então assina uma "credencial" de 1 hora para o Firebase, com o e-mail e o nível dela em cada filial.
- **E se o administrador tirar o acesso de alguém?** A credencial dura no máximo 1 hora; a tela pede outra
  antes disso e a nova já vem sem o acesso.
- **Computador compartilhado?** A entrada no Firebase fica só na memória da aba; **Sair** do GSL sai do
  Firebase e apaga o que ficou guardado do banco naquele navegador.
- **Onde ficam os dados?** No Google Cloud da Bartofil, em São Paulo (`southamerica-east1`).
