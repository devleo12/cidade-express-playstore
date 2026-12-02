/**
 * Maquina de estados do pedido.
 *
 * AUDITORIA: as transicoes eram feitas com UPDATE direto, sem verificar o
 * estado anterior. Na pratica isso permitia, por exemplo:
 *   - a loja "aceitar" um pedido ja entregue, revertendo o status;
 *   - marcar como pronto um pedido que nunca foi pago;
 *   - reabrir um pedido cancelado.
 *
 * Aqui as transicoes validas ficam declaradas em um unico lugar, e cada
 * metodo do orderService aplica o guard antes do UPDATE.
 */

import type { OrderStatus } from './types';

/** De cada estado, para quais estados o pedido pode ir. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending:           ['paid', 'cancelled'],
  paid:              ['accepted_by_store', 'cancelled'],
  accepted_by_store: ['preparing', 'cancelled'],
  preparing:         ['ready', 'waiting_courier', 'cancelled'],
  ready:             ['waiting_courier', 'cancelled'],
  waiting_courier:   ['on_delivery', 'cancelled'],
  on_delivery:       ['picked_up', 'waiting_courier', 'cancelled'],
  picked_up:         ['delivered', 'cancelled'],
  delivered:         [],   // estado final
  cancelled:         [],   // estado final
} as const;

/** Estados a partir dos quais nada mais acontece. */
export const FINAL_STATUSES: readonly OrderStatus[] = ['delivered', 'cancelled'];

export function isFinalStatus(status: OrderStatus): boolean {
  return FINAL_STATUSES.includes(status);
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Estados a partir dos quais e possivel chegar em `to`. Usado nos guards de UPDATE. */
export function previousStatusesFor(to: OrderStatus): OrderStatus[] {
  return (Object.keys(ORDER_TRANSITIONS) as OrderStatus[])
    .filter((from) => canTransition(from, to));
}

export class InvalidTransitionError extends Error {
  constructor(public from: OrderStatus, public to: OrderStatus) {
    super(`Transicao invalida: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** Um pedido cancelado so pode ser cancelado antes de sair para entrega. */
export function canCancel(status: OrderStatus): boolean {
  return canTransition(status, 'cancelled');
}
