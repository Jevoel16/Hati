import { CATEGORIES, type Category } from './types.ts';

// The expense list's filters live in the URL, so a link or a reload keeps them.
// '' means the filter is off.
export type ExpenseFilters = {
  q: string;
  category: Category | '';
  paidBy: string;
  from: string;
  to: string;
};

export const NO_FILTERS: ExpenseFilters = { q: '', category: '', paidBy: '', from: '', to: '' };

export const MAX_SEARCH_LENGTH = 120;

export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  // Date turns 30 February into 2 March, so the text has to come back unchanged.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

// A hand-edited link can hold anything; what the API would refuse counts as off.
export function readFilters(params: URLSearchParams, memberIds: string[]): ExpenseFilters {
  const read = (name: string) => params.get(name) ?? '';
  const dateOrOff = (text: string) => (isDate(text) ? text : '');
  return {
    q: read('q').trim().slice(0, MAX_SEARCH_LENGTH),
    category: CATEGORIES.find((c) => c === read('category')) ?? '',
    paidBy: memberIds.includes(read('paidBy')) ? read('paidBy') : '',
    from: dateOrOff(read('from')),
    to: dateOrOff(read('to')),
  };
}

export function toQuery({ q, category, paidBy, from, to }: ExpenseFilters): string {
  const active = Object.entries({ q, category, paidBy, from, to }).filter(([, v]) => v !== '');
  return new URLSearchParams(active).toString();
}

export function describeResults(count: number, hasMore: boolean): string {
  if (count === 0) return 'No expenses match these filters.';
  const showing = `Showing ${count} matching ${count === 1 ? 'expense' : 'expenses'}.`;
  return hasMore ? `${showing} There are more to show.` : showing;
}
