/**
 * Status do entregador.
 *
 * Sao DUAS dimensoes independentes, antes espremidas numa coluna so:
 *
 *   aprovacao      — o entregador passou pela analise do admin?
 *   disponibilidade — ele esta aceitando entregas agora?
 *
 * Na versao anterior, ficar online sobrescrevia o estado de aprovacao, e
 * um entregador bloqueado voltava a receber entregas so por ficar online.
 * Ver migration 20250124000000_courier_status_split.sql.
 */

/** Analise cadastral — so o admin altera. */
export type CourierApprovalStatus = 'pendente' | 'aprovado' | 'bloqueado';

/** Estado operacional — o proprio entregador e o fluxo de entrega alteram. */
export type CourierAvailabilityStatus = 'offline' | 'online' | 'busy';

/** @deprecated Use CourierApprovalStatus ou CourierAvailabilityStatus. */
export type CourierStatus = CourierApprovalStatus | CourierAvailabilityStatus;

export const COURIER_APPROVAL_LABELS: Record<CourierApprovalStatus, string> = {
  pendente:  'Aguardando aprovação',
  aprovado:  'Aprovado',
  bloqueado: 'Bloqueado',
};

export const COURIER_APPROVAL_COLORS: Record<CourierApprovalStatus, string> = {
  pendente:  'bg-warning/50 text-warning',
  aprovado:  'bg-success/50 text-success',
  bloqueado: 'bg-destructive/50 text-destructive',
};

export const COURIER_AVAILABILITY_LABELS: Record<CourierAvailabilityStatus, string> = {
  offline: 'Offline',
  online:  'Online',
  busy:    'Em entrega',
};

export const COURIER_AVAILABILITY_COLORS: Record<CourierAvailabilityStatus, string> = {
  offline: 'bg-muted text-muted-foreground',
  online:  'bg-success text-success-foreground',
  busy:    'bg-warning text-warning-foreground',
};

/** Pode aceitar entregas? Exige aprovacao E estar online. */
export function canAcceptDeliveries(courier: {
  approval_status?: string | null;
  availability_status?: string | null;
}): boolean {
  return courier.approval_status === 'aprovado'
      && courier.availability_status === 'online';
}

/** @deprecated Mapas antigos, mantidos para telas ainda nao migradas. */
export const COURIER_STATUS_LABELS: Record<string, string> = {
  ...COURIER_AVAILABILITY_LABELS,
  ...COURIER_APPROVAL_LABELS,
};

/** @deprecated */
export const COURIER_STATUS_COLORS: Record<string, string> = {
  ...COURIER_AVAILABILITY_COLORS,
  ...COURIER_APPROVAL_COLORS,
};
