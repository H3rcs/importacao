# Atualização de 09/12 — Situação de Carga pronta para o Firebase

Vai por cima da de 08/12. **Pode publicar já:** o Firebase fica DESLIGADO até o projeto existir
(sem a propriedade FIREBASE_CARGA_ATIVO = SIM tudo funciona como hoje).

**Substituir:** Banco.gs, Carga.gs, Codigo.gs, App.html, Carga.html, CargaEstilo.html
**Criar (+):** `Firebase` (Script) e `FirebaseSdk` (HTML)
Depois: Implantar › Gerenciar implantações › Nova versão.

**Para ligar o Firebase** (com a TI): siga `firebase-setup.md` (projeto na conta da Bartofil, Firestore em
southamerica-east1, app da Web → FIREBASE_CONFIG, chave da conta de serviço → FIREBASE_SA_JSON — nunca por chat
ou e-mail —, regras `firebase/firestore.rules`, rede liberada). Depois: Situação de Carga › Diagnóstico ›
Simular migração › Migrar e ligar o Firebase.
