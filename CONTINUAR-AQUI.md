
## 15/12 (noite) — teste das filiais
- Criada a filial de teste "CD Teste" (TST) no ambiente de teste: criação leva ~100 s; troca de filial do ADM ok; dados separados (Situação de Carga vazia na TST).
- Coordenador sem a filial no cadastro não entra nela nem pela URL (?filial=TST). Depois de liberada em Pessoas › Editar › Filiais, aparece "Trocar filial" e ele entra normalmente.
- Correção: o selo "N alterações na fila" contava a fila de todas as filiais. Agora conta só a da filial aberta (BufferCarga.gs bufStatusCarga_(soDaFilial) + CargaServidor.gs dadosCarga). Implantado no teste como versão 9.
