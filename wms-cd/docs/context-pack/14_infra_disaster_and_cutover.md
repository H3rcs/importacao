# 14 — Infraestrutura Local-First, Contingência e Plano de Cutover

## 1. Topologia Local-First na LAN do CD
- Servidor local dedicado (Linux + RAID-1 + Nobreak senoidal) rodando Docker Compose (`postgres:16`, `redis:7`, `api`, `frontend`, `zpl-bridge`).
- Coletores operam no Wi-Fi interno via IP fixo LAN (< 5ms), imunes a queda da internet externa.
- Acesso externo para gestores via Cloudflare Tunnel ou Tailscale/WireGuard.
- Backups criptografados de PostgreSQL + WAL (PITR) a cada 1 hora para nuvem (S3/Backblaze/Drive).

## 2. Plano de Virada (Cutover) em 4 Semanas
1. **Semana 1 — Chão e Cadastro:** Etiquetar docas/endereços com código de barras + dígito verificador; sanear EAN, fator caixa/unidade e peso da Curva A.
2. **Semana 2 — Módulo Satélite (Expedição + Torre de Controle):** Subir importador de cargas/pedidos, conferência de volumes por bipe, impressão ZPL e trava de embarque na doca.
3. **Semana 3 — Piloto de Zona:** Inventário físico fechado em 1 corredor/zona de fracionado, carga de saldo inicial (`INVENTORY_LOSS -> endereços físicos`) e operação de picking + ressuprimento na zona piloto.
4. **Semana 4 — Expansão Total:** Inventário de virada no fim de semana, ativação de conferência cega NF-e 4.00 no recebimento e desligamento de planilhas paralelas.
