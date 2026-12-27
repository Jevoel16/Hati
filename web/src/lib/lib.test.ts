import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, describe, it } from 'node:test';
import { asksNotToBeTracked, beforeSend, redactUrl, type PrivacySignals } from './analytics.ts';
import { api, pagePath } from './api.ts';
import { describeResults, isDate, readFilters, toQuery } from './expenseFilters.ts';
import { parseInviteCode } from './invite.ts';
import {
  liveTransition,
  moreReducer,
  reconnectDelayMs,
  remoteReducer,
  scanReducer,
  submissionReducer,
  type More,
  type Remote,
  type Scan,
  type Submission,
  tourReducer,
  type Tour,
  type TourEvent,
} from './machines.ts';
import {
  currencySymbol,
  describeBalance,
  formatMoney,
  formatShortDay,
  parseAmount,
  toAmountInput,
} from './money.ts';
import { parseTheme } from './theme.ts';

describe('api', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  // Answers 200, sends half the body, then fails.
  const cutOffWith = (error: Error) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"items":['));
        controller.error(error);
      },
    });
    globalThis.fetch = async () => new Response(body);
  };

  it('a reply cancelled halfway is a cancelled request, not an empty result', async () => {
    cutOffWith(new DOMException('Aborted', 'AbortError'));
    await assert.rejects(api('GET', '/groups'), { name: 'AbortError' });
  });

  it('a reply cut off halfway reports a connection problem', async () => {
    cutOffWith(new TypeError('terminated'));
    await assert.rejects(api('GET', '/groups'), { code: 'offline' });
  });

  it('an error without JSON still gets a message', async () => {
    globalThis.fetch = async () => new Response('Bad gateway', { status: 502 });
    await assert.rejects(api('GET', '/groups'), { status: 502, code: 'unknown' });
  });
});

describe('parseAmount', () => {
  it('turns typed pesos into centavos without float errors', () => {
    assert.equal(parseAmount('1250.5', 'PHP'), 125_050);
    assert.equal(parseAmount('0.07', 'PHP'), 7);
    assert.equal(parseAmount('1,250', 'PHP'), 125_000);
    assert.equal(parseAmount('19.99', 'PHP'), 1999);
  });

  it('takes whole yen and won, with no decimals', () => {
    assert.equal(parseAmount('1250', 'JPY'), 1250);
    assert.equal(parseAmount('1,000,000', 'KRW'), 1_000_000);
    assert.equal(parseAmount('12.50', 'JPY'), null);
  });

  it('rejects anything that is not a plain amount', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1e3', '1234567890']) {
      assert.equal(parseAmount(bad, 'PHP'), null);
    }
  });

  it('round-trips through the input format', () => {
    assert.equal(parseAmount(toAmountInput(125_050, 'PHP'), 'PHP'), 125_050);
    assert.equal(parseAmount(toAmountInput(1250, 'JPY'), 'JPY'), 1250);
  });
});

describe('formatMoney', () => {
  it('shows each currency with its own decimals and symbol', () => {
    assert.equal(formatMoney(125_050, 'PHP'), '₱1,250.50');
    assert.equal(formatMoney(1250, 'JPY'), '¥1,250');
    assert.equal(currencySymbol('PHP'), '₱');
    assert.equal(currencySymbol('JPY'), '¥');
  });
});

describe('redactUrl', () => {
  it('hides group ids and invite codes', () => {
    assert.equal(
      redactUrl('https://hati.test/groups/42/expenses'),
      'https://hati.test/groups/[id]/expenses',
    );
    assert.equal(redactUrl('https://hati.test/groups/42'), 'https://hati.test/groups/[id]');
    assert.equal(redactUrl('https://hati.test/join/s3cret'), 'https://hati.test/join/[code]');
  });

  it('drops the query string and leaves other paths alone', () => {
    assert.equal(
      redactUrl('https://hati.test/sign-in?next=%2Fjoin%2Fs3cret#x'),
      'https://hati.test/sign-in',
    );
    assert.equal(redactUrl('https://hati.test/groups'), 'https://hati.test/groups');
  });
});

describe('analytics filter', () => {
  const pageview = { type: 'pageview', url: 'https://hati.test/groups/42?q=rent' } as const;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  const browseWith = (signals: PrivacySignals) =>
    Object.defineProperty(globalThis, 'navigator', { value: signals, configurable: true });
  afterEach(() => Object.defineProperty(globalThis, 'navigator', original));

  it('reads Global Privacy Control and Do Not Track', () => {
    assert.equal(asksNotToBeTracked({ globalPrivacyControl: true }), true);
    assert.equal(asksNotToBeTracked({ doNotTrack: '1' }), true);
    assert.equal(asksNotToBeTracked({ globalPrivacyControl: false, doNotTrack: '0' }), false);
    assert.equal(asksNotToBeTracked({ doNotTrack: null }), false);
  });

  it('drops the page view when the browser asks not to be tracked', () => {
    browseWith({ globalPrivacyControl: true });
    assert.equal(beforeSend(pageview), null);
    browseWith({ doNotTrack: '1' });
    assert.equal(beforeSend(pageview), null);
  });

  it('otherwise sends it with a redacted address', () => {
    browseWith({ doNotTrack: null });
    assert.deepEqual(beforeSend(pageview), {
      type: 'pageview',
      url: 'https://hati.test/groups/[id]',
    });
  });
});

describe('describeBalance', () => {
  it('uses words for owed, owing and settled', () => {
    assert.equal(describeBalance(1000, 'you', 'PHP'), 'You are owed ₱10.00');
    assert.equal(describeBalance(-1000, 'you', 'JPY'), 'You owe ¥1,000');
    assert.equal(describeBalance(0, 'you', 'PHP'), 'You are settled up');
    assert.match(describeBalance(-50, 'they', 'PHP'), /^owes /);
  });
});

describe('remote data machine', () => {
  const loading: Remote<number> = { status: 'loading' };
  const success: Remote<number> = { status: 'success', data: 1 };
  const failed: Remote<number> = { status: 'failed', message: 'x', code: 'internal_error' };

  it('loading -> success or failed', () => {
    assert.deepEqual(remoteReducer(loading, { type: 'loaded', data: 2 }), {
      status: 'success',
      data: 2,
    });
    assert.equal(remoteReducer(loading, { ...failed, type: 'failed' }).status, 'failed');
  });

  it('a failed refresh keeps the data on screen', () => {
    assert.equal(remoteReducer(success, { ...failed, type: 'failed' }), success);
  });

  it('losing access replaces the data with the error', () => {
    const next = remoteReducer(success, { type: 'failed', message: 'gone', code: 'not_found' });
    assert.equal(next.status, 'failed');
  });

  it('reload restarts only from failed', () => {
    assert.deepEqual(remoteReducer(failed, { type: 'reload' }), loading);
    assert.equal(remoteReducer(success, { type: 'reload' }), success);
  });
});

describe('load more machine', () => {
  const idle: More = { status: 'idle' };
  const loading: More = { status: 'loading' };
  const failed: More = { status: 'failed', message: 'Offline' };

  it('idle -> loading -> idle when the next page arrives', () => {
    assert.deepEqual(moreReducer(idle, { type: 'start' }), loading);
    assert.deepEqual(moreReducer(loading, { type: 'loaded' }), idle);
  });

  it('a failure keeps its message and can be retried', () => {
    assert.deepEqual(moreReducer(loading, { type: 'failed', message: 'Offline' }), failed);
    assert.deepEqual(moreReducer(failed, { type: 'start' }), loading);
  });

  it('a refresh resets it from any state', () => {
    for (const state of [idle, loading, failed]) {
      assert.deepEqual(moreReducer(state, { type: 'reset' }), idle);
    }
  });

  it('ignores a second start, and results it is not waiting for', () => {
    assert.equal(moreReducer(loading, { type: 'start' }), loading);
    assert.equal(moreReducer(idle, { type: 'loaded' }), idle);
    assert.equal(moreReducer(idle, { type: 'failed', message: 'x' }), idle);
  });
});

describe('submission machine', () => {
  const editing: Submission = { status: 'editing' };
  const submitting: Submission = { status: 'submitting' };

  it('editing -> submitting -> saved on success, and saved can submit again', () => {
    const saved: Submission = { status: 'saved' };
    assert.deepEqual(submissionReducer(editing, { type: 'submit' }), submitting);
    assert.deepEqual(submissionReducer(submitting, { type: 'succeeded' }), saved);
    assert.deepEqual(submissionReducer(saved, { type: 'submit' }), submitting);
  });

  it('a failure carries the message and field errors, and can be retried', () => {
    const failed = submissionReducer(submitting, {
      type: 'failed',
      message: 'Check the fields',
      fields: { name: 'Required' },
    });
    assert.deepEqual(failed, {
      status: 'failed',
      message: 'Check the fields',
      fields: { name: 'Required' },
    });
    assert.deepEqual(submissionReducer(failed, { type: 'submit' }), submitting);
  });

  it('ignores a second submit while one is in flight', () => {
    assert.equal(submissionReducer(submitting, { type: 'submit' }), submitting);
    assert.equal(submissionReducer(editing, { type: 'succeeded' }), editing);
  });
});

describe('live connection machine', () => {
  it('follows connect, drop and reconnect', () => {
    assert.equal(liveTransition('connecting', 'opened'), 'open');
    assert.equal(liveTransition('open', 'dropped'), 'reconnecting');
    assert.equal(liveTransition('reconnecting', 'opened'), 'open');
    assert.equal(liveTransition('open', 'denied'), 'closed');
  });

  it('closed is final', () => {
    assert.equal(liveTransition('closed', 'opened'), 'closed');
    assert.equal(liveTransition('closed', 'dropped'), 'closed');
  });

  it('backs off up to 15 seconds', () => {
    assert.deepEqual([0, 1, 2, 10].map(reconnectDelayMs), [1000, 2000, 4000, 15_000]);
  });
});

describe('theme', () => {
  it('treats anything but light or dark as system', () => {
    assert.equal(parseTheme('dark'), 'dark');
    assert.equal(parseTheme(null), 'system');
    assert.equal(parseTheme('purple'), 'system');
  });
});

describe('parseInviteCode', () => {
  it('reads a code from a bare code, a link or a scanned link', () => {
    assert.equal(parseInviteCode(' abcd2345 '), 'ABCD2345');
    assert.equal(parseInviteCode('https://hati.test/join/ABCD2345'), 'ABCD2345');
    assert.equal(parseInviteCode('https://hati.test/join/ABCD2345/?ref=qr#x'), 'ABCD2345');
  });

  it('rejects anything that is not an invite', () => {
    for (const bad of ['', 'ABCD234', 'ABCD23456', 'ABCD1345', 'https://hati.test/groups']) {
      assert.equal(parseInviteCode(bad), null);
    }
  });
});

describe('invite link preview', () => {
  it('has a title and image, stays out of search, and sends people to the invite itself', async () => {
    const html = await readFile(new URL('../../join.html', import.meta.url), 'utf8');
    assert.match(html, /property="og:title"/);
    assert.match(html, /property="og:image"/);
    assert.match(html, /name="robots" content="noindex"/);
    // An og:url would make chats open that address instead of the invite.
    assert.doesNotMatch(html, /property="og:url"/);
  });
});

describe('scanReducer', () => {
  const requesting: Scan = { status: 'requesting' };
  const scanning: Scan = { status: 'scanning' };

  it('opens the camera, then finds a code', () => {
    assert.deepEqual(scanReducer(requesting, { type: 'granted' }), scanning);
    assert.deepEqual(scanReducer(scanning, { type: 'decoded', text: 'hi' }), {
      status: 'found',
      text: 'hi',
    });
  });

  it('ends in denied, unsupported or failed when the camera cannot start', () => {
    assert.deepEqual(scanReducer(requesting, { type: 'denied' }), { status: 'denied' });
    assert.deepEqual(scanReducer(requesting, { type: 'unsupported' }), {
      status: 'unsupported',
    });
    assert.deepEqual(scanReducer(requesting, { type: 'failed', message: 'x' }), {
      status: 'failed',
      message: 'x',
    });
    assert.deepEqual(scanReducer(scanning, { type: 'failed', message: 'x' }), {
      status: 'failed',
      message: 'x',
    });
  });

  it('still reads a photo after the camera fails, and can retry the camera', () => {
    const denied: Scan = { status: 'denied' };
    assert.deepEqual(scanReducer(denied, { type: 'decoded', text: 'hi' }), {
      status: 'found',
      text: 'hi',
    });
    assert.deepEqual(scanReducer(denied, { type: 'failed', message: 'no code' }), {
      status: 'failed',
      message: 'no code',
    });
    assert.deepEqual(scanReducer({ status: 'unsupported' }, { type: 'retry' }), requesting);
    assert.deepEqual(
      scanReducer({ status: 'failed', message: 'x' }, { type: 'retry' }),
      requesting,
    );
  });

  it('ignores events that do not apply', () => {
    assert.equal(scanReducer(scanning, { type: 'granted' }), scanning);
    assert.equal(scanReducer(requesting, { type: 'retry' }), requesting);
    const found: Scan = { status: 'found', text: 'hi' };
    assert.equal(scanReducer(found, { type: 'decoded', text: 'other' }), found);
    assert.equal(scanReducer(found, { type: 'retry' }), found);
  });
});

describe('tour machine', () => {
  const idle: Tour = { status: 'idle' };
  const first: Tour = { status: 'showing', step: 0 };
  const second: Tour = { status: 'showing', step: 1 };
  const last: Tour = { status: 'showing', step: 3 };
  const done: Tour = { status: 'done' };
  const skipped: Tour = { status: 'skipped' };
  const step = (state: Tour, event: TourEvent) => tourReducer(state, event, 4);

  it('idle -> showing the first step on start or replay', () => {
    assert.deepEqual(step(idle, 'start'), first);
    assert.deepEqual(step(idle, 'replay'), first);
  });

  it('moves forward and back between steps', () => {
    assert.deepEqual(step(first, 'next'), second);
    assert.deepEqual(step(second, 'back'), first);
  });

  it('next on the last step finishes; skip leaves from any step', () => {
    assert.deepEqual(step(last, 'next'), done);
    assert.deepEqual(step(second, 'skip'), skipped);
  });

  it('done or skipped -> the first step on replay', () => {
    assert.deepEqual(step(done, 'replay'), first);
    assert.deepEqual(step(skipped, 'replay'), first);
  });

  it('ignores events that do not apply', () => {
    assert.equal(step(idle, 'next'), idle);
    assert.equal(step(idle, 'skip'), idle);
    assert.equal(step(first, 'back'), first);
    assert.equal(step(first, 'start'), first);
    assert.equal(step(first, 'replay'), first);
    assert.equal(step(done, 'skip'), done);
    assert.equal(step(skipped, 'start'), skipped);
  });
});

describe('formatShortDay', () => {
  it('writes a date in numbers, month first', () => {
    assert.equal(formatShortDay('2026-11-30'), '11/30/26');
    assert.equal(formatShortDay('2027-01-05'), '1/5/27');
  });
});

describe('expense filters', () => {
  const none = { q: '', category: '', paidBy: '', from: '', to: '' } as const;
  const read = (query: string) => readFilters(new URLSearchParams(query), ['ana', 'ben']);

  it('survives a round trip through the URL', () => {
    const dates = { from: '2026-12-01', to: '2026-12-31' };
    const filters = { q: '50% & up', category: 'food', paidBy: 'ben', ...dates } as const;
    assert.deepEqual(read(toQuery(filters)), filters);
    assert.equal(toQuery(none), '');
  });

  it('drops values a hand-edited link got wrong', () => {
    assert.deepEqual(read('q=%20&category=x&paidBy=zed&from=2026-13-01&to=x&other=1'), none);
    assert.equal(read(`q=${'a'.repeat(130)}`).q.length, 120);
    assert.equal(read('q=%20grab%20').q, 'grab');
  });

  it('accepts only real, complete dates', () => {
    assert.ok(isDate('2026-12-31'));
    assert.ok(isDate('2028-02-29'));
    for (const text of ['', '2026-12', '2026-13-01', '2026-02-29', '2026-12-32', '12/31/2026']) {
      assert.equal(isDate(text), false, text);
    }
  });

  it('says how many expenses are showing', () => {
    assert.equal(describeResults(0, false), 'No expenses match these filters.');
    assert.equal(describeResults(1, false), 'Showing 1 matching expense.');
    assert.equal(
      describeResults(20, true),
      'Showing 20 matching expenses. There are more to show.',
    );
  });
});

describe('pagePath', () => {
  it('adds paging to a path with or without a query', () => {
    assert.equal(pagePath('/a', 20), '/a?limit=20');
    assert.equal(pagePath('/a?q=x', 20, 40), '/a?q=x&limit=20&offset=40');
  });
});
