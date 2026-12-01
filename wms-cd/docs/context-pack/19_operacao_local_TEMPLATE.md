# 19 — DNA da Operação Local (Preencher Antes da Fase 1)

> Substitua os campos entre colchetes `[...]` pelos dados reais (ou anonimizados) da sua operação e renomeie este arquivo para `19_operacao_local.md`.

## 1. Stack Escolhida para Este Projeto
- **Backend:** `[Ex: Node.js + TypeScript + Fastify OU Python + FastAPI]`
- **Frontend:** `[Ex: React + Vite + TypeScript + Tailwind CSS (Modo Claro Alto Contraste)]`
- **Deploy Alvo:** `[Ex: Servidor local LAN via Docker Compose]`

## 2. Estrutura Física do Armazém / CD
- **Código do CD:** `[Ex: CD-FSA-01]`
- **Padrão de Endereçamento:** `[Ex: ZONA-RUA-PREDIO-NIVEL-APTO -> A-01-04-02-01]`
- **Quantidade de Docas (Recebimento / Expedição):** `[Ex: 2 recebimento, 6 expedição]`
- **Zonas Especiais:** `[Ex: Fracionado, Pulmão, Avaria, Reentrega, Químico/Agro]`

## 3. Fluxo Atual e Formatos de Entrada (Anônimos)
- **Sistema / ERP atual de onde vêm os pedidos/cargas:** `[Ex: Exportação CSV/XLSX do ERP / XML NF-e]`
- **Cabeçalhos reais da Planilha de Situação de Carga / Pedidos:**
  ```csv
  [Cole aqui 1 linha de cabeçalho + 2 linhas fictícias de exemplo]
  ```
- **Cabeçalhos reais do Cadastro de Produtos:**
  ```csv
  [Cole aqui 1 linha de cabeçalho + 2 linhas fictícias de exemplo]
  ```

## 4. Regras Específicas de Expedição e Corte
- **Trava de embarque:** `[Ex: Só libera caminhão com 100% dos volumes bipados; exceção exige PIN do coordenador]`
- **Regra de corte/ruptura:** `[Ex: Pode faturar parcial ou segura pedido inteiro?]`
- **Campos obrigatórios na etiqueta atual de expedição:** `[Ex: Carga, Rota, Box/Doca, Cliente, NF, Volume X/Y, Código de Barras]`

## 5. Hardware Disponível no Chão
- **Coletores / Celulares:** `[Ex: Celular Android + leitor Bluetooth HID / Coletor Zebra]`
- **Impressoras Térmicas:** `[Ex: Zebra ZD220 / Elgin L42Pro — IP ou USB compartilhada]`
- **Balança de Conferência:** `[Ex: Nenhuma na Fase 1 / Toledo Prix via Serial-TCP]`

## 6. Escopo do MVP (Módulo 1 que Vai para Produção Primeiro)
- `[Ex: Fase 1 = Torre de Controle de Cargas + Importador de Cargas/Pedidos + Conferência de Expedição no Coletor + Etiqueta ZPL]`
