import { useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { PasswordField, TextField } from '../components/Field.tsx';
import { FormError, RemoteView, Skeleton, SubmitButton } from '../components/States.tsx';
import { GitHubIcon, GoogleIcon } from '../components/ProviderIcons.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { Wordmark } from '../components/Wordmark.tsx';
import { api } from '../lib/api.ts';
import { useDocumentTitle, useRemote, useSubmission } from '../lib/hooks.ts';
import { useSession } from '../lib/session.tsx';
import type { Providers } from '../lib/types.ts';

const SAFE_NEXT_PATH = /^\/(?!\/)[\w\-/]*$/;

export default function SignIn() {
  const { state: session, refresh } = useSession();
  const [params] = useSearchParams();
  const [providers, reloadProviders] = useRemote<Providers>('/auth/providers');
  const [submission, run] = useSubmission();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const requested = params.get('next') ?? '';
  const next = SAFE_NEXT_PATH.test(requested) ? requested : '/groups';
  // Someone who opened an invite link lands here first, so say why.
  const invited = next.startsWith('/join/');
  useDocumentTitle(invited ? 'Join a group' : 'Sign in or create an account');

  if (session.status === 'success' && session.data) return <Navigate to={next} replace />;

  const signIn = (credentials: { email: string; password: string }) =>
    run(async () => {
      await api('POST', '/auth/sign-in', credentials);
      await refresh();
    });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void signIn({ email, password });
  };

  return (
    <>
      <main id="main" className="page auth stack">
        <div className="auth-top">
          <Link to="/" className="wordmark" reloadDocument>
            <Wordmark />
          </Link>
          <ThemeToggle />
        </div>
        {invited ? (
          <>
            <h1>You’re invited to a group</h1>
            <p>
              Sign in or create a free account to join it. Hati splits shared bills and shows who
              owes whom.
            </p>
          </>
        ) : (
          <h1>Sign in or create an account</h1>
        )}
        {params.get('error') === 'oauth' && (
          <p className="form-error" role="alert">
            That sign-in did not go through. Try again, or use another method.
          </p>
        )}
        <p className="muted">
          Signing in saves a cookie that keeps you signed in on this device until you sign out or go
          7 days without using Hati. See <a href="/privacy">Privacy</a>.
        </p>

        <RemoteView state={providers} onRetry={reloadProviders} skeleton={<Skeleton rows={2} />}>
          {(available) => (
            <div className="stack">
              {available.google && (
                <a className="button button--quiet" href={`/api/auth/google/start?next=${next}`}>
                  <GoogleIcon />
                  Continue with Google
                </a>
              )}
              {available.github && (
                <a className="button button--quiet" href={`/api/auth/github/start?next=${next}`}>
                  <GitHubIcon />
                  Continue with GitHub
                </a>
              )}
              {(available.google || available.github) && (
                <p className="muted">New here? Either button creates your account.</p>
              )}

              <p className="divider">or use your password</p>
              <form className="stack" onSubmit={onSubmit} noValidate>
                <TextField
                  label="Email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <PasswordField
                  label="Password"
                  autoComplete="current-password"
                  hint="Forgot it, or never set one? Continue with Google or GitHub, then set a new one on your account page within 10 minutes."
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <FormError state={submission} />
                <SubmitButton state={submission} busyLabel="Signing in…">
                  Sign in
                </SubmitButton>
              </form>
            </div>
          )}
        </RemoteView>
      </main>
      {/* Plain links: these are static pages outside the app's router. */}
      <footer className="page site-footer">
        <nav className="footer-nav" aria-label="About Hati">
          <a href="/how-it-works">How it works</a>
          <a href="/features">Features</a>
          <a href="/faq">Questions</a>
          <a href="/accessibility">Accessibility</a>
          <a href="/privacy">Privacy</a>
        </nav>
        <p>
          Built by <a href="https://github.com/Jevoel16">Sprucetrap</a>. Source-available under the{' '}
          <a href="https://github.com/Jevoel16/Hati/blob/main/LICENSE">Sprucetrap License</a>. Your
          theme choice is saved in this browser.
        </p>
      </footer>
    </>
  );
}
