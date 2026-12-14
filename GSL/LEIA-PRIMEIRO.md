# GSL — versão completa (12/12, corrigida)

Tudo junto: 28/11 + 08/12 + 09/12. Não precisa de nenhuma outra pasta.

**No Apps Script:** cada arquivo `.gs` vira um arquivo de Script e cada `.html` um arquivo HTML, com o mesmo nome
(sem a extensão). `appsscript.json` é o manifesto (Configurações do projeto › mostrar o "appsscript.json").
Substitua os que já existem e crie os que faltarem. Depois: Implantar › Gerenciar implantações › Nova versão.

O Firebase vem DESLIGADO (funciona tudo pela planilha). Para ligar, veja `firebase-setup.md`.
A pasta `firebase/` não vai para o Apps Script: é só para a TI publicar as regras do Firestore.

## Correções de 12/12 (teste da Situação de Carga)

1. **Nomes repetidos.** O Apps Script não aceita dois arquivos com o mesmo nome. `Carga.gs` e `Carga.html` viravam
   os dois "Carga", e `Aprendiz.gs` e `Aprendiz.html` os dois "Aprendiz". Assim o editor não salva e nenhuma
   função do servidor responde (erro `...[f] is not a function`). Agora os do servidor se chamam
   **CargaServidor** e **AprendizServidor**. Os `.html` continuam **Carga** e **Aprendiz**, porque o sistema procura por esses nomes.
   No projeto da Bartofil: se o arquivo de script ainda se chama "Carga" ou "Aprendiz", renomeie para o novo nome
   antes de colar.
2. **Fuso na instalação** (Instalacao.gs): a planilha GSL_BANCO nascia no fuso da conta de quem instala.
   Agora ela nasce em America/Bahia.
3. **Diagnóstico** (Carga.html, Firebase.gs): com o Firebase desligado, ele mostrava em vermelho "O Firebase está ligado, mas...".
4. **Cargas de loja** (Carga.html): a linha repetia "box 1 · box 1". Agora mostra só o selo Loja.
5. **Nome das cargas agrupadas** (Carga.html, CargaEstilo.html): o nome quebrava no meio do número. Agora quebra depois da "/".
6. **Boxes livres** (CargaServidor.gs): o box de loja vazio era contado como livre (24 livres + 2 reservados).
   Agora conta como reservado (23 + 3 = 26).
