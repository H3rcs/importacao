/**
 * Contrato semântico do coletor (11_rbac_and_rf_auth.md §3):
 *  INFO            -> flash verde + 1 bipe
 *  WARNING         -> banner amarelo + botão CONFIRMAR
 *  BLOCKING_ERROR  -> tela vermelha, input travado até CIENTE
 */
export type Severity = 'INFO' | 'WARNING' | 'BLOCKING_ERROR';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public severity: Severity = 'BLOCKING_ERROR',
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const bad = (code: string, msg: string, details?: Record<string, unknown>) => new ApiError(400, code, msg, 'BLOCKING_ERROR', details);
export const forbidden = (msg = 'Seu crachá não tem permissão para esta ação.') => new ApiError(403, 'FORBIDDEN', msg);
export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what} não encontrado(a).`);
export const conflict = (code: string, msg: string, details?: Record<string, unknown>) => new ApiError(409, code, msg, 'BLOCKING_ERROR', details);

/** Converte erros do PostgreSQL (regras do motor) em respostas semânticas para o coletor. */
export function fromPg(err: any): ApiError | null {
  if (!err || typeof err.code !== 'string') return null;
  const msg: string = err.message ?? '';
  if (err.code === 'P0001') {
    if (/Saldo (livre )?insuficiente|Saldo inexistente|Reserva insuficiente/.test(msg)) return conflict('INSUFFICIENT_STOCK', msg);
    return conflict('ENGINE_RULE', msg);
  }
  if (err.code === '23514' && msg.startsWith('FSM_VIOLATION')) return conflict('FSM_VIOLATION', msg);
  if (err.code === '23514') return conflict('CONSTRAINT', msg);
  if (err.code === '40P01') return new ApiError(503, 'DEADLOCK_RETRY', 'Conflito momentâneo, tente de novo.', 'WARNING');
  return null;
}
