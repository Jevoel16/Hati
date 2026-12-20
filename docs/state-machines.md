# State machines

Every machine has one status field, one transition function and tests for each allowed transition plus at least one rejected one. Anything not in a table is rejected (server) or ignored (client).

## Account

- **Owner:** `server/src/domain/machines.ts` (`transitionAccount`), used by `server/src/services/auth.ts`
- **Stored as:** `users.status` (`ENUM`); `password_hash` is missing only in `password_pending`, `username` is set only in `active`

| State              | Event              | Next state |
| ------------------ | ------------------ | ---------- |
| `password_pending` | `setup_completed`  | `active`   |
| `username_pending` | `username_set`     | `active`   |
| `active`           | `password_changed` | `active`   |
| any but `deleted`  | `deleted`          | `deleted`  |

A new Google or GitHub account starts in `password_pending` and finishes setup with a username and a password together. Accounts made before usernames existed were moved to `username_pending` by migration 002 and only choose a username. `deleted` is final: the row is kept with its personal data erased (`DELETE /auth/account`), so the account can never sign in again. Until an account is `active` it can only read its profile, finish setup (`POST /auth/setup`) and sign out; every other route returns `403 setup_required` (`requireActive`).

## Group membership

- **Owner:** `server/src/domain/machines.ts` (`transitionMember`), used by `server/src/services/groups.ts`
- **Stored as:** `group_members.status` (`ENUM`)

| State    | Event    | Next state |
| -------- | -------- | ---------- |
| `active` | `leave`  | `left`     |
| `active` | `remove` | `left`     |
| `left`   | `rejoin` | `active`   |

Guards checked before `leave` and `remove`: the balance is zero, and the group keeps at least one admin.

## Payment

- **Owner:** `server/src/domain/machines.ts` (`initialPaymentStatus`, `transitionPayment`), used by `server/src/services/ledger.ts`
- **Stored as:** `settlements.status` (`ENUM`); only `confirmed` rows count toward balances, plans and reports
- **Rendered by:** `PaymentStatus` in `web/src/pages/group/Tabs.tsx`, an exhaustive `switch`

| State     | Event                  | Next state  | Who                                       |
| --------- | ---------------------- | ----------- | ----------------------------------------- |
| (new)     | `recorded_by_payer`    | `pending`   | payer (reference number required), admin  |
| (new)     | `recorded_by_receiver` | `confirmed` | receiver (cash or transfer), admin        |
| `pending` | `confirm`              | `confirmed` | receiver; an admin once the receiver left |
| `pending` | `reject`               | `rejected`  | same as `confirm`                         |

`confirmed` and `rejected` are final; reviewing either again answers `409`. Cash has no reference number, so a payer can't record it.

## Remote data (client)

- **Owner:** `web/src/lib/machines.ts` (`remoteReducer`), used by `useRemote` and `usePagedList`
- **Rendered by:** `RemoteView`, an exhaustive `switch` with one screen per state

| State     | Event                     | Next state                     |
| --------- | ------------------------- | ------------------------------ |
| `loading` | `loaded`                  | `success` (with `data`)        |
| `loading` | `failed`                  | `failed` (with `message`)      |
| `success` | `loaded`                  | `success` (new `data`)         |
| `success` | `failed`                  | `success` (keeps showing data) |
| `success` | `failed` with `not_found` | `failed` (access was lost)     |
| `failed`  | `reload`                  | `loading`                      |
| `failed`  | `loaded`                  | `success`                      |

## Load more (client)

- **Owner:** `web/src/lib/machines.ts` (`moreReducer`), used by `usePagedList`
- **Rendered by:** `LoadMore` in `web/src/pages/group/Tabs.tsx` (button label and error message)

| State            | Event    | Next state                |
| ---------------- | -------- | ------------------------- |
| `idle`, `failed` | `start`  | `loading`                 |
| `loading`        | `loaded` | `idle`                    |
| `loading`        | `failed` | `failed` (with `message`) |
| any              | `reset`  | `idle`                    |

A refresh of the first page sends `reset` and cancels the next-page request, so its older items can't overwrite the new page. A `not_found` failure still fails the whole list through the remote data machine (access was lost).

## Form submission (client)

- **Owner:** `web/src/lib/machines.ts` (`submissionReducer`), used by `useSubmission`

| State        | Event       | Next state                          |
| ------------ | ----------- | ----------------------------------- |
| `editing`    | `submit`    | `submitting`                        |
| `submitting` | `succeeded` | `editing`                           |
| `submitting` | `failed`    | `failed` (with `message`, `fields`) |
| `failed`     | `submit`    | `submitting`                        |

A second `submit` while `submitting` is ignored, so a double click cannot save twice.

## Live connection (client)

- **Owner:** `web/src/lib/machines.ts` (`liveTransition`), used by `useLive`

| State          | Event     | Next state     |
| -------------- | --------- | -------------- |
| `connecting`   | `opened`  | `open`         |
| `connecting`   | `dropped` | `reconnecting` |
| `open`         | `dropped` | `reconnecting` |
| `reconnecting` | `opened`  | `open`         |
| `reconnecting` | `dropped` | `reconnecting` |
| any but closed | `denied`  | `closed`       |
| any but closed | `stopped` | `closed`       |

`closed` is final. Each `reconnecting` state schedules a retry after 1 s, 2 s, 4 s and so on, capped at 15 s.

## QR scan (client)

- **Owner:** `web/src/lib/machines.ts` (`scanReducer`), used by `web/src/components/QrScanner.tsx`
- **Rendered by:** an exhaustive `switch` on the status for the dialog's message

| State                             | Event         | Next state                  |
| --------------------------------- | ------------- | --------------------------- |
| `requesting`                      | `granted`     | `scanning`                  |
| `requesting`                      | `denied`      | `denied`                    |
| `requesting`                      | `unsupported` | `unsupported`               |
| `requesting`, `scanning`          | `failed`      | `failed` (with `message`)   |
| any but `found`                   | `decoded`     | `found` (with `text`)       |
| `denied`, `unsupported`, `failed` | `failed`      | `failed` (a photo had none) |
| `denied`, `unsupported`, `failed` | `retry`       | `requesting`                |

`found` is final. The camera runs only in `requesting` and `scanning`; leaving them stops its tracks. A photo or screenshot can be decoded from every state except `found`, so a blocked camera never blocks scanning.

## Guided tour (client)

- **Owner:** `web/src/lib/machines.ts` (`tourReducer`), used by `web/src/components/Tour.tsx`
- **Stored as:** only the outcome, `users.onboarded_at` (set the first time the tour is finished or skipped; see decision 18)

| State                  | Event             | Next state             |
| ---------------------- | ----------------- | ---------------------- |
| `idle`                 | `start`, `replay` | `showing` (step 0)     |
| `showing` (step n)     | `next`            | `showing` (step n + 1) |
| `showing` (last step)  | `next`            | `done`                 |
| `showing` (step n > 0) | `back`            | `showing` (step n − 1) |
| `showing`              | `skip`            | `skipped`              |
| `done`, `skipped`      | `replay`          | `showing` (step 0)     |

`start` fires once, for an active account that has not seen the tour. Escape sends `skip`, unless a dialog is open. Leaving `showing` for `done` or `skipped` saves the outcome with `POST /auth/onboarded` and moves focus to the page.

## Page shell (client)

`web/src/components/Layout.tsx` picks one screen from the session and account state: loading, failed, signed out (redirect to sign-in), `password_pending` (username and password dialog), `username_pending` (username dialog) or the page, with an exhaustive `switch` on the account status.

## Audit, 2026-12-20

Searched the server, the web app and the migrations for flag groups, status strings compared across files, nullable columns used as state and boolean columns. Every machine above is explicit. Two small implicit ones remain in the web app, not yet converted:

| Where                                    | Flags                                      | Impossible combination today                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usePagedList` in `web/src/lib/hooks.ts` | `loadingMore` beside the `Remote` status   | A refresh while "Load more" is in flight can be overwritten by the old items plus the next page when the slower request lands. A failed "Load more" keeps the list with no message, so the user can't tell it failed. |
| `Account` in `web/src/pages/Other.tsx`   | `saved` beside `PasswordForm`'s submission | "Password changed" stays on screen after a later attempt fails, next to that attempt's error.                                                                                                                         |

Checked and left as they are:

- `settlements.reviewed_at` is set only by the `confirm` and `reject` transitions (`server/src/data/ledger.ts`), so it exists only in `confirmed` and `rejected`. It is a timestamp, not state.
- `users.onboarded_at` is the stored outcome of the guided tour (decision 18), a single on/off value.
- The `scanning`, `open` and `shown` booleans in the pages open one dialog or reveal one field, with no dependent state.
- Expenses and groups have no lifecycle: they are created, edited and hard-deleted.
