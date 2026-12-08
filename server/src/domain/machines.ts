// The server-side state machines. Tables and events are listed in docs/state-machines.md.

export const ACCOUNT_STATUS = Object.freeze({
  passwordPending: 'password_pending',
  usernamePending: 'username_pending',
  active: 'active',
  deleted: 'deleted',
} as const);
export type AccountStatus = (typeof ACCOUNT_STATUS)[keyof typeof ACCOUNT_STATUS];
export type AccountEvent = 'setup_completed' | 'username_set' | 'password_changed' | 'deleted';

const accountTransitions: Record<AccountStatus, Partial<Record<AccountEvent, AccountStatus>>> = {
  password_pending: { setup_completed: 'active', deleted: 'deleted' },
  username_pending: { username_set: 'active', deleted: 'deleted' },
  active: { password_changed: 'active', deleted: 'deleted' },
  deleted: {},
};

export const MEMBER_STATUS = Object.freeze({ active: 'active', left: 'left' } as const);
export type MemberStatus = (typeof MEMBER_STATUS)[keyof typeof MEMBER_STATUS];
export type MemberEvent = 'leave' | 'remove' | 'rejoin';

const memberTransitions: Record<MemberStatus, Partial<Record<MemberEvent, MemberStatus>>> = {
  active: { leave: 'left', remove: 'left' },
  left: { rejoin: 'active' },
};

export const PAYMENT_STATUS = Object.freeze({
  pending: 'pending',
  confirmed: 'confirmed',
  rejected: 'rejected',
} as const);
export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];
export type PaymentEvent = 'confirm' | 'reject';

const paymentTransitions: Record<PaymentStatus, Partial<Record<PaymentEvent, PaymentStatus>>> = {
  pending: { confirm: 'confirmed', reject: 'rejected' },
  confirmed: {},
  rejected: {},
};

// A payment's first status depends on who records it: the receiver can't be cheated by
// their own record, but the payer's claim has to wait for the receiver.
export const initialPaymentStatus = (recordedBy: 'payer' | 'receiver'): PaymentStatus =>
  recordedBy === 'receiver' ? 'confirmed' : 'pending';

export class TransitionError extends Error {}

function next<S extends string, E extends string>(
  table: Record<S, Partial<Record<E, S>>>,
  state: S,
  event: E,
): S {
  const target = table[state][event];
  if (!target) throw new TransitionError(`Cannot apply "${event}" in state "${state}".`);
  return target;
}

export const transitionAccount = (state: AccountStatus, event: AccountEvent) =>
  next(accountTransitions, state, event);
export const transitionMember = (state: MemberStatus, event: MemberEvent) =>
  next(memberTransitions, state, event);
export const transitionPayment = (state: PaymentStatus, event: PaymentEvent) =>
  next(paymentTransitions, state, event);
