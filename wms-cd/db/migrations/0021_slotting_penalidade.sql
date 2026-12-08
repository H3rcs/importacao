-- Slotting por penalidade (conceito da equipe do CD): cada endereço dá uma penalidade ao produto conforme faixas
-- de visitas, peso e reposição; cada rua dá uma penalidade conforme o total de visitas e reposições (ruas congestionadas).
-- O objetivo é o CD com a menor penalidade possível; mover produto também custa (a troca só sai se o ganho pagar).
--
-- Faixas: valor <= x -> p_ate;  x < valor <= y -> p_entre;  valor > y -> p_acima.
-- escopo APANHA: VISITAS pela curva do endereço (A = mais perto da saída), PESO e REPOSICAO pela altura do nível.
-- escopo RUA: VISITAS e REPOSICAO somadas da rua inteira (chave '*').

CREATE TABLE IF NOT EXISTS slot_faixa (
  escopo   VARCHAR(10) NOT NULL CHECK (escopo IN ('APANHA', 'RUA')),
  criterio VARCHAR(12) NOT NULL CHECK (criterio IN ('VISITAS', 'PESO', 'REPOSICAO')),
  chave    VARCHAR(10) NOT NULL,
  x        NUMERIC(12,3) NOT NULL,
  y        NUMERIC(12,3) NOT NULL,
  p_ate    NUMERIC(8,2) NOT NULL,
  p_entre  NUMERIC(8,2) NOT NULL,
  p_acima  NUMERIC(8,2) NOT NULL,
  rotulo   TEXT,
  PRIMARY KEY (escopo, criterio, chave)
);

INSERT INTO slot_faixa (escopo, criterio, chave, x, y, p_ate, p_entre, p_acima, rotulo) VALUES
  -- endereço curva A (perto da saída): produto que sai pouco ali desperdiça o lugar
  ('APANHA', 'VISITAS',   'A',     5,    15,   100, 50, 0,   'Visitas/dia do produto num endereço curva A'),
  ('APANHA', 'VISITAS',   'B',     5,    15,   50,  0,  50,  'Visitas/dia do produto num endereço curva B'),
  ('APANHA', 'VISITAS',   'C',     5,    15,   0,   50, 100, 'Visitas/dia do produto num endereço curva C'),
  -- peso da caixa pela altura do nível
  ('APANHA', 'PESO',      'BAIXO', 10,   20,   0,   0,  0,   'Peso da caixa (kg) no nível baixo'),
  ('APANHA', 'PESO',      'MEIO',  10,   20,   0,   0,  0,   'Peso da caixa (kg) no nível do meio'),
  ('APANHA', 'PESO',      'ALTO',  10,   20,   0,   50, 100, 'Peso da caixa (kg) no nível alto'),
  -- reposições por dia pela altura do nível
  ('APANHA', 'REPOSICAO', 'BAIXO', 0.5,  2,    0,   25, 50,  'Reposições/dia no nível baixo'),
  ('APANHA', 'REPOSICAO', 'MEIO',  0.5,  2,    0,   50, 100, 'Reposições/dia no nível do meio'),
  ('APANHA', 'REPOSICAO', 'ALTO',  0.5,  2,    0,   50, 100, 'Reposições/dia no nível alto'),
  -- rua congestionada
  ('RUA',    'VISITAS',   '*',     800,  1500, 0,   25, 50,  'Visitas/dia somadas da rua'),
  ('RUA',    'REPOSICAO', '*',     30,   60,   0,   25, 50,  'Reposições/dia somadas da rua')
ON CONFLICT (escopo, criterio, chave) DO NOTHING;

INSERT INTO slot_param (chave, valor, grupo, rotulo, unidade) VALUES
  ('seg_por_ponto',    3,  'penalidade', 'Quanto vale 1 ponto de penalidade por dia, em segundos de trabalho', 's'),
  ('curva_a_pct',      20, 'penalidade', 'Endereços curva A: os mais perto da saída, até esta parte do depósito', '%'),
  ('curva_b_pct',      50, 'penalidade', 'Endereços curva B: até esta parte do depósito (o resto é C)', '%'),
  ('nivel_baixo_ate',  1,  'penalidade', 'Nível baixo vai até este nível', 'nível'),
  ('nivel_meio_ate',   3,  'penalidade', 'Nível do meio vai até este nível (acima é alto)', 'nível'),
  ('trocas_por_lote',  20, 'decisao',    'Trocas executadas por vez (o resto fica aprovado para o próximo lote)', 'trocas')
ON CONFLICT (chave) DO NOTHING;
