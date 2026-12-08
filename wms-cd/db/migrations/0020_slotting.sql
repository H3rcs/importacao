-- Slotting autônomo (engine de endereçamento): parâmetros, fontes de demanda plugáveis, planos e trocas.
-- A engine roda com o que o WMS já tem (apanhas, tamanhos, linhas de pedido); quando chegarem os dados do ERP
-- (histórico de expedição, promoções), eles entram nas tabelas slot_demanda e slot_promocao sem mudar o código.

ALTER TABLE locations ADD COLUMN IF NOT EXISTS pick_size VARCHAR(40);   -- tipo da apanha no ERP (ex.: "2 CX", "MEIO", "INTEIRO")

-- Parâmetros ajustáveis na Torre (valores de partida; nenhum foi calibrado ainda)
CREATE TABLE IF NOT EXISTS slot_param (
  chave      VARCHAR(40) PRIMARY KEY,
  valor      NUMERIC(14,4) NOT NULL,
  grupo      VARCHAR(30) NOT NULL,
  rotulo     VARCHAR(120) NOT NULL,
  unidade    VARCHAR(20) NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO slot_param (chave, valor, grupo, rotulo, unidade) VALUES
  ('vel_caminhada',        1.0,  'tempo',     'Velocidade de caminhada do separador', 'm/s'),
  ('t_visita_fixo',        12,   'tempo',     'Tempo fixo por visita (pegar, ler, conferir)', 's'),
  ('t_reposicao',          240,  'tempo',     'Tempo de uma reposição do pulmão para a apanha', 's'),
  ('t_troca',              600,  'tempo',     'Tempo de executar uma troca de endereço', 's'),
  ('horizonte_dias',       30,   'decisao',   'Dias em que o ganho de uma troca é contado', 'dias'),
  ('fator_troca_recente',  0.5,  'decisao',   'Penalidade extra por troca do mesmo produto nos últimos 90 dias', 'x'),
  ('max_trocas',           100,  'decisao',   'Máximo de trocas propostas por rodada', 'trocas'),
  ('cobertura_min',        1.5,  'apanha',    'Cobertura mínima da apanha (abaixo disso, aumentar)', 'dias'),
  ('cobertura_max',        10,   'apanha',    'Cobertura máxima da apanha (acima disso, diminuir)', 'dias'),
  ('cx_fechada_share',     0.6,  'apanha',    'Parte do volume vendido em caixa fechada para abrir apanha de caixa', 'fração'),
  ('cx_fechada_visitas',   20,   'apanha',    'Visitas por dia em caixa fechada para abrir apanha de caixa', 'visitas'),
  ('rotativo_pico',        3,    'apanha',    'Pico de visitas (x a média) para abrir endereço rotativo', 'x'),
  ('rotativo_reserva',     2,    'apanha',    'Reserva de vendas (x a capacidade) para abrir endereço rotativo', 'x'),
  ('peso_pesado_kg',       15,   'ergonomia', 'Peso da caixa a partir do qual o produto é pesado', 'kg'),
  ('pen_pesado_alto',      20,   'ergonomia', 'Penalidade por visita de produto pesado fora da zona de ouro', 's'),
  ('pen_modulo_80',        60,   'ergonomia', 'Penalidade diária por módulo acima de 80% do peso máximo', 's'),
  ('pen_montagem',         4,    'montagem',  'Penalidade por visita de produto pesado no fim da rota', 's'),
  ('dias_demanda',         90,   'demanda',   'Janela do histórico de demanda', 'dias')
ON CONFLICT (chave) DO NOTHING;

-- Demanda diária por produto. Fonte 'ERP' (histórico de expedição importado) tem prioridade sobre 'WMS'
-- (linhas de pedido do próprio WMS). Sem nada aqui, a engine conta direto as linhas de pedido.
CREATE TABLE IF NOT EXISTS slot_demanda (
  product_id   UUID NOT NULL REFERENCES products(id),
  dia          DATE NOT NULL,
  linhas       INTEGER NOT NULL DEFAULT 0,      -- visitas (linhas de pedido)
  unidades     NUMERIC(14,4) NOT NULL DEFAULT 0,
  linhas_cx    INTEGER NOT NULL DEFAULT 0,      -- linhas atendidas em caixa fechada
  fonte        VARCHAR(10) NOT NULL DEFAULT 'ERP',
  PRIMARY KEY (product_id, dia, fonte)
);

-- Promoções (calendário comercial)
CREATE TABLE IF NOT EXISTS slot_promocao (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products(id),
  inicio      DATE NOT NULL,
  fim         DATE NOT NULL,
  fator       NUMERIC(6,2) NOT NULL DEFAULT 2,  -- quantas vezes a demanda normal
  descricao   VARCHAR(120)
);

-- Produtos que o coordenador mandou não mexer
CREATE TABLE IF NOT EXISTS slot_bloqueio (
  product_id  UUID PRIMARY KEY REFERENCES products(id),
  motivo      VARCHAR(200),
  user_id     UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cada rodada da engine
CREATE TABLE IF NOT EXISTS slot_rodada (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  criada_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  fonte       VARCHAR(20) NOT NULL,             -- de onde veio a demanda: ERP, WMS
  parametros  JSONB NOT NULL,
  resumo      JSONB NOT NULL
);

-- Propostas: trocas de endereço e decisões de apanha (tamanho, caixa fechada, rotativo)
CREATE TABLE IF NOT EXISTS slot_proposta (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rodada_id      UUID NOT NULL REFERENCES slot_rodada(id) ON DELETE CASCADE,
  ordem          INTEGER NOT NULL,
  tipo           VARCHAR(20) NOT NULL CHECK (tipo IN ('TROCA','AUMENTAR','DIMINUIR','CAIXA_FECHADA','ROTATIVO')),
  product_id     UUID NOT NULL REFERENCES products(id),
  de_location_id UUID REFERENCES locations(id),
  para_location_id UUID REFERENCES locations(id),
  par_product_id UUID REFERENCES products(id),  -- quem sai do endereço de destino numa troca
  ganho_s_dia    NUMERIC(12,2) NOT NULL DEFAULT 0,
  custo_s        NUMERIC(12,2) NOT NULL DEFAULT 0,
  payback_dias   NUMERIC(8,2),
  motivo         TEXT NOT NULL,
  status         VARCHAR(12) NOT NULL DEFAULT 'PROPOSTA' CHECK (status IN ('PROPOSTA','APROVADA','ADIADA','BLOQUEADA','FEITA')),
  decidido_por   UUID,
  decidido_em    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_slot_proposta_rodada ON slot_proposta (rodada_id, ordem);
CREATE INDEX IF NOT EXISTS idx_slot_proposta_produto ON slot_proposta (product_id, status);
