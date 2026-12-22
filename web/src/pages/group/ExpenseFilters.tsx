import { useEffect, useRef, useState } from 'react';
import { SelectField, TextField } from '../../components/Field.tsx';
import {
  isDate,
  MAX_SEARCH_LENGTH,
  NO_FILTERS,
  toQuery,
  type ExpenseFilters,
} from '../../lib/expenseFilters.ts';
import { formatDay, formatShortDay, todayIso } from '../../lib/money.ts';
import { CATEGORIES, type Category, type Member } from '../../lib/types.ts';

const TYPING_PAUSE_MS = 300;

// Holds what is being typed and commits it after a pause. A value that changes from outside
// (Back, a link) replaces the draft; the field's own commits don't, so typing is never undone.
function SearchField({
  value,
  autoFocus,
  onCommit,
}: {
  value: string;
  autoFocus: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  const committed = useRef(value);
  // Always the latest callback, so a select changed during the pause is not overwritten.
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    setText(value);
  }, [value]);

  useEffect(() => {
    const next = text.trim();
    if (next === committed.current) return;
    const timer = window.setTimeout(() => {
      committed.current = next;
      onCommitRef.current(next);
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <TextField
      label="Search"
      type="search"
      maxLength={MAX_SEARCH_LENGTH}
      autoFocus={autoFocus}
      value={text}
      onChange={(e) => setText(e.target.value)}
    />
  );
}

// A button that shows the picked date and opens the browser's own date picker. It takes far
// less room than a date input, with its mm/dd/yyyy and icon.
function DateButton({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const open = () => {
    try {
      input.current?.showPicker();
    } catch {
      // Older browsers can't open the picker from a script; phones open it on focus.
      input.current?.focus();
    }
  };

  return (
    <div className="field date-button">
      <span className="legend" aria-hidden="true">
        {label}
      </span>
      <div className="date-button-box">
        <button
          type="button"
          className="button button--quiet"
          aria-label={`${label} date: ${value ? formatDay(value) : 'any'}`}
          onClick={open}
        >
          {value ? formatShortDay(value) : 'Any'}
        </button>
        {/* Invisible, but laid out under the button so that the picker opens there. */}
        <input
          ref={input}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          min={min}
          max={max}
          value={value}
          onChange={({ target }) => {
            if (target.value === '' || isDate(target.value)) onChange(target.value);
          }}
        />
      </div>
    </div>
  );
}

export function ExpenseFilterBar({
  filters,
  members,
  onChange,
}: {
  filters: ExpenseFilters;
  members: Member[];
  onChange: (filters: ExpenseFilters) => void;
}) {
  // Counts presses of Clear: a new key drops whatever was still being typed.
  const [clears, setClears] = useState(0);
  const clear = () => {
    setClears((n) => n + 1);
    onChange(NO_FILTERS);
  };
  const current = members.filter((m) => m.status === 'active');
  const left = members.filter((m) => m.status === 'left');

  return (
    <div className="stack stack--sm" role="search" aria-label="Expenses">
      <div className="filter-bar">
        <SearchField
          key={clears}
          // The Clear button is gone after it is pressed, so focus moves here.
          autoFocus={clears > 0}
          value={filters.q}
          onCommit={(q) => onChange({ ...filters, q })}
        />
        <SelectField
          label="Category"
          value={filters.category}
          onChange={(e) => onChange({ ...filters, category: e.target.value as Category | '' })}
        >
          <option value="">Any</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c[0]!.toUpperCase() + c.slice(1)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Paid by"
          value={filters.paidBy}
          onChange={(e) => onChange({ ...filters, paidBy: e.target.value })}
        >
          <option value="">Anyone</option>
          {current.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
          {left.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name} (left)
            </option>
          ))}
        </SelectField>
        <DateButton
          label="From"
          max={filters.to || todayIso()}
          value={filters.from}
          onChange={(from) => onChange({ ...filters, from })}
        />
        <DateButton
          label="To"
          min={filters.from || undefined}
          max={todayIso()}
          value={filters.to}
          onChange={(to) => onChange({ ...filters, to })}
        />
      </div>
      {toQuery(filters) !== '' && (
        <div>
          <button type="button" className="button button--link" onClick={clear}>
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
