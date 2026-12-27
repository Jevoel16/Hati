import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api.ts';
import { useSubmission } from '../lib/hooks.ts';
import { useSession } from '../lib/session.tsx';
import type { User } from '../lib/types.ts';
import { Dialog } from './Dialog.tsx';
import { SetupForm } from './SetupForm.tsx';
import { ErrorState, Skeleton } from './States.tsx';
import { ThemeToggle, useTheme } from './ThemeToggle.tsx';
import { TourProvider } from './Tour.tsx';
import { Wordmark } from './Wordmark.tsx';

// Wraps every signed-in page. Which screen shows depends on the session and account state:
// loading, failed, signed out, account setup still to finish, or the page itself.
function renderPage(user: User) {
  switch (user.status) {
    case 'password_pending':
      return (
        <Dialog title="Finish setting up your account" dismissable={false}>
          <p>You signed in with Google or GitHub as {user.email}. Choose a username to finish.</p>
          <SetupForm offerPassword />
        </Dialog>
      );
    case 'username_pending':
      return (
        <Dialog title="Choose a username" dismissable={false}>
          <p>Hati now gives every account a username. Pick yours to continue.</p>
          <SetupForm offerPassword={false} />
        </Dialog>
      );
    case 'active':
      return <Outlet />;
  }
}

export function Layout() {
  const { state, refresh } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [signingOut, run] = useSubmission();
  const theme = useTheme();

  if (state.status === 'loading') {
    return (
      <div className="page">
        <main id="main">
          <Skeleton hero />
        </main>
      </div>
    );
  }
  if (state.status === 'failed') {
    return (
      <div className="page">
        <main id="main">
          <ErrorState message={state.message} onRetry={() => void refresh()} />
        </main>
      </div>
    );
  }
  if (!state.data) {
    return <Navigate to={`/sign-in?next=${location.pathname}`} replace />;
  }
  const { user } = state.data;
  // Phones show only the first name so the header stays on one line.
  const [firstName, ...restOfName] = user.name.split(' ');

  const signOut = async () => {
    const signedOut = await run(() =>
      api<void>('POST', '/auth/sign-out').catch((error: unknown) => {
        // 401: the session had already ended, which is what they asked for.
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }),
    );
    if (!signedOut) return;
    await refresh();
    navigate('/sign-in');
  };

  return (
    <TourProvider user={user}>
      <div className="page">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="shell-header">
          <Link to="/groups" className="wordmark">
            <Wordmark />
          </Link>
          <nav aria-label="Account">
            <ThemeToggle {...theme} />
            <Link to="/account" className="button button--link account-link">
              {firstName}
              {restOfName.length > 0 && <span className="name-rest"> {restOfName.join(' ')}</span>}
            </Link>
            <button
              type="button"
              className="button button--quiet"
              disabled={signingOut.status === 'submitting'}
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </nav>
        </header>
        <div role="alert">
          {signingOut.status === 'failed' && (
            <p className="form-error">You’re still signed in. {signingOut.message}</p>
          )}
        </div>
        {/* tabIndex lets the skip link and the closing tour move focus here. */}
        <main id="main" tabIndex={-1}>
          {renderPage(user)}
        </main>
        {/* Plain links: these are static pages outside the app's router. */}
        <footer className="site-footer">
          <nav className="footer-nav" aria-label="About Hati">
            <a href="/how-it-works">How it works</a>
            <a href="/features">Features</a>
            <a href="/faq">Questions</a>
            <a href="/accessibility">Accessibility</a>
            <a href="/privacy">Privacy</a>
          </nav>
          <p>
            Built by <a href="https://github.com/Jevoel16">Sprucetrap</a>. Source-available under
            the <a href="https://github.com/Jevoel16/Hati/blob/main/LICENSE">Sprucetrap License</a>.
            Your theme choice is saved in this browser.
          </p>
          <ThemeToggle {...theme} />
        </footer>
      </div>
    </TourProvider>
  );
}
