import { CATEGORIES, type Category } from './types.ts';

// The expense list's filters live in the URL, so a link or a reload keeps them.
// '' means the filter is off.
export type ExpenseFilters = { q: string; category: Category | ''; paidBy: string; month: string };

export const MAX_SEARCH_LENGTH = 120;

export const isMonth = (text: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(text);

// A hand-edited link can hold anything; what the API would refuse counts as off.
export function readFilters(params: URLSearchParams, memberIds: string[]): ExpenseFilters {
  const paidBy = params.get('paidBy') ?? '';
  const month = params.get('month') ?? '';
  return {
    q: (params.get('q') ?? '').trim().slice(0, MAX_SEARCH_LENGTH),
    category: CATEGORIES.find((c) => c === params.get('category')) ?? '',
    paidBy: memberIds.includes(paidBy) ? paidBy : '',
    month: isMonth(month) ? month : '',
  };
}

export function toQuery({ q, category, paidBy, month }: ExpenseFilters): string {
  const active = Object.entries({ q, category, paidBy, month }).filter(([, value]) => value !== '');
  return new URLSearchParams(active).toString();
}

export function describeResults(count: number, hasMore: boolean): string {
  if (count === 0) return 'No expenses match these filters.';
  const showing = `Showing ${count} matching ${count === 1 ? 'expense' : 'expenses'}.`;
  return hasMore ? `${showing} There are more to show.` : showing;
}
