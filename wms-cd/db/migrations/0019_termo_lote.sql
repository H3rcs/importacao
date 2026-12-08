-- Termo da empresa: "liberar lote" (antes "liberar onda").
UPDATE autonomy_rules SET label = 'Liberar lote',
  description = 'Liberar a separação de uma carga que chegou do ERP, respeitando o limite de cargas em andamento no chão.'
 WHERE action_type = 'RELEASE_WAVE';
