import {
  createContext,
  useContext,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.ts';
import { tourReducer, type Tour, type TourEvent } from '../lib/machines.ts';
import { useSession } from '../lib/session.tsx';
import type { User } from '../lib/types.ts';

const STEPS = [
  {
    title: 'Start a group',
    body: 'Hati means to split. Make a group for a household, trip or team, pick its currency, then share the invite link or QR code.',
  },
  {
    title: 'Add an expense',
    body: 'Inside a group, Add expense records who paid and splits it equally, by exact amounts or by percentage.',
  },
  {
    title: 'Read the balances',
    body: 'The Balances tab says who is owed and who owes, and updates the moment someone adds something.',
  },
  {
    title: 'Settle up',
    body: 'Fewest payments lists the transfers that clear the group. Pay, then Mark as paid with the reference number, and the payee confirms it. In peso groups, Show QR fills in the exact amount.',
  },
] as const;

const SPLIT_CHOICES = ['Equally', 'Exact amounts', 'By percentage'] as const;
type SplitChoice = (typeof SPLIT_CHOICES)[number];

const splitDescriptions: Record<SplitChoice, string> = {
  Equally: 'Hati divides the bill evenly between everyone.',
  'Exact amounts': 'Enter the amount each person owes.',
  'By percentage': 'Set each person’s share as a percentage.',
};

const TourContext = createContext<(() => void) | null>(null);

// For the Account page's "Replay the tour" button.
export function useReplayTour(): () => void {
  const replay = useContext(TourContext);
  if (!replay) throw new Error('useReplayTour must be used inside TourProvider.');
  return replay;
}

export function TourProvider({ user, children }: { user: User; children: ReactNode }) {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [tour, dispatch] = useReducer(
    (state: Tour, event: TourEvent) => tourReducer(state, event, STEPS.length),
    { status: 'idle' },
  );
  const restoreMainFocus = useRef(false);

  // First visit only; once seen, the tour starts again only from the Account page.
  useEffect(() => {
    if (user.status === 'active' && !user.onboarded) dispatch('start');
  }, [user.status, user.onboarded]);

  useEffect(() => {
    if (tour.status === 'showing') {
      restoreMainFocus.current = true;
    } else if (restoreMainFocus.current) {
      restoreMainFocus.current = false;
      document.getElementById('main')?.focus();
    }
  }, [tour.status]);

  const send = (event: TourEvent) => {
    const next = tourReducer(tour, event, STEPS.length);
    dispatch(event);
    if (next.status === 'done' || next.status === 'skipped') {
      if (!user.onboarded) void api('POST', '/auth/onboarded').then(refresh, () => {});
    }
  };
  const replay = () => {
    navigate('/groups');
    dispatch('replay');
  };

  return (
    <TourContext.Provider value={replay}>
      {children}
      {tour.status === 'showing' && <TourPanel step={tour.step} send={send} />}
    </TourContext.Provider>
  );
}

function TourPanel({ step, send }: { step: number; send: (event: TourEvent) => void }) {
  const { title, body } = STEPS[step]!;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const isLast = step === STEPS.length - 1;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  return (
    <dialog
      ref={dialogRef}
      className="tour-dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault();
        send('skip');
      }}
    >
      <div className="tour">
        <section className="tour-copy">
          <p className="tour-count" aria-live="polite">
            Step {step + 1} of {STEPS.length}
          </p>
          <div className="tour-progress" aria-hidden="true">
            {STEPS.map((item, index) => (
              <span key={item.title} className={index <= step ? 'is-current' : undefined} />
            ))}
          </div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
          <p id={bodyId}>{body}</p>
        </section>

        <TourPreview step={step} />

        <div className="row row--between tour-actions">
          <button type="button" className="button button--link" onClick={() => send('skip')}>
            Skip tour
          </button>
          <span className="row">
            {step > 0 && (
              <button type="button" className="button button--quiet" onClick={() => send('back')}>
                Back
              </button>
            )}
            <button type="button" className="button" onClick={() => send('next')}>
              {isLast ? 'Finish' : 'Next'}
            </button>
          </span>
        </div>
      </div>
    </dialog>
  );
}

function DemoQr() {
  return (
    <svg className="tour-demo-qr" viewBox="0 0 21 21" aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M0 0h7v7H0zm2 2v3h3V2zM14 0h7v7h-7zm2 2v3h3V2zM0 14h7v7H0zm2 2v3h3v-3zM8 0h2v2H8zm3 2h2v2h-2zm-3 3h2v2H8zm4 0h2v2h-2zm2 3h2v2h-2zm3-1h2v2h-2zm-9 2h2v2H8zm3 1h2v2h-2zm3 1h2v2h-2zm4-1h2v2h-2zM8 15h2v2H8zm3-2h2v2h-2zm0 5h2v2h-2zm3-2h2v2h-2zm3 3h2v2h-2z"
      />
    </svg>
  );
}

function TourPreview({ step }: { step: number }) {
  const [split, setSplit] = useState<SplitChoice>('Equally');

  return (
    <div className="tour-preview">
      <div className="tour-preview-header">
        <span className="tour-preview-brand">
          <span className="tour-preview-mark" aria-hidden="true">
            H
          </span>
          Hati
        </span>
        <span className="tour-preview-context">Example · Weekend in Baguio</span>
      </div>

      {step === 0 && (
        <div className="tour-preview-content">
          <p className="tour-preview-kicker">NEW GROUP</p>
          <div className="tour-preview-card">
            <div className="tour-demo-field">
              <span className="tour-demo-label">Group name</span>
              <strong>Weekend in Baguio</strong>
            </div>
            <div className="tour-demo-field">
              <span className="tour-demo-label">Currency</span>
              <strong>PHP · Philippine peso</strong>
            </div>
            <span className="tour-demo-action" aria-hidden="true">
              Create group
            </span>
          </div>
          <div className="tour-preview-invite">
            <span className="tour-demo-label">THEN INVITE YOUR GROUP</span>
            <strong>Share a link or QR code</strong>
            <div className="tour-preview-invite-row">
              <code>hati.app/join/BA6U2U2K</code>
              <DemoQr />
            </div>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="tour-preview-content">
          <p className="tour-preview-kicker">ADD EXPENSE</p>
          <div className="tour-preview-card">
            <div className="tour-demo-field">
              <span className="tour-demo-label">What was it?</span>
              <strong>Groceries</strong>
            </div>
            <div className="tour-demo-columns">
              <div className="tour-demo-field">
                <span className="tour-demo-label">Amount</span>
                <strong>₱3,240.00</strong>
              </div>
              <div className="tour-demo-field">
                <span className="tour-demo-label">Paid by</span>
                <strong>You</strong>
              </div>
            </div>
            <div>
              <span className="tour-demo-label">Split this bill</span>
              <div className="tour-demo-choices" role="group" aria-label="Example split options">
                {SPLIT_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    className="tour-demo-choice"
                    aria-pressed={split === choice}
                    onClick={() => setSplit(choice)}
                  >
                    {choice}
                  </button>
                ))}
              </div>
              <p className="tour-demo-hint" aria-live="polite">
                {splitDescriptions[split]}
              </p>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="tour-preview-content">
          <div className="tour-preview-section-heading">
            <strong>Everyone’s balance</strong>
            <span className="tour-demo-live">Live</span>
          </div>
          <ul className="tour-demo-list" role="list">
            <li>
              <span className="tour-demo-person">
                <span className="tour-demo-avatar">Y</span>
                <strong>You</strong>
              </span>
              <span className="tour-demo-amount owed">Owed ₱2,416.50</span>
            </li>
            <li>
              <span className="tour-demo-person">
                <span className="tour-demo-avatar">B</span>
                <strong>Bea</strong>
              </span>
              <span className="tour-demo-amount owes">Owes ₱800.00</span>
            </li>
            <li>
              <span className="tour-demo-person">
                <span className="tour-demo-avatar">C</span>
                <strong>Carlo</strong>
              </span>
              <span className="tour-demo-amount owes">Owes ₱1,616.50</span>
            </li>
          </ul>
          <p className="tour-preview-note">Balances refresh when anyone adds an expense.</p>
        </div>
      )}

      {step === 3 && (
        <div className="tour-preview-content">
          <p className="tour-preview-kicker">FEWEST PAYMENTS TO SETTLE UP</p>
          <div className="tour-preview-card">
            <div className="tour-demo-settlement">
              <div>
                <strong>Bea pays you</strong>
                <span className="tour-demo-label">to settle her balance</span>
              </div>
              <strong>₱800.00</strong>
            </div>
            <div className="tour-demo-settlement-actions" aria-hidden="true">
              <span>Show QR</span>
              <span>Mark as paid</span>
            </div>
            <div className="tour-demo-qr-row">
              <DemoQr />
              <p>
                <strong>QR includes the exact amount</strong>
                <span>They confirm after you pay.</span>
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
