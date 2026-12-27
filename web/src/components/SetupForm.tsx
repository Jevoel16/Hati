import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import { useSubmission } from '../lib/hooks.ts';
import { useSession } from '../lib/session.tsx';
import { PasswordField, TextField } from './Field.tsx';
import { fieldError, focusFirstError, FormError, SubmitButton } from './States.tsx';

const MIN_LENGTH = 10;
const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
const USERNAME_HINT = '3 to 20 lowercase letters, numbers or underscores. It cannot be changed.';

// Account setup: a username always, and a first password for anyone who wants a second way in.
export function SetupForm({ offerPassword }: { offerPassword: boolean }) {
  const { refresh } = useSession();
  const [submission, run] = useSubmission();
  const [username, setUsername] = useState('');
  const [addingPassword, setAddingPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [localError, setLocalError] = useState<{
    username?: string;
    password?: string;
    repeat?: string;
  }>({});

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const name = username.trim().toLowerCase();
    // Fields left empty mean no password, even when they are showing.
    const wantsPassword = password !== '' || repeat !== '';
    const errors = {
      username: USERNAME_PATTERN.test(name) ? undefined : USERNAME_HINT,
      password:
        wantsPassword && password.length < MIN_LENGTH
          ? `Use at least ${MIN_LENGTH} characters.`
          : undefined,
      repeat: wantsPassword && password !== repeat ? 'The two passwords do not match.' : undefined,
    };
    setLocalError(errors);
    if (errors.username || errors.password || errors.repeat) {
      return focusFirstError(event.currentTarget);
    }

    const saved = await run(() =>
      api('POST', '/auth/setup', {
        username: name,
        password: wantsPassword ? password : undefined,
      }),
    );
    if (saved) await refresh();
  };

  return (
    <form className="stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <TextField
        label="Username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={20}
        hint={USERNAME_HINT}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        error={localError.username ?? fieldError(submission, 'username')}
      />
      {offerPassword && !addingPassword && (
        <button
          type="button"
          className="button button--link"
          onClick={() => setAddingPassword(true)}
        >
          Add a password too (optional)
        </button>
      )}
      {addingPassword && (
        <>
          <PasswordField
            label="Password (optional)"
            autoComplete="new-password"
            hint={`At least ${MIN_LENGTH} characters. Lets you sign in with your email as well.`}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={localError.password ?? fieldError(submission, 'password')}
          />
          <PasswordField
            label="Repeat password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            error={localError.repeat}
          />
        </>
      )}
      <FormError state={submission} />
      <div className="dialog-actions">
        <SubmitButton state={submission}>Save and continue</SubmitButton>
      </div>
    </form>
  );
}
