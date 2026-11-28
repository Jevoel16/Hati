import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { currencySymbol } from '../lib/money.ts';
import { CURRENCIES, type Currency } from '../lib/types.ts';

type Common = { label: string; error?: string; hint?: string };

function Wrapper({
  id,
  label,
  error,
  hint,
  children,
}: Common & { id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && (
        <span id={`${id}-hint`} className="muted">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

const describedBy = (id: string, { error, hint }: Common) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

export function TextField(props: Common & InputHTMLAttributes<HTMLInputElement>) {
  const { label, error, hint, ...input } = props;
  const id = useId();
  return (
    <Wrapper id={id} label={label} error={error} hint={hint}>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, props)}
        {...input}
      />
    </Wrapper>
  );
}

// A password input with a Show button, so people can check what they typed.
export function PasswordField(props: Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { label, error, hint, ...input } = props;
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <Wrapper id={id} label={label} error={error} hint={hint}>
      <div className="password-input">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, props)}
          {...input}
        />
        <button
          type="button"
          className="button button--link"
          aria-label={`Show ${label.toLowerCase()}`}
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          Show
        </button>
      </div>
    </Wrapper>
  );
}

export function SelectField(
  props: Common & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode },
) {
  const { label, error, hint, children, ...select } = props;
  const id = useId();
  return (
    <Wrapper id={id} label={label} error={error} hint={hint}>
      <select id={id} aria-describedby={describedBy(id, props)} {...select}>
        {children}
      </select>
    </Wrapper>
  );
}

// Used when a group is created and in its settings until the first expense.
export function CurrencyField({
  value,
  onChange,
  error,
}: {
  value: Currency;
  onChange: (currency: Currency) => void;
  error?: string;
}) {
  return (
    <SelectField
      label="Currency"
      hint="Every amount in the group uses it. Payment QRs work in peso groups only."
      value={value}
      onChange={(e) => onChange(e.target.value as Currency)}
      error={error}
    >
      {(Object.keys(CURRENCIES) as Currency[]).map((code) => (
        <option key={code} value={code}>
          {CURRENCIES[code]} ({currencySymbol(code)})
        </option>
      ))}
    </SelectField>
  );
}
