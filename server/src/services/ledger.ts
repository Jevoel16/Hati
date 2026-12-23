import type { Ctx } from '../context.js';
import * as activity from '../data/activity.js';
import * as groups from '../data/groups.js';
import type { Member, Membership } from '../data/groups.js';
import * as ledger from '../data/ledger.js';
import type { ExpenseFilters, SettlementInput } from '../data/ledger.js';
import { isDuplicateKey, type User } from '../data/users.js';
import {
  initialPaymentStatus,
  transitionPayment,
  type PaymentEvent,
  type PaymentStatus,
} from '../domain/machines.js';
import type { Category } from '../domain/money.js';
import { formatMoney } from '../domain/money.js';
import {
  SplitError,
  splitByPercent,
  splitEqually,
  splitExact,
  type Share,
} from '../domain/split.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { requireGroup, requireMember } from './groups.js';

export type SplitInput =
  | { type: 'equal'; participants: string[] }
  | { type: 'exact'; shares: { userId: string; amountCentavos: number }[] }
  | { type: 'percent'; shares: { userId: string; percent: number }[] };

export type ExpensePayload = {
  description: string;
  amountCentavos: number;
  category: Category;
  spentOn: string;
  paidBy: string;
  split: SplitInput;
};

export type Page = { limit: number; offset: number };

function toBasisPoints(percent: number): number {
  const basisPoints = Math.round(percent * 100);
  if (Math.abs(percent * 100 - basisPoints) > 1e-6) {
    throw new SplitError('Percentages can have at most two decimals.');
  }
  return basisPoints;
}

// `memberIds` (oldest member first) fixes who gets the leftover centavos of an equal split, so
// saving an expense again never moves one to someone else.
function buildShares(amountCentavos: number, split: SplitInput, memberIds: string[]): Share[] {
  try {
    switch (split.type) {
      case 'equal':
        return splitEqually(
          amountCentavos,
          [...split.participants].sort((a, b) => memberIds.indexOf(a) - memberIds.indexOf(b)),
        );
      case 'exact':
        return splitExact(amountCentavos, split.shares);
      case 'percent':
        return splitByPercent(
          amountCentavos,
          split.shares.map((s) => ({ userId: s.userId, basisPoints: toBasisPoints(s.percent) })),
        );
    }
  } catch (error) {
    if (error instanceof SplitError) throw badRequest(error.message, { split: error.message });
    throw error;
  }
}

function requireActiveMembers(members: Member[], userIds: string[], field: string): void {
  const active = new Set(members.filter((m) => m.status === 'active').map((m) => m.userId));
  if (!userIds.every((id) => active.has(id))) {
    const message = 'Everyone in an expense must be a current member of the group.';
    throw badRequest(message, { [field]: message });
  }
}

// Someone who left settled up at zero and can no longer see the group, so nothing that
// involves them may change, or their balance would move without them knowing.
function requireNobodyLeft(members: Member[], userIds: string[], what: string): void {
  const left = members.filter((m) => m.status !== 'active' && userIds.includes(m.userId));
  if (left.length > 0) {
    throw conflict(`${left[0]!.name} has left the group, so this ${what} can no longer change.`);
  }
}

// Used for both create (no expenseId) and edit, so the two can never drift apart.
async function saveExpense(
  ctx: Ctx,
  user: User,
  groupId: string,
  payload: ExpensePayload,
  expenseId?: string,
): Promise<string> {
  const input = { ...payload, splitType: payload.split.type };

  return ctx.db.transaction(async (tx) => {
    await groups.lock(tx, groupId);
    const membership = await requireMember(tx, groupId, user.id);
    const { currency } = await requireGroup(tx, groupId);
    const members = await groups.listMembers(tx, groupId);
    const memberIds = members.map((m) => m.userId);
    const shares = buildShares(payload.amountCentavos, payload.split, memberIds);
    requireActiveMembers(members, [payload.paidBy], 'paidBy');
    requireActiveMembers(
      members,
      shares.map((s) => s.userId),
      'split',
    );

    let id = expenseId;
    if (id) {
      const existing = await ledger.findExpense(tx, groupId, id);
      if (!existing) throw notFound('Expense');
      requireOwnerOrAdmin(membership, user, [existing.createdBy, existing.paidBy]);
      const involved = [existing.paidBy, ...(await ledger.shareUserIds(tx, id))];
      requireNobodyLeft(members, involved, 'expense');
      await ledger.updateExpense(tx, id, input);
    } else {
      id = await ledger.insertExpense(tx, groupId, user.id, input);
    }
    await ledger.replaceShares(tx, id, shares);
    if (!(await ledger.sharesMatchAmount(tx, id))) {
      throw new Error(`Shares of expense ${id} do not add up to its amount.`);
    }
    await activity.record(tx, {
      groupId,
      actorId: user.id,
      action: expenseId ? 'expense_edited' : 'expense_added',
      summary: `${expenseId ? 'edited' : 'added'} "${payload.description}" for ${formatMoney(payload.amountCentavos, currency)}`,
    });
    return id;
  });
}

function requireOwnerOrAdmin(membership: Membership, user: User, ownerIds: string[]): void {
  if (membership.role !== 'admin' && !ownerIds.includes(user.id)) {
    throw forbidden('Only the people involved or a group admin can change this.');
  }
}

export const createExpense = (ctx: Ctx, user: User, groupId: string, payload: ExpensePayload) =>
  saveExpense(ctx, user, groupId, payload);

export const updateExpense = (
  ctx: Ctx,
  user: User,
  groupId: string,
  expenseId: string,
  payload: ExpensePayload,
) => saveExpense(ctx, user, groupId, payload, expenseId);

export async function deleteExpense(ctx: Ctx, user: User, groupId: string, expenseId: string) {
  await ctx.db.transaction(async (tx) => {
    await groups.lock(tx, groupId);
    const membership = await requireMember(tx, groupId, user.id);
    const { currency } = await requireGroup(tx, groupId);
    const expense = await ledger.findExpense(tx, groupId, expenseId);
    if (!expense) throw notFound('Expense');
    requireOwnerOrAdmin(membership, user, [expense.createdBy, expense.paidBy]);
    const involved = [expense.paidBy, ...(await ledger.shareUserIds(tx, expenseId))];
    requireNobodyLeft(await groups.listMembers(tx, groupId), involved, 'expense');
    await ledger.removeExpense(tx, expenseId);
    await activity.record(tx, {
      groupId,
      actorId: user.id,
      action: 'expense_deleted',
      summary: `deleted "${expense.description}" (${formatMoney(expense.amountCentavos, currency)})`,
    });
  });
}

// Asks for one row more than the page, to know whether another page exists.
async function paginate<T>(page: Page, load: (limit: number, offset: number) => Promise<T[]>) {
  const rows = await load(page.limit + 1, page.offset);
  const hasMore = rows.length > page.limit;
  return {
    items: rows.slice(0, page.limit),
    nextOffset: hasMore ? page.offset + page.limit : null,
  };
}

export async function listExpenses(
  ctx: Ctx,
  user: User,
  groupId: string,
  page: Page,
  filters: ExpenseFilters,
) {
  await requireMember(ctx.db, groupId, user.id);
  return paginate(page, (limit, offset) =>
    ledger.listExpenses(ctx.db, groupId, filters, limit, offset),
  );
}

export async function listSettlements(ctx: Ctx, user: User, groupId: string, page: Page) {
  await requireMember(ctx.db, groupId, user.id);
  return paginate(page, (limit, offset) => ledger.listSettlements(ctx.db, groupId, limit, offset));
}

export async function listActivity(ctx: Ctx, user: User, groupId: string, page: Page) {
  await requireMember(ctx.db, groupId, user.id);
  return paginate(page, (limit, offset) => activity.list(ctx.db, groupId, limit, offset));
}

export async function getSummary(ctx: Ctx, user: User, groupId: string) {
  await requireMember(ctx.db, groupId, user.id);
  const [byCategory, byMonth] = await Promise.all([
    ledger.totalsByCategory(ctx.db, groupId),
    ledger.totalsByMonth(ctx.db, groupId),
  ]);
  return { byCategory, byMonth };
}

// The receiver records what they got (confirmed). Anyone else records a claim that waits for
// the receiver, and a claim needs a reference number the receiver can look up. Cash has none,
// so only the receiver (or an admin for them) can record it.
function recordingSide(user: User, input: SettlementInput): 'payer' | 'receiver' {
  if (user.id === input.toUser) return 'receiver';
  if (user.id === input.fromUser && !input.referenceNo) {
    const message = 'Add the reference number. Cash is marked as paid by the person who got it.';
    throw badRequest(message, { referenceNo: message });
  }
  return input.referenceNo ? 'payer' : 'receiver';
}

export async function createSettlement(
  ctx: Ctx,
  user: User,
  groupId: string,
  input: SettlementInput,
): Promise<{ id: string; status: PaymentStatus }> {
  if (input.fromUser === input.toUser) {
    throw badRequest('Pick two different people.', { toUser: 'Pick two different people.' });
  }
  try {
    return await ctx.db.transaction(async (tx) => {
      await groups.lock(tx, groupId);
      const membership = await requireMember(tx, groupId, user.id);
      requireOwnerOrAdmin(membership, user, [input.fromUser, input.toUser]);
      const status = initialPaymentStatus(recordingSide(user, input));
      const { currency } = await requireGroup(tx, groupId);
      const members = await groups.listMembers(tx, groupId);
      const from = members.find((m) => m.userId === input.fromUser);
      const to = members.find((m) => m.userId === input.toUser);
      if (!from || !to) {
        const message = 'Both people must belong to the group.';
        throw badRequest(message, { toUser: message });
      }
      // They left at zero, so a new payment would move a balance they can no longer see.
      const left = [from, to].find((m) => m.status !== 'active');
      if (left) {
        throw conflict(`${left.name} has left the group, so no new payment can include them.`);
      }
      const id = await ledger.insertSettlement(tx, groupId, user.id, input, status);
      const amount = formatMoney(input.amountCentavos, currency);
      await activity.record(tx, {
        groupId,
        actorId: user.id,
        action: 'settlement_added',
        summary:
          status === 'pending'
            ? `sent a ${amount} payment from ${from.name} to ${to.name}, waiting for confirmation`
            : `recorded a ${amount} payment from ${from.name} to ${to.name}`,
      });
      return { id, status };
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const message = 'This reference number is already on another payment in this group.';
    throw badRequest(message, { referenceNo: message });
  }
}

// Only the receiver knows whether the money arrived. An admin steps in only once they've left.
export async function reviewSettlement(
  ctx: Ctx,
  user: User,
  groupId: string,
  settlementId: string,
  event: PaymentEvent,
) {
  await ctx.db.transaction(async (tx) => {
    await groups.lock(tx, groupId);
    const membership = await requireMember(tx, groupId, user.id);
    const { currency } = await requireGroup(tx, groupId);
    const settlement = await ledger.findSettlement(tx, groupId, settlementId);
    if (!settlement) throw notFound('Payment');
    const members = await groups.listMembers(tx, groupId);
    const receiver = members.find((m) => m.userId === settlement.toUser);
    const receiverLeft = receiver?.status !== 'active';
    if (user.id !== settlement.toUser && !(membership.role === 'admin' && receiverLeft)) {
      throw forbidden('Only the person who received this payment can confirm it.');
    }
    if (settlement.status !== 'pending') {
      throw conflict(`This payment was already ${settlement.status}.`);
    }
    await ledger.setSettlementStatus(tx, settlementId, transitionPayment(settlement.status, event));
    const payer = members.find((m) => m.userId === settlement.fromUser)?.name ?? 'someone';
    const amount = formatMoney(settlement.amountCentavos, currency);
    await activity.record(tx, {
      groupId,
      actorId: user.id,
      action: event === 'confirm' ? 'settlement_confirmed' : 'settlement_rejected',
      summary: `${event === 'confirm' ? 'confirmed' : 'rejected'} ${payer}'s ${amount} payment`,
    });
  });
}

export async function deleteSettlement(
  ctx: Ctx,
  user: User,
  groupId: string,
  settlementId: string,
) {
  await ctx.db.transaction(async (tx) => {
    await groups.lock(tx, groupId);
    const membership = await requireMember(tx, groupId, user.id);
    const { currency } = await requireGroup(tx, groupId);
    const settlement = await ledger.findSettlement(tx, groupId, settlementId);
    if (!settlement) throw notFound('Payment');
    requireOwnerOrAdmin(membership, user, [settlement.createdBy]);
    const involved = [settlement.fromUser, settlement.toUser];
    requireNobodyLeft(await groups.listMembers(tx, groupId), involved, 'payment');
    await ledger.removeSettlement(tx, settlementId);
    await activity.record(tx, {
      groupId,
      actorId: user.id,
      action: 'settlement_deleted',
      summary: `deleted a ${formatMoney(settlement.amountCentavos, currency)} payment`,
    });
  });
}
