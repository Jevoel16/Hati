import { useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { SelectField, TextField } from '../../components/Field.tsx';
import { fieldError, focusFirstError, FormError, SubmitButton } from '../../components/States.tsx';
import { api } from '../../lib/api.ts';
import { useSubmission } from '../../lib/hooks.ts';
import {
  currencySymbol,
  parseAmount,
  sampleAmount,
  todayIso,
  toAmountInput,
} from '../../lib/money.ts';
import { useUser } from '../../lib/session.tsx';
import type { Group, Payment } from '../../lib/types.ts';

type Method = 'transfer' | 'cash';

export function PaymentForm({
  group,
  prefill,
  onClose,
  onSaved,
}: {
  group: Group;
  prefill?: Payment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const me = useUser();
  const { currency } = group;
  const [submission, run] = useSubmission();
  // The server refuses a new payment with someone who left, so they aren't offered.
  const current = group.members.filter((m) => m.status === 'active');
  const others = current.filter((m) => m.userId !== me.id);
  const [fromUser, setFromUser] = useState(prefill?.fromUser ?? me.id);
  const [toUser, setToUser] = useState(prefill?.toUser ?? others[0]?.userId ?? '');
  const [amount, setAmount] = useState(
    prefill ? toAmountInput(prefill.amountCentavos, currency) : '',
  );
  const [settledOn, setSettledOn] = useState(todayIso());
  const [method, setMethod] = useState<Method>('transfer');
  const [referenceNo, setReferenceNo] = useState('');
  const [amountError, setAmountError] = useState<string>();
  const [referenceError, setReferenceError] = useState<string>();

  // Same rules as the server: whoever got the money can mark it paid, cash included. A payer's
  // transfer waits for the receiver, who checks the reference number in their own app.
  const iReceived = toUser === me.id;
  const cashAllowed = iReceived || (group.role === 'admin' && fromUser !== me.id);
  const paidBy = cashAllowed ? method : 'transfer';
  const needsReference = paidBy === 'transfer' && !iReceived;
  const receiverName = group.members.find((m) => m.userId === toUser)?.name ?? 'the receiver';

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const amountCentavos = parseAmount(amount, currency);
    const reference = paidBy === 'transfer' ? referenceNo.trim() : '';
    const missingReference = needsReference && !reference;
    setAmountError(amountCentavos ? undefined : `Enter an amount, like ${sampleAmount(currency)}.`);
    setReferenceError(missingReference ? 'Add the reference number from the receipt.' : undefined);
    if (!amountCentavos || missingReference) return focusFirstError(event.currentTarget);
    void run(() =>
      api('POST', `/groups/${group.id}/settlements`, {
        fromUser,
        toUser,
        amountCentavos,
        settledOn,
        referenceNo: reference || null,
      }),
    ).then((ok) => ok && onSaved());
  };

  const options = current.map((m) => (
    <option key={m.userId} value={m.userId}>
      {m.userId === me.id ? `${m.name} (you)` : m.name}
    </option>
  ));

  return (
    <Dialog title="Record a payment" onClose={onClose}>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <p className="muted">
          Hati does not move money. Record a payment after it has been made in cash or by transfer.
        </p>
        <SelectField
          label="Who paid"
          value={fromUser}
          onChange={(e) => setFromUser(e.target.value)}
        >
          {options}
        </SelectField>
        <SelectField
          label="Who received it"
          value={toUser}
          onChange={(e) => setToUser(e.target.value)}
          error={fieldError(submission, 'toUser')}
        >
          {options}
        </SelectField>
        <TextField
          label={`Amount (${currencySymbol(currency)})`}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={amountError ?? fieldError(submission, 'amountCentavos')}
        />
        <fieldset className="stack stack--sm">
          <legend className="legend">How was it paid?</legend>
          <div className="choice-row">
            <label className="choice">
              <input
                type="radio"
                name="payment-method"
                checked={paidBy === 'transfer'}
                onChange={() => setMethod('transfer')}
              />
              GCash, Maya or bank
            </label>
            <label className="choice">
              <input
                type="radio"
                name="payment-method"
                checked={paidBy === 'cash'}
                disabled={!cashAllowed}
                onChange={() => setMethod('cash')}
              />
              Cash
            </label>
          </div>
          {!cashAllowed && (
            <p className="muted">Paid in cash? {receiverName} marks it as paid on their side.</p>
          )}
        </fieldset>
        {paidBy === 'transfer' && (
          <TextField
            label={needsReference ? 'Reference number' : 'Reference number (optional)'}
            autoComplete="off"
            spellCheck={false}
            value={referenceNo}
            onChange={(e) => setReferenceNo(e.target.value)}
            hint={
              needsReference
                ? `On your receipt. ${receiverName} checks it before the payment counts.`
                : undefined
            }
            error={referenceError ?? fieldError(submission, 'referenceNo')}
          />
        )}
        <TextField
          label="Date"
          type="date"
          value={settledOn}
          max={todayIso()}
          onChange={(e) => setSettledOn(e.target.value)}
          error={fieldError(submission, 'settledOn')}
        />
        <FormError state={submission} />
        <div className="dialog-actions">
          <button type="button" className="button button--quiet" onClick={onClose}>
            Cancel
          </button>
          <SubmitButton state={submission}>
            {needsReference ? `Ask ${receiverName} to confirm` : 'Mark as paid'}
          </SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
