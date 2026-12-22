import { Router } from 'express';
import type { Ctx } from '../context.js';
import { currentUser } from '../middleware/session.js';
import * as groups from '../services/groups.js';
import * as ledger from '../services/ledger.js';
import * as paymentQr from '../services/paymentQr.js';
import * as report from '../services/report.js';
import * as schemas from './schemas.js';

// Handlers only parse the request, call one service function and shape the response.
export function groupRoutes(ctx: Ctx): Router {
  const router = Router();
  const param = (value: unknown) => schemas.id.parse(value);

  router.get('/groups', async (_req, res) => {
    res.json({ groups: await groups.listGroups(ctx, currentUser(res)) });
  });

  router.post('/groups', async (req, res) => {
    const input = schemas.newGroup.parse(req.body);
    res.status(201).json({ id: await groups.createGroup(ctx, currentUser(res), input) });
  });

  router.get('/invites/:code', async (req, res) => {
    const code = schemas.inviteCode.parse(req.params.code);
    res.json(await groups.previewInvite(ctx, currentUser(res), code));
  });

  router.post('/invites/:code/join', async (req, res) => {
    const code = schemas.inviteCode.parse(req.params.code);
    res.json({ groupId: await groups.joinGroup(ctx, currentUser(res), code) });
  });

  router.get('/groups/:id', async (req, res) => {
    res.json(await groups.getGroup(ctx, currentUser(res), param(req.params.id)));
  });

  router.patch('/groups/:id', async (req, res) => {
    const [user, groupId] = [currentUser(res), param(req.params.id)];
    // One change per request: a currency if one is sent, otherwise a new name.
    if (req.body?.currency !== undefined) {
      const { currency } = schemas.groupCurrency.parse(req.body);
      await groups.changeCurrency(ctx, user, groupId, currency);
    } else {
      const { name } = schemas.groupName.parse(req.body);
      await groups.renameGroup(ctx, user, groupId, name);
    }
    res.status(204).end();
  });

  router.delete('/groups/:id', async (req, res) => {
    await groups.deleteGroup(ctx, currentUser(res), param(req.params.id));
    res.status(204).end();
  });

  router.post('/groups/:id/invite-code', async (req, res) => {
    const groupId = param(req.params.id);
    res.json({ inviteCode: await groups.regenerateInviteCode(ctx, currentUser(res), groupId) });
  });

  router.patch('/groups/:id/members/:userId', async (req, res) => {
    const { role } = schemas.role.parse(req.body);
    const [groupId, userId] = [param(req.params.id), param(req.params.userId)];
    await groups.changeRole(ctx, currentUser(res), groupId, userId, role);
    res.status(204).end();
  });

  router.delete('/groups/:id/members/:userId', async (req, res) => {
    const [groupId, userId] = [param(req.params.id), param(req.params.userId)];
    await groups.removeMember(ctx, currentUser(res), groupId, userId);
    res.status(204).end();
  });

  router.get('/groups/:id/balances', async (req, res) => {
    res.json(await groups.getBalances(ctx, currentUser(res), param(req.params.id)));
  });

  router.get('/groups/:id/payment-qr', async (req, res) => {
    const { from, to } = schemas.paymentQrQuery.parse(req.query);
    res.json(await paymentQr.getPaymentQr(ctx, currentUser(res), param(req.params.id), from, to));
  });

  router.get('/groups/:id/summary', async (req, res) => {
    res.json(await ledger.getSummary(ctx, currentUser(res), param(req.params.id)));
  });

  router.get('/groups/:id/report', async (req, res) => {
    const { month } = schemas.reportQuery.parse(req.query);
    const { filename, csv } = await report.monthlyReport(
      ctx,
      currentUser(res),
      param(req.params.id),
      month,
    );
    res
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      })
      .send(csv);
  });

  router.get('/groups/:id/activity', async (req, res) => {
    const page = schemas.page.parse(req.query);
    res.json(await ledger.listActivity(ctx, currentUser(res), param(req.params.id), page));
  });

  router.get('/groups/:id/expenses', async (req, res) => {
    const { limit, offset, ...filters } = schemas.expenseList.parse(req.query);
    const [groupId, page] = [param(req.params.id), { limit, offset }];
    res.json(await ledger.listExpenses(ctx, currentUser(res), groupId, page, filters));
  });

  router.post('/groups/:id/expenses', async (req, res) => {
    const payload = schemas.expense.parse(req.body);
    const id = await ledger.createExpense(ctx, currentUser(res), param(req.params.id), payload);
    res.status(201).json({ id });
  });

  router.put('/groups/:id/expenses/:expenseId', async (req, res) => {
    const payload = schemas.expense.parse(req.body);
    const [groupId, expenseId] = [param(req.params.id), param(req.params.expenseId)];
    await ledger.updateExpense(ctx, currentUser(res), groupId, expenseId, payload);
    res.status(204).end();
  });

  router.delete('/groups/:id/expenses/:expenseId', async (req, res) => {
    const [groupId, expenseId] = [param(req.params.id), param(req.params.expenseId)];
    await ledger.deleteExpense(ctx, currentUser(res), groupId, expenseId);
    res.status(204).end();
  });

  router.get('/groups/:id/settlements', async (req, res) => {
    const page = schemas.page.parse(req.query);
    res.json(await ledger.listSettlements(ctx, currentUser(res), param(req.params.id), page));
  });

  router.post('/groups/:id/settlements', async (req, res) => {
    const input = schemas.settlement.parse(req.body);
    const created = await ledger.createSettlement(
      ctx,
      currentUser(res),
      param(req.params.id),
      input,
    );
    res.status(201).json(created);
  });

  for (const event of ['confirm', 'reject'] as const) {
    router.post(`/groups/:id/settlements/:settlementId/${event}`, async (req, res) => {
      const [groupId, settlementId] = [param(req.params.id), param(req.params.settlementId)];
      await ledger.reviewSettlement(ctx, currentUser(res), groupId, settlementId, event);
      res.status(204).end();
    });
  }

  router.delete('/groups/:id/settlements/:settlementId', async (req, res) => {
    const [groupId, settlementId] = [param(req.params.id), param(req.params.settlementId)];
    await ledger.deleteSettlement(ctx, currentUser(res), groupId, settlementId);
    res.status(204).end();
  });

  return router;
}
