import { randomUUID } from 'node:crypto';
import type { Queryable } from '../db.js';
import type { MemberStatus } from '../domain/machines.js';
import type { Currency } from '../domain/money.js';

export type Role = 'admin' | 'member';
export type Group = {
  id: string;
  name: string;
  inviteCode: string;
  currency: Currency;
};
export type Membership = { role: Role; status: MemberStatus };
export type Member = {
  userId: string;
  name: string;
  role: Role;
  status: MemberStatus;
  // Whether they saved a payment QR; the QR itself is only sent with an amount.
  hasPaymentQr: boolean;
};
export type GroupListItem = {
  id: string;
  name: string;
  role: Role;
  currency: Currency;
  memberCount: number;
  netCentavos: number;
};

// GROUPS is a reserved word in TiDB, so the table name is always quoted.
const GROUPS = '`groups`';
const GROUP_SELECT = `SELECT g.id, g.name, g.invite_code AS inviteCode, g.currency
  FROM ${GROUPS} g`;

export async function insert(
  q: Queryable,
  input: { name: string; currency: Currency; inviteCode: string; createdBy: string },
): Promise<string> {
  const id = randomUUID();
  await q.query(
    `INSERT INTO ${GROUPS} (id, name, currency, invite_code, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [id, input.name, input.currency, input.inviteCode, input.createdBy],
  );
  return id;
}

export async function findById(q: Queryable, id: string): Promise<Group | undefined> {
  return (await q.query<Group>(`${GROUP_SELECT} WHERE g.id = ?`, [id]))[0];
}

export async function findByInviteCode(q: Queryable, code: string): Promise<Group | undefined> {
  return (await q.query<Group>(`${GROUP_SELECT} WHERE g.invite_code = ?`, [code]))[0];
}

export async function listForUser(q: Queryable, userId: string): Promise<GroupListItem[]> {
  return q.query<GroupListItem>(
    `SELECT g.id, g.name, m.role, g.currency,
       (SELECT COUNT(*) FROM group_members x
         WHERE x.group_id = g.id AND x.status = 'active') AS memberCount,
       (
         COALESCE((SELECT SUM(e.amount_centavos) FROM expenses e
                    WHERE e.group_id = g.id AND e.paid_by = ?), 0)
         - COALESCE((SELECT SUM(s.share_centavos) FROM expense_shares s
                      JOIN expenses e ON e.id = s.expense_id
                      WHERE e.group_id = g.id AND s.user_id = ?), 0)
         + COALESCE((SELECT SUM(t.amount_centavos) FROM settlements t
                      WHERE t.group_id = g.id AND t.from_user = ? AND t.status = 'confirmed'), 0)
         - COALESCE((SELECT SUM(t.amount_centavos) FROM settlements t
                      WHERE t.group_id = g.id AND t.to_user = ? AND t.status = 'confirmed'), 0)
       ) AS netCentavos
     FROM ${GROUPS} g
     JOIN group_members m ON m.group_id = g.id AND m.user_id = ? AND m.status = 'active'
     ORDER BY g.created_at DESC
     LIMIT 100`,
    [userId, userId, userId, userId, userId],
  );
}

// Every group someone is still in, without the paging or balances listForUser adds.
export async function activeMemberships(
  q: Queryable,
  userId: string,
): Promise<{ groupId: string; name: string }[]> {
  return q.query(
    `SELECT g.id AS groupId, g.name FROM ${GROUPS} g
     JOIN group_members m ON m.group_id = g.id AND m.user_id = ? AND m.status = 'active'`,
    [userId],
  );
}

export async function rename(q: Queryable, id: string, name: string): Promise<void> {
  await q.query(`UPDATE ${GROUPS} SET name = ? WHERE id = ?`, [name, id]);
}

export async function setCurrency(q: Queryable, id: string, currency: Currency): Promise<void> {
  await q.query(`UPDATE ${GROUPS} SET currency = ? WHERE id = ?`, [currency, id]);
}

// Every write in a group takes this lock first, so its checks (balances, admins, a payment's
// status) can't be passed by two requests at once.
export async function lock(q: Queryable, groupId: string): Promise<void> {
  await q.query(`SELECT id FROM ${GROUPS} WHERE id = ? FOR UPDATE`, [groupId]);
}

export async function setInviteCode(q: Queryable, id: string, code: string): Promise<void> {
  await q.query(`UPDATE ${GROUPS} SET invite_code = ? WHERE id = ?`, [code, id]);
}

export async function remove(q: Queryable, id: string): Promise<void> {
  await q.query(`DELETE FROM ${GROUPS} WHERE id = ?`, [id]);
}

export async function findMembership(
  q: Queryable,
  groupId: string,
  userId: string,
): Promise<Membership | undefined> {
  const rows = await q.query<Membership>(
    'SELECT role, status FROM group_members WHERE group_id = ? AND user_id = ?',
    [groupId, userId],
  );
  return rows[0];
}

export async function listMembers(q: Queryable, groupId: string): Promise<Member[]> {
  const rows = await q.query<Omit<Member, 'hasPaymentQr'> & { hasPaymentQr: number }>(
    `SELECT m.user_id AS userId, u.name, m.role, m.status,
            EXISTS (SELECT 1 FROM payment_qrs p WHERE p.user_id = m.user_id) AS hasPaymentQr
     FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ?
     ORDER BY m.joined_at, u.name`,
    [groupId],
  );
  // TiDB returns the boolean as 0 or 1.
  return rows.map((row) => ({ ...row, hasPaymentQr: Boolean(row.hasPaymentQr) }));
}

export async function addMember(
  q: Queryable,
  groupId: string,
  userId: string,
  role: Role,
): Promise<void> {
  await q.query(
    `INSERT INTO group_members (group_id, user_id, role, joined_at)
     VALUES (?, ?, ?, UTC_TIMESTAMP(3))`,
    [groupId, userId, role],
  );
}

export async function updateMember(
  q: Queryable,
  groupId: string,
  userId: string,
  changes: Membership,
): Promise<void> {
  await q.query(
    'UPDATE group_members SET role = ?, status = ? WHERE group_id = ? AND user_id = ?',
    [changes.role, changes.status, groupId, userId],
  );
}
