import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { TextField } from '../../components/Field.tsx';
import { EmptyState, RemoteView } from '../../components/States.tsx';
import { api } from '../../lib/api.ts';
import { describeResults, readFilters, toQuery } from '../../lib/expenseFilters.ts';
import { usePagedList, useRemote, useSubmission } from '../../lib/hooks.ts';
import type { More } from '../../lib/machines.ts';
import {
  describeBalance,
  formatDay,
  formatMoney,
  formatMonth,
  minorDigits,
  todayIso,
} from '../../lib/money.ts';
import { useUser } from '../../lib/session.tsx';
import type {
  ActivityEntry,
  Category,
  Currency,
  Expense,
  Payment,
  Settlement,
  Summary,
} from '../../lib/types.ts';
import { ExpenseFilterBar } from './ExpenseFilters.tsx';
import { useGroup } from './GroupPage.tsx';

// The QR encoder loads only when someone opens a payment QR.
const PaymentQrDialog = lazy(() => import('./PaymentQr.tsx'));

const balanceClass = (net: number) => (net > 0 ? 'owed' : net < 0 ? 'owes' : 'muted');

function LoadMore({ list }: { list: { loadMore: () => void; more: More } }) {
  const { more } = list;
  return (
    <div className="stack stack--sm">
      <div>
        <button
          type="button"
          className="button button--quiet"
          disabled={more.status === 'loading'}
          onClick={list.loadMore}
        >
          {more.status === 'loading'
            ? 'Loading…'
            : more.status === 'failed'
              ? 'Try again'
              : 'Show more'}
        </button>
      </div>
      <div role="alert">
        {more.status === 'failed' && <p className="form-error">{more.message}</p>}
      </div>
    </div>
  );
}

// A delete button that confirms first and reports a failure next to itself.
function DeleteButton({
  label,
  path,
  onDone,
}: {
  label: string;
  path: string;
  onDone: () => void;
}) {
  const [submission, run] = useSubmission();
  const remove = () => {
    if (!window.confirm(`${label}? This cannot be undone.`)) return;
    void run(() => api('DELETE', path)).then((ok) => ok && onDone());
  };
  return (
    <>
      <button
        type="button"
        className="button button--link"
        disabled={submission.status === 'submitting'}
        onClick={remove}
      >
        Delete
      </button>
      {submission.status === 'failed' && (
        <span className="field-error" role="alert">
          {submission.message}
        </span>
      )}
    </>
  );
}

// Only the receiver can say whether the money arrived; the server checks the same rule.
function ReviewButtons({ path, onDone }: { path: string; onDone: () => void }) {
  const [submission, run] = useSubmission();
  const review = (event: 'confirm' | 'reject') => {
    if (event === 'reject' && !window.confirm('Reject this payment? It won’t count.')) return;
    void run(() => api('POST', `${path}/${event}`)).then((ok) => ok && onDone());
  };
  const busy = submission.status === 'submitting';
  return (
    <span className="row">
      <button type="button" className="button" disabled={busy} onClick={() => review('confirm')}>
        Confirm
      </button>
      <button
        type="button"
        className="button button--quiet"
        disabled={busy}
        onClick={() => review('reject')}
      >
        Reject
      </button>
      {submission.status === 'failed' && (
        <span className="field-error" role="alert">
          {submission.message}
        </span>
      )}
    </span>
  );
}

function PaymentStatus({ payment, receiver }: { payment: Settlement; receiver: string }) {
  switch (payment.status) {
    case 'pending':
      return <p className="status status--pending">Waiting for {receiver} to confirm</p>;
    case 'confirmed':
      return null;
    case 'rejected':
      return <p className="status status--rejected">Rejected by {receiver}, doesn’t count</p>;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stack stack--sm">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function BalancesTab() {
  const { group, balances, refreshKey, refresh, nameOf, recordPayment } = useGroup();
  const me = useUser();
  const payments = usePagedList<Settlement>(`/groups/${group.id}/settlements`, refreshKey);
  const canRecord = (ids: string[]) => group.role === 'admin' || ids.includes(me.id);
  const hasLeft = (userId: string) =>
    !group.members.some((m) => m.userId === userId && m.status === 'active');
  const canReview = (s: Settlement) =>
    s.status === 'pending' && (s.toUser === me.id || (group.role === 'admin' && hasLeft(s.toUser)));
  const pendingFor = (p: Payment, pending: Payment[]) =>
    pending.find((x) => x.fromUser === p.fromUser && x.toUser === p.toUser);
  // QR Ph (InstaPay) is pesos only, so other currencies never show a QR.
  const hasQr = (userId: string) =>
    group.currency === 'PHP' && group.members.some((m) => m.userId === userId && m.hasPaymentQr);
  const [showing, setShowing] = useState<Payment | null>(null);
  const money = (minor: number) => formatMoney(minor, group.currency);
  // People who left stay listed only while they still owe or are owed something.
  const isShown = (b: { userId: string; netCentavos: number }) =>
    b.netCentavos !== 0 ||
    group.members.some((m) => m.userId === b.userId && m.status === 'active');

  return (
    <div className="stack stack--lg">
      <RemoteView state={balances} onRetry={refresh}>
        {(data) => (
          <>
            <Section title="Everyone’s balance">
              <ul className="list" role="list">
                {data.balances.filter(isShown).map((b) => (
                  <li key={b.userId}>
                    <span className="list-title">{nameOf(b.userId)}</span>
                    <span className={`amount ${balanceClass(b.netCentavos)}`}>
                      {b.userId === me.id
                        ? describeBalance(b.netCentavos, 'you', group.currency)
                        : describeBalance(b.netCentavos, 'they', group.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title="Fewest payments to settle up">
              {data.payments.length === 0 ? (
                <EmptyState>
                  <p>Nobody owes anything right now.</p>
                </EmptyState>
              ) : (
                <ul className="list" role="list">
                  {data.payments.map((p) => {
                    const waiting = pendingFor(p, data.pending);
                    return (
                      <li key={`${p.fromUser}-${p.toUser}`}>
                        <span className="list-main">
                          {nameOf(p.fromUser)} {p.fromUser === me.id ? 'pay' : 'pays'}{' '}
                          {nameOf(p.toUser, true)}{' '}
                          <span className="amount">{money(p.amountCentavos)}</span>
                        </span>
                        {waiting ? (
                          <p className="status status--pending">
                            {money(waiting.amountCentavos)} sent, waiting for{' '}
                            {nameOf(p.toUser, true)} to confirm
                          </p>
                        ) : (
                          <span className="row">
                            {hasQr(p.toUser) && [p.fromUser, p.toUser].includes(me.id) && (
                              <button
                                type="button"
                                className="button button--quiet"
                                onClick={() => setShowing(p)}
                              >
                                Show QR
                              </button>
                            )}
                            {canRecord([p.fromUser, p.toUser]) && (
                              <button
                                type="button"
                                className="button button--quiet"
                                onClick={() => recordPayment(p)}
                              >
                                Mark as paid
                              </button>
                            )}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
          </>
        )}
      </RemoteView>

      <Section title="Recorded payments">
        <RemoteView state={payments.state} onRetry={payments.reload}>
          {(page) =>
            page.items.length === 0 ? (
              <EmptyState>
                <p>No payments recorded yet.</p>
              </EmptyState>
            ) : (
              <>
                <ul className="list" role="list">
                  {page.items.map((s) => (
                    <li key={s.id} className={s.status === 'rejected' ? 'is-void' : undefined}>
                      <div className="list-main">
                        <p>
                          {nameOf(s.fromUser)} paid {nameOf(s.toUser, true)}
                        </p>
                        <p className="muted">
                          {formatDay(s.settledOn)} ·{' '}
                          {s.referenceNo ? (
                            <span className="ref">Ref {s.referenceNo}</span>
                          ) : (
                            'Cash'
                          )}
                        </p>
                        <PaymentStatus payment={s} receiver={nameOf(s.toUser, true)} />
                        {canReview(s) && (
                          <p className="muted">Check the reference number in your app first.</p>
                        )}
                      </div>
                      <span className="amount">{money(s.amountCentavos)}</span>
                      {canReview(s) && (
                        <ReviewButtons
                          path={`/groups/${group.id}/settlements/${s.id}`}
                          onDone={refresh}
                        />
                      )}
                      {canRecord([s.createdBy]) && (
                        <DeleteButton
                          label="Delete this payment"
                          path={`/groups/${group.id}/settlements/${s.id}`}
                          onDone={refresh}
                        />
                      )}
                    </li>
                  ))}
                </ul>
                {page.nextOffset !== null && <LoadMore list={payments} />}
              </>
            )
          }
        </RemoteView>
      </Section>

      {showing && (
        <Suspense fallback={null}>
          <PaymentQrDialog payment={showing} onClose={() => setShowing(null)} />
        </Suspense>
      )}
    </div>
  );
}

export function ExpensesTab() {
  const { group } = useGroup();
  const [params, setParams] = useSearchParams();
  const [results, setResults] = useState('');
  const filters = readFilters(
    params,
    group.members.map((m) => m.userId),
  );
  const query = toQuery(filters);

  return (
    <div className="stack">
      <ExpenseFilterBar
        filters={filters}
        members={group.members}
        // Replaces the history entry, so Back leaves the tab instead of undoing each change.
        onChange={(next) => setParams(toQuery(next), { replace: true })}
      />
      <p className="visually-hidden" role="status">
        {results}
      </p>
      {/* The key starts a new list, so rows of the last filter never show under this one. */}
      <ExpenseList key={query} query={query} onResults={setResults} />
    </div>
  );
}

function ExpenseList({
  query,
  onResults,
}: {
  query: string;
  // Told what to announce to screen readers; empty while loading or without filters.
  onResults: (text: string) => void;
}) {
  const { group, refreshKey, refresh, nameOf, editExpense } = useGroup();
  const me = useUser();
  const path = `/groups/${group.id}/expenses`;
  const expenses = usePagedList<Expense>(query ? `${path}?${query}` : path, refreshKey);
  const loaded = expenses.state.status === 'success' ? expenses.state.data : null;
  const results =
    query && loaded ? describeResults(loaded.items.length, loaded.nextOffset !== null) : '';
  useEffect(() => onResults(results), [onResults, results]);
  const money = (minor: number) => formatMoney(minor, group.currency);
  const canChange = (e: Expense) =>
    group.role === 'admin' || e.createdBy === me.id || e.paidBy === me.id;

  return (
    <RemoteView state={expenses.state} onRetry={expenses.reload}>
      {(page) =>
        page.items.length === 0 ? (
          <EmptyState>
            <p>
              {query
                ? 'No expenses match these filters.'
                : 'No expenses yet. Add the first one with the button above.'}
            </p>
          </EmptyState>
        ) : (
          <div className="stack">
            <ul className="list" role="list">
              {page.items.map((e) => {
                const myShare = e.shares.find((s) => s.userId === me.id)?.shareCentavos ?? 0;
                return (
                  <li key={e.id}>
                    <div className="list-main">
                      <p className="list-title">{e.description}</p>
                      <p className="muted">
                        {formatDay(e.spentOn)} · {e.category} · {nameOf(e.paidBy)} paid · your share{' '}
                        {money(myShare)}
                      </p>
                    </div>
                    <span className="amount">{money(e.amountCentavos)}</span>
                    {canChange(e) && (
                      <span className="row">
                        <button
                          type="button"
                          className="button button--link"
                          onClick={() => editExpense(e)}
                        >
                          Edit
                        </button>
                        <DeleteButton
                          label={`Delete “${e.description}”`}
                          path={`/groups/${group.id}/expenses/${e.id}`}
                          onDone={refresh}
                        />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {page.nextOffset !== null && <LoadMore list={expenses} />}
          </div>
        )
      }
    </RemoteView>
  );
}

const timeFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short' });

export function ActivityTab() {
  const { group, refreshKey } = useGroup();
  const activity = usePagedList<ActivityEntry>(`/groups/${group.id}/activity`, refreshKey);

  return (
    <RemoteView state={activity.state} onRetry={activity.reload}>
      {(page) => (
        <div className="stack">
          <ul className="list" role="list">
            {page.items.map((a) => (
              <li key={a.id}>
                <p className="list-main">
                  <strong>{a.actorName}</strong> {a.summary}
                </p>
                <time className="muted" dateTime={a.createdAt}>
                  {timeFormat.format(new Date(a.createdAt))}
                </time>
              </li>
            ))}
          </ul>
          {page.nextOffset !== null && <LoadMore list={activity} />}
        </div>
      )}
    </RemoteView>
  );
}

const categoryColors: Record<Category, string> = {
  rent: 'var(--chart-rent)',
  utilities: 'var(--chart-utilities)',
  groceries: 'var(--chart-groceries)',
  food: 'var(--chart-food)',
  transport: 'var(--chart-transport)',
  supplies: 'var(--chart-supplies)',
  fun: 'var(--chart-fun)',
  other: 'var(--chart-other)',
};

const percentFormat = new Intl.NumberFormat('en-PH', {
  style: 'percent',
  maximumFractionDigits: 1,
});
const shortMonthFormat = new Intl.DateTimeFormat('en-PH', { month: 'short' });

function CategoryChart({
  rows,
  currency,
}: {
  rows: { category: Category; totalCentavos: number }[];
  currency: Currency;
}) {
  const total = rows.reduce((sum, row) => sum + row.totalCentavos, 0);
  let start = 0;
  const slices = rows.map((row) => {
    const end = start + (row.totalCentavos / total) * 100;
    const slice = `${categoryColors[row.category]} ${start}% ${end}%`;
    start = end;
    return slice;
  });

  return (
    <div className="summary-category-chart">
      <span
        className="summary-category-pie"
        aria-hidden="true"
        style={{ background: `conic-gradient(${slices.join(', ')})` }}
      />
      <ul className="summary-category-legend" role="list">
        {rows.map((row) => (
          <li key={row.category}>
            <span className="summary-category-name">
              <span
                className={`summary-category-swatch summary-category-swatch--${row.category}`}
                aria-hidden="true"
              />
              <span>{row.category[0]!.toUpperCase() + row.category.slice(1)}</span>
            </span>
            <span className="summary-category-total">
              <span className="amount">{formatMoney(row.totalCentavos, currency)}</span>
              <span className="muted">{percentFormat.format(row.totalCentavos / total)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MonthlyChart({
  rows,
  currency,
}: {
  rows: { month: string; totalCentavos: number }[];
  currency: Currency;
}) {
  const months = [...rows].reverse();
  const largest = Math.max(...rows.map((row) => row.totalCentavos));
  const compactMoney = new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  });

  return (
    <div
      className="monthly-chart-scroll"
      role="region"
      aria-label="Monthly spending bar chart. Scroll horizontally to view all months."
      tabIndex={0}
    >
      <div
        className="monthly-chart"
        aria-hidden="true"
        style={{
          gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))`,
          minWidth: `${months.length * 4}rem`,
        }}
      >
        {months.map((row) => {
          const [year, month] = row.month.split('-').map(Number) as [number, number];
          const date = new Date(year, month - 1, 1);
          const label = formatMonth(row.month);
          const amount = formatMoney(row.totalCentavos, currency);

          return (
            <div className="monthly-chart-column" key={row.month} title={`${label}: ${amount}`}>
              <span className="monthly-chart-amount">
                {compactMoney.format(row.totalCentavos / 10 ** minorDigits(currency))}
              </span>
              <div className="monthly-chart-plot">
                <span
                  className="monthly-chart-bar"
                  style={{ height: `${(row.totalCentavos / largest) * 100}%` }}
                />
              </div>
              <time className="monthly-chart-label" dateTime={`${row.month}-01`}>
                <span>{shortMonthFormat.format(date)}</span>
                <span>{year}</span>
              </time>
            </div>
          );
        })}
      </div>
      <ul className="visually-hidden" role="list">
        {months.map((row) => (
          <li key={row.month}>
            {formatMonth(row.month)}: {formatMoney(row.totalCentavos, currency)}
          </li>
        ))}
      </ul>
    </div>
  );
}

// A plain link, so the browser downloads the file itself with the session cookie.
function MonthReport({ groupId }: { groupId: string }) {
  const thisMonth = todayIso().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const isMonth = /^\d{4}-\d{2}$/.test(month);

  return (
    <Section title="Download a month">
      <p className="muted">
        A CSV of the month’s expenses and payments, with each person’s share, for Excel or Google
        Sheets.
      </p>
      <div className="row row--end">
        <TextField
          label="Month"
          type="month"
          value={month}
          max={thisMonth}
          onChange={(e) => setMonth(e.target.value)}
        />
        {isMonth ? (
          <a
            className="button button--quiet"
            href={`/api/groups/${groupId}/report?month=${month}`}
            download
          >
            Download {formatMonth(month)} CSV
          </a>
        ) : (
          <p className="muted">Pick a month to download.</p>
        )}
      </div>
    </Section>
  );
}

export function SummaryTab() {
  const { group, refreshKey } = useGroup();
  const [summary, reload] = useRemote<Summary>(`/groups/${group.id}/summary`, refreshKey);

  return (
    <RemoteView state={summary} onRetry={reload}>
      {(data) =>
        data.byCategory.length === 0 ? (
          <EmptyState>
            <p>The summary appears once the group has expenses.</p>
          </EmptyState>
        ) : (
          <div className="stack stack--lg">
            <Section title="Spending by category">
              <CategoryChart currency={group.currency} rows={data.byCategory} />
            </Section>
            <Section title="Spending by month">
              {data.byMonth.length === 0 ? (
                <EmptyState>
                  <p>No spending in the last 12 months.</p>
                </EmptyState>
              ) : (
                <>
                  <p className="muted">Monthly totals, oldest to newest.</p>
                  <MonthlyChart currency={group.currency} rows={data.byMonth} />
                </>
              )}
            </Section>
            <MonthReport groupId={group.id} />
          </div>
        )
      }
    </RemoteView>
  );
}
