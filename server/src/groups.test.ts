import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { APP_URL, skip, startTestApp, type Client } from './testing.js';

type Person = { client: Client; id: string };

describe('groups, expenses and live updates', { skip }, () => {
  let app: Awaited<ReturnType<typeof startTestApp>>;
  let ana: Person, ben: Person, cara: Person, dan: Person;
  let groupId: string;
  let inviteCode: string;
  let firstExpenseId: string;

  const group = (path = '') => `/api/groups/${groupId}${path}`;
  const netOf = async (person: Person) => {
    const { balances } = (await ana.client.get(group('/balances'))).body;
    return balances.find((b: { userId: string }) => b.userId === person.id).netCentavos;
  };
  const expense = (overrides: object = {}) => ({
    description: 'Lunch',
    amountCentavos: 1000,
    category: 'food',
    spentOn: '2026-11-01',
    paidBy: ana.id,
    split: { type: 'equal', participants: [ana.id, ben.id, cara.id] },
    ...overrides,
  });

  before(async () => {
    app = await startTestApp();
    [ana, ben, cara, dan] = (await Promise.all(
      ['ana', 'ben', 'cara', 'dan'].map((name) => app.signUp(`${name}@example.com`)),
    )) as [Person, Person, Person, Person];
  });
  after(() => app.stop());

  it('creates a group with its creator as admin', async () => {
    const created = await ana.client.post('/api/groups', { name: 'Unit 3B' });
    assert.equal(created.status, 201);
    groupId = created.body.id;

    const detail = (await ana.client.get(group())).body;
    inviteCode = detail.inviteCode;
    assert.equal(detail.role, 'admin');
    assert.equal(detail.members.length, 1);

    const [listed] = (await ana.client.get('/api/groups')).body.groups;
    assert.deepEqual(
      { name: listed.name, memberCount: listed.memberCount, netCentavos: listed.netCentavos },
      { name: 'Unit 3B', memberCount: 1, netCentavos: 0 },
    );
  });

  it('lets people join with the invite code, in any letter case', async () => {
    const preview = await ben.client.get(`/api/invites/${inviteCode.toLowerCase()}`);
    assert.equal(preview.body.name, 'Unit 3B');
    assert.equal((await ben.client.post(`/api/invites/${inviteCode}/join`)).status, 200);
    assert.equal((await cara.client.post(`/api/invites/${inviteCode}/join`)).status, 200);
    assert.equal((await ana.client.get(group())).body.members.length, 3);
  });

  it('hides the group from people who are not members', async () => {
    assert.equal((await dan.client.get(group())).status, 404);
    assert.equal((await dan.client.get(group('/balances'))).status, 404);
    assert.equal((await dan.client.get(group('/expenses'))).status, 404);
    assert.equal((await dan.client.post(group('/expenses'), expense())).status, 404);
    assert.equal((await app.client().get(group())).status, 401);
  });

  it('keeps admin actions for admins', async () => {
    const rename = await ben.client.request('PATCH', group(), { name: 'Hacked' });
    const promote = await ben.client.request('PATCH', group(`/members/${ben.id}`), {
      role: 'admin',
    });
    const remove = await ben.client.request('DELETE', group(`/members/${cara.id}`));
    const destroy = await ben.client.request('DELETE', group());
    assert.deepEqual(
      [rename.status, promote.status, remove.status, destroy.status],
      [403, 403, 403, 403],
    );
  });

  it('splits an expense equally and updates everyone’s balance', async () => {
    const created = await ana.client.post(group('/expenses'), expense());
    assert.equal(created.status, 201);
    firstExpenseId = created.body.id;

    assert.deepEqual([await netOf(ana), await netOf(ben), await netOf(cara)], [666, -333, -333]);
    const { payments } = (await ana.client.get(group('/balances'))).body;
    assert.equal(payments.length, 2);
    assert.ok(payments.every((p: { toUser: string }) => p.toUser === ana.id));
  });

  it('rejects expenses that break the rules', async () => {
    const badSum = await ana.client.post(
      group('/expenses'),
      expense({ split: { type: 'exact', shares: [{ userId: ana.id, amountCentavos: 999 }] } }),
    );
    assert.equal(badSum.status, 400);
    assert.ok(badSum.body.error.fields.split);

    const outsider = await ana.client.post(
      group('/expenses'),
      expense({ split: { type: 'equal', participants: [ana.id, dan.id] } }),
    );
    assert.equal(outsider.status, 400);

    const zero = await ana.client.post(group('/expenses'), expense({ amountCentavos: 0 }));
    assert.equal(zero.status, 400);
    assert.equal(await netOf(ana), 666);
  });

  it('keeps the leftover centavo with the same person, whatever order the split is sent in', async () => {
    const sharesAfter = async (participants: string[]) => {
      const split = { type: 'equal', participants };
      const path = group(`/expenses/${firstExpenseId}`);
      assert.equal((await ana.client.request('PUT', path, expense({ split }))).status, 204);
      return [await netOf(ana), await netOf(ben), await netOf(cara)];
    };
    assert.deepEqual(await sharesAfter([cara.id, ben.id, ana.id]), [666, -333, -333]);
    assert.deepEqual(await sharesAfter([ben.id, cara.id, ana.id]), [666, -333, -333]);
  });

  it('refuses an expense or payment dated in the future', async () => {
    const future = '2999-01-01';
    const spent = await ana.client.post(group('/expenses'), expense({ spentOn: future }));
    assert.equal(spent.status, 400);
    assert.ok(spent.body.error.fields.spentOn);
    const paid = await ana.client.post(group('/settlements'), {
      fromUser: ben.id,
      toUser: ana.id,
      amountCentavos: 100,
      settledOn: future,
      referenceNo: null,
    });
    assert.equal(paid.status, 400);
    assert.ok(paid.body.error.fields.settledOn);
  });

  it('splits by percentage', async () => {
    const created = await ben.client.post(
      group('/expenses'),
      expense({
        description: 'Groceries',
        amountCentavos: 2000,
        paidBy: ben.id,
        split: {
          type: 'percent',
          shares: [
            { userId: ana.id, percent: 50 },
            { userId: ben.id, percent: 25 },
            { userId: cara.id, percent: 25 },
          ],
        },
      }),
    );
    assert.equal(created.status, 201);
    assert.deepEqual([await netOf(ana), await netOf(ben), await netOf(cara)], [-334, 1167, -833]);
  });

  it('only the people involved or an admin can change an expense', async () => {
    const byOutsider = await cara.client.request('DELETE', group(`/expenses/${firstExpenseId}`));
    assert.equal(byOutsider.status, 403);

    const edited = await ana.client.request(
      'PUT',
      group(`/expenses/${firstExpenseId}`),
      expense({ amountCentavos: 1200 }),
    );
    assert.equal(edited.status, 204);
    assert.deepEqual([await netOf(ana), await netOf(ben), await netOf(cara)], [-200, 1100, -900]);
  });

  it('reads back an expense, edits it, and deleting it undoes its balance', async () => {
    const before = [await netOf(ana), await netOf(ben), await netOf(cara)];
    const find = async (id: string) => {
      const { items } = (await ana.client.get(group('/expenses'))).body;
      return items.find((e: { id: string }) => e.id === id);
    };

    const created = await cara.client.post(
      group('/expenses'),
      expense({ description: 'Water', amountCentavos: 900, paidBy: cara.id }),
    );
    assert.equal(created.status, 201);
    const id = created.body.id;
    const read = await find(id);
    assert.deepEqual(
      { description: read.description, amountCentavos: read.amountCentavos, paidBy: read.paidBy },
      { description: 'Water', amountCentavos: 900, paidBy: cara.id },
    );
    assert.deepEqual(
      [await netOf(ana), await netOf(ben), await netOf(cara)],
      [before[0] - 300, before[1] - 300, before[2] + 600],
    );

    const edited = await cara.client.request(
      'PUT',
      group(`/expenses/${id}`),
      expense({ description: 'Water refill', amountCentavos: 600, paidBy: cara.id }),
    );
    assert.equal(edited.status, 204);
    assert.equal((await find(id)).description, 'Water refill');
    assert.equal(await netOf(cara), before[2] + 400);

    assert.equal((await cara.client.request('DELETE', group(`/expenses/${id}`))).status, 204);
    assert.equal(await find(id), undefined);
    assert.deepEqual([await netOf(ana), await netOf(ben), await netOf(cara)], before);
  });

  it('a payer’s transfer counts only once the receiver confirms it', async () => {
    const payment = {
      fromUser: ana.id,
      toUser: ben.id,
      amountCentavos: 200,
      settledOn: '2026-11-02',
      referenceNo: '1234 567 890123',
    };
    const settlements = group('/settlements');
    assert.equal((await cara.client.post(settlements, payment)).status, 403);

    // Cash has no reference number, so the payer can't record it on their own.
    const noReference = await ana.client.post(settlements, { ...payment, referenceNo: null });
    assert.equal(noReference.status, 400);
    assert.ok(noReference.body.error.fields.referenceNo);

    const created = await ana.client.post(settlements, payment);
    assert.equal(created.status, 201);
    assert.equal(created.body.status, 'pending');
    assert.equal(await netOf(ana), -200);
    const { pending } = (await ana.client.get(group('/balances'))).body;
    assert.deepEqual(pending, [
      { id: created.body.id, fromUser: ana.id, toUser: ben.id, amountCentavos: 200 },
    ]);

    const reused = await ana.client.post(settlements, { ...payment, referenceNo: '1234567890123' });
    assert.equal(reused.status, 400);

    const review = (person: Person, event: string) =>
      person.client.post(group(`/settlements/${created.body.id}/${event}`));
    assert.equal((await review(ana, 'confirm')).status, 403);
    assert.equal((await review(cara, 'confirm')).status, 403);
    assert.equal((await review(ben, 'confirm')).status, 204);
    assert.equal(await netOf(ana), 0);
    assert.equal(await netOf(ben), 900);
    assert.equal((await review(ben, 'reject')).status, 409);

    const toSelf = await ana.client.post(settlements, { ...payment, toUser: ana.id });
    assert.equal(toSelf.status, 400);
  });

  it('a rejected payment never counts', async () => {
    const created = await cara.client.post(group('/settlements'), {
      fromUser: cara.id,
      toUser: ben.id,
      amountCentavos: 100,
      settledOn: '2026-11-02',
      referenceNo: 'MAYA00112233',
    });
    assert.equal(created.body.status, 'pending');
    const rejected = await ben.client.post(group(`/settlements/${created.body.id}/reject`));
    assert.equal(rejected.status, 204);
    assert.equal(await netOf(cara), -900);
    const { items } = (await ben.client.get(group('/settlements'))).body;
    assert.equal(items.find((s: { id: string }) => s.id === created.body.id).status, 'rejected');
  });

  it('the receiver marks cash as paid straight away', async () => {
    const created = await ben.client.post(group('/settlements'), {
      fromUser: cara.id,
      toUser: ben.id,
      amountCentavos: 100,
      settledOn: '2026-11-03',
      referenceNo: null,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.status, 'confirmed');
    assert.equal(await netOf(cara), -800);
  });

  it('paginates lists and caps the page size', async () => {
    const page = (await ana.client.get(group('/expenses?limit=1'))).body;
    assert.equal(page.items.length, 1);
    assert.equal(page.nextOffset, 1);
    assert.equal(page.items[0].shares.length, 3);
    assert.equal((await ana.client.get(group('/expenses?limit=500'))).status, 400);

    const activity = (await ana.client.get(group('/activity'))).body;
    assert.ok(activity.items.some((a: { action: string }) => a.action === 'settlement_added'));

    const summary = (await ana.client.get(group('/summary'))).body;
    assert.deepEqual(summary.byCategory, [{ category: 'food', totalCentavos: 3200 }]);
  });

  it('pushes a "changed" message to members over the WebSocket', async () => {
    const socket = new WebSocket(`${app.baseUrl.replace('http', 'ws')}/api/ws`, {
      headers: { cookie: ana.client.cookieHeader(), origin: APP_URL },
    });
    const messages: { type: string; action?: string }[] = [];
    const next = (type: string) =>
      new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`No "${type}" message`)), 8000);
        socket.on('message', (data) => {
          const message = JSON.parse(String(data));
          messages.push(message);
          if (message.type === type) {
            clearTimeout(timeout);
            resolve();
          }
        });
      });
    try {
      await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
      const subscribed = next('subscribed');
      socket.send(JSON.stringify({ type: 'subscribe', groupId }));
      await subscribed;

      const changed = next('changed');
      await ben.client.post(
        group('/expenses'),
        expense({
          description: 'Snacks',
          paidBy: ben.id,
          split: { type: 'equal', participants: [ben.id, cara.id] },
        }),
      );
      await changed;
      assert.equal(messages.at(-1)?.action, 'expense_added');
    } finally {
      socket.terminate();
    }
  });

  it('refuses a WebSocket without a session or from another site', async () => {
    const attempt = (headers: Record<string, string>) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(`${app.baseUrl.replace('http', 'ws')}/api/ws`, { headers });
        socket.once('open', () => resolve('open')).once('error', (error) => resolve(error.message));
      });
    assert.match(await attempt({ origin: APP_URL }), /401/);
    assert.match(
      await attempt({ cookie: ana.client.cookieHeader(), origin: 'https://evil.example' }),
      /403/,
    );
  });

  it('makes people settle up before they leave, then lets them rejoin', async () => {
    const owing = await cara.client.request('DELETE', group(`/members/${cara.id}`));
    assert.equal(owing.status, 409);

    assert.equal((await ana.client.request('DELETE', group(`/members/${ana.id}`))).status, 409);
    await ana.client.request('PATCH', group(`/members/${ben.id}`), { role: 'admin' });
    assert.equal((await ana.client.request('DELETE', group(`/members/${ana.id}`))).status, 204);
    assert.equal((await ana.client.get(group())).status, 404);

    assert.equal((await ana.client.post(`/api/invites/${inviteCode}/join`)).status, 200);
    assert.equal((await ana.client.get(group())).body.role, 'member');
  });

  it('changes the invite code when an admin removes someone, so they stay out', async () => {
    const { inviteCode: before } = (await ben.client.get(group())).body;
    await dan.client.post(`/api/invites/${before}/join`);
    const removed = await ben.client.request('DELETE', group(`/members/${dan.id}`));
    assert.equal(removed.status, 204);
    assert.equal((await dan.client.post(`/api/invites/${before}/join`)).status, 404);
    assert.notEqual((await ben.client.get(group())).body.inviteCode, before);
  });

  it('lets an admin delete the group', async () => {
    assert.equal((await ana.client.request('DELETE', group())).status, 403);
    assert.equal((await ben.client.request('DELETE', group())).status, 204);
    assert.equal((await ben.client.get(group())).status, 404);
  });
});

describe('entries of someone who left', { skip }, () => {
  it('cannot change, so the balance they left at stays zero', async () => {
    const app = await startTestApp();
    try {
      const [ana, ben] = await Promise.all(
        ['ana', 'ben'].map((name) => app.signUp(`${name}@example.com`)),
      );
      const groupId = (await ana!.client.post('/api/groups', { name: 'Trip' })).body.id;
      const group = (path = '') => `/api/groups/${groupId}${path}`;
      const { inviteCode } = (await ana!.client.get(group())).body;
      await ben!.client.post(`/api/invites/${inviteCode}/join`);

      const lunch = {
        description: 'Lunch',
        amountCentavos: 1000,
        category: 'food',
        spentOn: '2026-11-01',
        paidBy: ana!.id,
        split: { type: 'equal', participants: [ana!.id, ben!.id] },
      };
      const expenseId = (await ana!.client.post(group('/expenses'), lunch)).body.id;
      const paymentId = (
        await ana!.client.post(group('/settlements'), {
          fromUser: ben!.id,
          toUser: ana!.id,
          amountCentavos: 500,
          settledOn: '2026-11-02',
          referenceNo: null,
        })
      ).body.id;
      assert.equal((await ben!.client.request('DELETE', group(`/members/${ben!.id}`))).status, 204);

      const edit = await ana!.client.request('PUT', group(`/expenses/${expenseId}`), {
        ...lunch,
        split: { type: 'equal', participants: [ana!.id] },
      });
      assert.equal(edit.status, 409);
      const removeExpense = await ana!.client.request('DELETE', group(`/expenses/${expenseId}`));
      assert.equal(removeExpense.status, 409);
      const removePayment = await ana!.client.request('DELETE', group(`/settlements/${paymentId}`));
      assert.equal(removePayment.status, 409);
      const newPayment = await ana!.client.request('POST', group('/settlements'), {
        fromUser: ben!.id,
        toUser: ana!.id,
        amountCentavos: 300,
        settledOn: '2026-11-03',
        referenceNo: null,
      });
      assert.equal(newPayment.status, 409);

      const { balances } = (await ana!.client.get(group('/balances'))).body;
      const benNet = balances.find((b: { userId: string }) => b.userId === ben!.id).netCentavos;
      assert.equal(benNet, 0);

      // An expense among the people still here can change as before.
      const coffee = {
        ...lunch,
        description: 'Coffee',
        split: { type: 'equal', participants: [ana!.id] },
      };
      const coffeeId = (await ana!.client.post(group('/expenses'), coffee)).body.id;
      assert.equal(
        (await ana!.client.request('DELETE', group(`/expenses/${coffeeId}`))).status,
        204,
      );
    } finally {
      await app.stop();
    }
  });

  it('cannot leave while a payment with them is still pending', async () => {
    const app = await startTestApp();
    try {
      const [ana, ben] = await Promise.all(
        ['pend_ana', 'pend_ben'].map((name) => app.signUp(`${name}@example.com`)),
      );
      const groupId = (await ana!.client.post('/api/groups', { name: 'Dorm' })).body.id;
      const group = (path = '') => `/api/groups/${groupId}${path}`;
      const { inviteCode } = (await ana!.client.get(group())).body;
      await ben!.client.post(`/api/invites/${inviteCode}/join`);

      await ana!.client.post(group('/expenses'), {
        description: 'Water bill',
        amountCentavos: 1000,
        category: 'utilities',
        spentOn: '2026-11-01',
        paidBy: ana!.id,
        split: { type: 'equal', participants: [ana!.id, ben!.id] },
      });
      const payment = { fromUser: ben!.id, toUser: ana!.id, amountCentavos: 500 };
      // Ana marks Ben's cash as paid, then Ben sends the same amount again by mistake.
      await ana!.client.post(group('/settlements'), {
        ...payment,
        settledOn: '2026-11-02',
        referenceNo: null,
      });
      const extra = await ben!.client.post(group('/settlements'), {
        ...payment,
        settledOn: '2026-11-03',
        referenceNo: 'REF123456',
      });
      assert.equal(extra.body.status, 'pending');

      const leave = () => ben!.client.request('DELETE', group(`/members/${ben!.id}`));
      assert.equal((await leave()).status, 409);
      await ana!.client.post(group(`/settlements/${extra.body.id}/reject`));
      assert.equal((await leave()).status, 204);
    } finally {
      await app.stop();
    }
  });
});

describe('making a new invite code', { skip }, () => {
  it('waits for the write before it, so someone who just lost the admin role is refused', async () => {
    const app = await startTestApp();
    try {
      const ana = await app.signUp('code_ana@example.com');
      const groupId = (await ana.client.post('/api/groups', { name: 'Dorm' })).body.id;
      const group = `/api/groups/${groupId}`;
      const { inviteCode } = (await ana.client.get(group)).body;

      let request!: ReturnType<typeof ana.client.post>;
      await app.ctx.db.transaction(async (tx) => {
        await tx.query('SELECT id FROM `groups` WHERE id = ? FOR UPDATE', [groupId]);
        await tx.query("UPDATE group_members SET role = 'member' WHERE group_id = ?", [groupId]);
        request = ana.client.post(`${group}/invite-code`);
        // Long enough for the request to check the role, if it did not wait for the lock.
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      assert.equal((await request).status, 403);
      assert.equal((await ana.client.get(group)).body.inviteCode, inviteCode);
    } finally {
      await app.stop();
    }
  });
});

describe('payments at the limits', { skip }, () => {
  let app: Awaited<ReturnType<typeof startTestApp>>;
  let ana: Person, ben: Person, cara: Person;
  let groupId: string;
  const group = (path = '') => `/api/groups/${groupId}${path}`;
  const claim = (from: Person, referenceNo: string) =>
    from.client.post(group('/settlements'), {
      fromUser: from.id,
      toUser: ana.id,
      amountCentavos: 100_000_000,
      settledOn: '2026-11-02',
      referenceNo,
    });

  before(async () => {
    app = await startTestApp();
    [ana, ben, cara] = (await Promise.all(
      ['lim_ana', 'lim_ben', 'lim_cara'].map((name) => app.signUp(`${name}@example.com`)),
    )) as [Person, Person, Person];
    groupId = (await ana.client.post('/api/groups', { name: 'Limits' })).body.id;
    const { inviteCode } = (await ana.client.get(group())).body;
    for (const p of [ben, cara]) await p.client.post(`/api/invites/${inviteCode}/join`);
  });
  after(() => app.stop());

  it('cannot leave or delete the account behind 100 older pending payments', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => [
      randomUUID(),
      groupId,
      cara.id,
      ana.id,
      cara.id,
      1,
      '2026-11-01',
      'pending',
      `OLDER${i}`,
      new Date('2026-11-01T00:00:00Z'),
    ]);
    await app.ctx.db.query(
      `INSERT INTO settlements (id, group_id, from_user, to_user, created_by, amount_centavos,
         settled_on, status, reference_no, created_at) VALUES ?`,
      [rows],
    );
    assert.equal((await claim(ben, 'NEWEST101')).body.status, 'pending');
    const leave = await ben.client.request('DELETE', group(`/members/${ben.id}`));
    assert.equal(leave.status, 409);
    const erase = await ben.client.request('DELETE', '/api/auth/account', {});
    assert.equal(erase.status, 409);
  });

  it('records a payment between people with the longest names', async () => {
    await app.ctx.db.query('UPDATE users SET name = ?', ['Ñ'.repeat(80)]);
    assert.equal((await claim(ben, 'LONGNAMES')).status, 201);
  });
});

// Each pair runs at the same moment, several times, because a race only shows up sometimes.
describe('two changes at the same moment', { skip }, () => {
  const ROUNDS = 8;
  let app: Awaited<ReturnType<typeof startTestApp>>;
  let ana: Person, ben: Person;
  before(async () => {
    app = await startTestApp();
    [ana, ben] = (await Promise.all(
      ['ana', 'ben'].map((name) => app.signUp(`${name}@example.com`)),
    )) as [Person, Person];
  });
  after(() => app.stop());

  async function pairGroup(name: string) {
    const groupId = (await ana.client.post('/api/groups', { name })).body.id as string;
    const { inviteCode } = (await ana.client.get(`/api/groups/${groupId}`)).body;
    await ben.client.post(`/api/invites/${inviteCode}/join`);
    return { group: (path = '') => `/api/groups/${groupId}${path}`, inviteCode };
  }

  it('nobody leaves owing money because of an expense added as they left', async () => {
    const { group, inviteCode } = await pairGroup('Leave race');
    for (let i = 0; i < ROUNDS; i++) {
      const [leave, add] = await Promise.all([
        ben.client.request('DELETE', group(`/members/${ben.id}`)),
        ana.client.post(group('/expenses'), {
          description: `Round ${i}`,
          amountCentavos: 1000,
          category: 'food',
          spentOn: '2026-11-01',
          paidBy: ana.id,
          split: { type: 'equal', participants: [ana.id, ben.id] },
        }),
      ]);
      const { balances } = (await ana.client.get(group('/balances'))).body;
      const benNet = balances.find((b: { userId: string }) => b.userId === ben.id).netCentavos;
      if (leave.status === 204) {
        assert.equal(add.status, 400);
        assert.equal(benNet, 0);
        await ben.client.post(`/api/invites/${inviteCode}/join`);
      } else {
        assert.equal(add.status, 201);
        await ana.client.post(group('/settlements'), {
          fromUser: ben.id,
          toUser: ana.id,
          amountCentavos: -benNet,
          settledOn: '2026-11-02',
          referenceNo: null,
        });
      }
    }
  });

  it('a group always keeps an admin when two admins step down together', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { group } = await pairGroup(`Admins ${i}`);
      await ana.client.request('PATCH', group(`/members/${ben.id}`), { role: 'admin' });
      await Promise.all([
        ana.client.request('PATCH', group(`/members/${ben.id}`), { role: 'member' }),
        ben.client.request('PATCH', group(`/members/${ana.id}`), { role: 'member' }),
      ]);
      const { members } = (await ana.client.get(group())).body;
      assert.equal(members.filter((m: { role: string }) => m.role === 'admin').length, 1);
    }
  });

  it('a payment is either confirmed or rejected, never both', async () => {
    const { group } = await pairGroup('Review race');
    for (let i = 0; i < ROUNDS; i++) {
      const created = await ana.client.post(group('/settlements'), {
        fromUser: ana.id,
        toUser: ben.id,
        amountCentavos: 100,
        settledOn: '2026-11-02',
        referenceNo: `GCASH${String(i).padStart(8, '0')}`,
      });
      const review = (event: string) =>
        ben.client.post(group(`/settlements/${created.body.id}/${event}`));
      const statuses = (await Promise.all([review('confirm'), review('reject')])).map(
        (r) => r.status,
      );
      assert.deepEqual(statuses.sort(), [204, 409]);
    }
  });
});
