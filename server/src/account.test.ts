import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { skip, startTestApp } from './testing.js';

const PASSWORD = 'correct-horse-battery';

describe('account deletion', { skip }, () => {
  let app: Awaited<ReturnType<typeof startTestApp>>;
  before(async () => {
    app = await startTestApp();
  });
  after(() => app.stop());

  it('leaves every group first, then erases the account', async () => {
    const ana = await app.signUp('ana@example.com');
    const ben = await app.signUp('ben@example.com');
    const deleteAna = (body: object = {}) =>
      ana.client.request('DELETE', '/api/auth/account', body);

    const trip = (await ana.client.post('/api/groups', { name: 'Trip' })).body.id;
    const solo = (await ana.client.post('/api/groups', { name: 'Solo' })).body.id;
    const { inviteCode } = (await ana.client.get(`/api/groups/${trip}`)).body;
    await ben.client.post(`/api/invites/${inviteCode}/join`);
    await ana.client.post(`/api/groups/${trip}/expenses`, {
      description: 'Bus tickets',
      amountCentavos: 1000,
      category: 'transport',
      spentOn: '2026-12-01',
      paidBy: ana.id,
      split: { type: 'equal', participants: [ana.id, ben.id] },
    });

    const onlyAdmin = await deleteAna();
    assert.equal(onlyAdmin.status, 409);
    assert.match(onlyAdmin.body.error.message, /admin of Trip/);
    await ana.client.request('PATCH', `/api/groups/${trip}/members/${ben.id}`, { role: 'admin' });

    assert.match((await deleteAna()).body.error.message, /Settle up in Trip/);
    const claim = await ben.client.post(`/api/groups/${trip}/settlements`, {
      fromUser: ben.id,
      toUser: ana.id,
      amountCentavos: 500,
      settledOn: '2026-12-02',
      referenceNo: '1234567890',
    });
    assert.match((await deleteAna()).body.error.message, /waiting to be confirmed/);
    await ana.client.post(`/api/groups/${trip}/settlements/${claim.body.id}/confirm`);

    // An old session must prove it is still the owner.
    await app.ctx.db.query(
      'UPDATE sessions SET created_at = UTC_TIMESTAMP(3) - INTERVAL 1 HOUR WHERE user_id = ?',
      [ana.id],
    );
    const oldCookie = ana.client.cookieHeader();
    assert.equal((await deleteAna()).status, 400);
    assert.equal((await deleteAna({ currentPassword: 'not-it' })).status, 400);
    const deleted = await deleteAna({ currentPassword: PASSWORD });
    assert.equal(deleted.status, 204);
    assert.equal(deleted.headers.get('clear-site-data'), '"cache", "cookies"');

    const replay = await fetch(`${app.baseUrl}/api/auth/me`, { headers: { cookie: oldCookie } });
    assert.equal(await replay.json(), null);
    const signIn = await app
      .client()
      .post('/api/auth/sign-in', { email: 'ana@example.com', password: PASSWORD });
    assert.equal(signIn.status, 401);

    const [row] = await app.ctx.db.query<Record<string, unknown>>(
      'SELECT name, email, username, password_hash, google_sub, status FROM users WHERE id = ?',
      [ana.id],
    );
    assert.deepEqual(row, {
      name: 'Deleted user',
      email: null,
      username: null,
      password_hash: null,
      google_sub: null,
      status: 'deleted',
    });

    const group = (await ben.client.get(`/api/groups/${trip}`)).body;
    const gone = group.members.find((m: { userId: string }) => m.userId === ana.id);
    assert.deepEqual([gone.name, gone.status], ['Deleted user', 'left']);
    const { balances } = (await ben.client.get(`/api/groups/${trip}/balances`)).body;
    assert.ok(balances.every((b: { netCentavos: number }) => b.netCentavos === 0));
    const [soloLeft] = await app.ctx.db.query('SELECT id FROM `groups` WHERE id = ?', [solo]);
    assert.equal(soloLeft, undefined);
  });

  it('lets the same email sign up again as a new account', async () => {
    const c = app.client();
    await app.oauthSignIn(c, 'ana@example.com');
    const me = (await c.get('/api/auth/me')).body;
    assert.equal(me.user.status, 'password_pending');
    assert.equal(me.user.name, 'ana');
  });
});
