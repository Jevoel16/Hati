import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { skip, startTestApp, type Client } from './testing.js';

type Person = { client: Client; id: string };

describe('expense filters', { skip }, () => {
  let app: Awaited<ReturnType<typeof startTestApp>>;
  let ana: Person, ben: Person, cara: Person;
  let groupId: string;

  const group = (path = '') => `/api/groups/${groupId}${path}`;
  // Sorted descriptions of the matches.
  const found = async (filters: Record<string, string>) => {
    const reply = await ana.client.get(group(`/expenses?${new URLSearchParams(filters)}`));
    assert.equal(reply.status, 200);
    return reply.body.items.map((e: { description: string }) => e.description).sort();
  };

  before(async () => {
    app = await startTestApp();
    [ana, ben, cara] = (await Promise.all(
      ['ana', 'ben', 'cara'].map((name) => app.signUp(`${name}@example.com`)),
    )) as [Person, Person, Person];
    groupId = (await ana.client.post('/api/groups', { name: 'Trip' })).body.id;
    const { inviteCode } = (await ana.client.get(group())).body;
    await ben.client.post(`/api/invites/${inviteCode}/join`);

    const entries = [
      ['Grab to airport', 'transport', ana.id, '2026-11-30'],
      ['grab food', 'food', ana.id, '2026-12-01'],
      ['Peña dinner', 'food', ben.id, '2026-12-31'],
      ['100% juice_box', 'groceries', ana.id, '2027-01-01'],
      // The accent is a separate character here, as in text pasted from macOS.
      ['Cafe\u0301 run', 'fun', ana.id, '2027-02-01'],
    ] as const;
    for (const [description, category, paidBy, spentOn] of entries) {
      const created = await ana.client.post(group('/expenses'), {
        description,
        amountCentavos: 1000,
        category,
        spentOn,
        paidBy,
        // Split only onto the payer, so every balance stays zero and Ben can leave.
        split: { type: 'equal', participants: [paidBy] },
      });
      assert.equal(created.status, 201);
    }
    const leave = await ben.client.request('DELETE', group(`/members/${ben.id}`));
    assert.equal(leave.status, 204);
  });
  after(() => app.stop());

  it('finds text in any letter case', async () => {
    assert.deepEqual(await found({ q: 'GRAB' }), ['Grab to airport', 'grab food']);
  });

  it('ignores accents, however they were typed', async () => {
    for (const q of ['pena', 'pe\u00f1a', 'pen\u0303a']) {
      assert.deepEqual(await found({ q }), ['Peña dinner'], q);
    }
  });

  it('finds a description saved with a separate accent character', async () => {
    for (const q of ['cafe', 'caf\u00e9', 'cafe\u0301']) {
      assert.deepEqual(await found({ q }), ['Caf\u00e9 run'], q);
    }
  });

  it('treats wildcards and the escape character as plain text', async () => {
    assert.deepEqual(await found({ q: '%' }), ['100% juice_box']);
    assert.deepEqual(await found({ q: '_' }), ['100% juice_box']);
    assert.deepEqual(await found({ q: '!' }), []);
  });

  it('includes both ends of a date range', async () => {
    const december = { from: '2026-12-01', to: '2026-12-31' };
    assert.deepEqual(await found(december), ['Peña dinner', 'grab food']);
    assert.deepEqual(await found({ from: '2026-12-31', to: '2026-12-31' }), ['Peña dinner']);
  });

  it('leaves the range open where a date is missing', async () => {
    assert.deepEqual(await found({ from: '2027-01-01' }), ['100% juice_box', 'Caf\u00e9 run']);
    assert.deepEqual(await found({ to: '2026-12-01' }), ['Grab to airport', 'grab food']);
  });

  it('matches nothing when the range ends before it starts', async () => {
    assert.deepEqual(await found({ from: '2026-12-31', to: '2026-12-01' }), []);
  });

  it('filters by category, and by a payer who left', async () => {
    assert.deepEqual(await found({ category: 'transport' }), ['Grab to airport']);
    assert.deepEqual(await found({ paidBy: ben.id }), ['Peña dinner']);
    assert.deepEqual(await found({ paidBy: cara.id }), []);
  });

  it('combines every filter', async () => {
    const dates = { from: '2026-11-30', to: '2026-12-31' };
    const all = { q: 'grab', category: 'food', paidBy: ana.id, ...dates };
    assert.deepEqual(await found(all), ['grab food']);
    assert.deepEqual(await found({ ...all, category: 'rent' }), []);
  });

  it('pages within the matches', async () => {
    const first = (await ana.client.get(group('/expenses?q=grab&limit=1'))).body;
    assert.equal(first.items[0].description, 'grab food');
    assert.equal(first.nextOffset, 1);
    const second = (await ana.client.get(group('/expenses?q=grab&limit=1&offset=1'))).body;
    assert.equal(second.items[0].description, 'Grab to airport');
    assert.equal(second.nextOffset, null);
  });

  it('refuses filters it does not understand', async () => {
    const badText = ['q=', 'q=%20', `q=${'a'.repeat(121)}`, 'category=x', 'paidBy=x'];
    const badDates = ['from=', 'from=2026-13-01', 'to=2026-02-30'];
    for (const query of [...badText, ...badDates]) {
      assert.equal((await ana.client.get(group(`/expenses?${query}`))).status, 400, query);
    }
  });

  it('hides the group from outsiders', async () => {
    assert.equal((await cara.client.get(group('/expenses?q=grab'))).status, 404);
  });
});
