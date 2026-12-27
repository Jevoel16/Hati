# Decisions

Short records of the choices that are not obvious from the code.

## 1. Everything on Vercel, including the WebSocket

- **Problem:** the proposal put the API on Render, whose free server sleeps after 15 idle minutes and takes up to a minute to wake.
- **Options:** Vercel for the site + Render for the API; everything on Vercel.
- **Choice:** everything on Vercel. Vercel Functions accept WebSocket connections (public beta since June 2026), so the site, API and socket share one origin.
- **Trade-off:** it is a beta, and a connection is closed when the function reaches its maximum duration (300 s on the Hobby plan). The client treats a close as normal: it reconnects with backoff and refetches. One origin also means the session cookie is first-party and no CORS is needed.

## 2. TiDB instead of PostgreSQL

- **Problem:** the proposal named PostgreSQL; the team already uses TiDB.
- **Choice:** TiDB Cloud Serverless through `mysql2`.
- **Trade-off:** TiDB has no triggers and no `LISTEN/NOTIFY`, and enforces `CHECK` only when a server setting is on. So the "shares add up to the amount" rule is enforced in code and re-checked from the stored rows before each transaction commits, statuses use `ENUM` columns (always enforced), and live updates use polling (decision 3).

## 3. Live updates by polling a small events table

- **Problem:** serverless instances do not share memory, so the instance that saves an expense cannot reach sockets held by another instance.
- **Options:** Redis pub/sub (a new service and dependency); a third-party realtime service; polling the database.
- **Choice:** every write inserts a row into `group_events` in the same transaction. Each instance that has subscribers polls that table once a second and forwards new events to its own sockets.
- **Trade-off:** up to about a second of delay and one small indexed query per second per busy instance. The poll looks back 5 seconds and de-duplicates by id, because TiDB auto-increment ids are unique but not strictly increasing, and a slow commit must not be missed.

## 4. The socket says "changed", not what changed

- **Choice:** the WebSocket message is `{ type: "changed", groupId, action }`. The browser then refetches balances over REST.
- **Why:** no money data travels over the socket, the REST endpoints stay the single place where access is checked, and recovering from a dropped connection is the same code path as any other update.

## 5. Money is integer centavos

- **Choice:** amounts are stored and computed as whole centavos (since decision 16, the smallest unit of the group's currency). Leftover centavos in an equal split go to the members who joined first; in a percentage split they go to the largest remainders.
- **Why:** floats cannot represent amounts like 0.10 exactly. With integers, the shares of an expense always sum to its amount and all balances always sum to zero (the code throws if they do not).

## 6. "Fewest payments" is a greedy algorithm

- **Choice:** repeatedly let the person who owes most pay the person owed most.
- **Trade-off:** this settles n people in at most n−1 payments. Finding the true minimum is NP-hard (it contains subset-sum), and the greedy result is the minimum in almost every real group.

## 7. OAuth sign-up, then a password

> Changed by [decision 22](#22-the-password-is-optional): the password is now optional.

- **Choice:** accounts are created through Google or GitHub; the first sign-in must set a password before anything else works.
- **Why:** the provider has already verified the email, so no verification emails are needed. The password gives a second way in. A forgotten password is reset by signing in through the provider again.
- **Trade-off:** hand-written OAuth code flow (state + PKCE) instead of a library, to avoid a dependency for about 150 lines.

## 8. A signed cookie that points at a session row

- **Choice:** the cookie holds a JWT containing only a session id; every request looks the session up.
- **Why:** a bare JWT cannot be revoked. With a row, sign-out and password changes end sessions immediately, at the cost of one indexed lookup per request.

## 9. Rate limits live in the database

- **Choice:** a fixed-window counter in the `rate_limits` table.
- **Why:** an in-memory counter resets with every serverless instance and is not shared between them.

## 10. Members who leave are kept as "left"

- **Choice:** leaving sets the membership status to `left`; the row stays.
- **Why:** old expenses still refer to that person. A member can only leave or be removed with a zero balance.
- **Coming back:** someone who left can rejoin with the invite code. Removing someone changes the code, because they have seen it.

## 11. One package, no workspaces

- **Choice:** a single `package.json` with `server/` and `web/` folders.
- **Why:** Vercel builds one project from the root, and the two halves share almost every tool.

## 12. The demo account is fenced off (replaced by 20)

- **Choice:** the demo account cannot join real groups, real users cannot join demo groups, and its password cannot be changed. A daily cron wipes and rebuilds its sample group.
- **Why:** its password is public by design.

## 13. Page views with Vercel Web Analytics

- **Problem:** once the site was live there was no way to tell whether anyone visited it or got past the landing page.
- **Options:** Google Analytics (cookies, a consent banner and a third-party origin in the CSP); no analytics; Vercel Web Analytics.
- **Choice:** Vercel Web Analytics. It sets no cookies, so no consent banner is needed, and its script and reports use `/_vercel/insights` on the site's own origin, so the CSP stays `'self'` only.
- **Trade-off:** the landing page now loads one small script (it had none), and ad blockers hide some visits. Group ids, invite codes and query strings are removed from every reported address in the browser (`web/src/lib/analytics.ts`), so the reports show `/groups/[id]` and `/join/[code]`. Browsers that send Global Privacy Control or Do Not Track aren’t counted, so the numbers run a little low.

## 14. Payment QRs: decoded in the browser, amount set by the server

- **Problem:** people settle up by GCash, Maya or bank transfer, and typing the payee's number and the exact amount is where mistakes happen.
- **Options:** store account numbers as text; let users upload a QR image; read the QR Ph in the browser and store only its text.
- **Choice:** the browser reads the user's QR Ph (camera or screenshot, with `jsqr`) and sends only its text, which the server checks (format, CRC, pesos) in `server/src/domain/qrph.ts`. For a settle-up payment, the server rebuilds the QR with the amount field (54) set from its own settle-up plan and a new CRC, and the browser draws it with `qrcode-generator`.
- **Why:** no image uploads reach the server, so there is no file storage or file-type risk; the amount cannot be tampered with from the client; and a member's QR is sent to others only as part of a payment they actually owe.
- **Trade-off:** whether a banking app pre-fills the amount from field 54 is up to the app, so the dialog tells the payer to check the name and amount before confirming.
- **Later:** members can save up to 5 QRs, one per wallet or bank, in `payment_qrs` (migration 004). Payers often use only one of GCash, Maya or a given bank, so the dialog lets them pick a QR they can pay into instead of transferring between apps first.

## 15. MySQL 8 locally, TiDB when deployed

- **Problem:** a TiDB server is awkward to run on a Windows laptop, and the team already has MySQL 8 with Workbench.
- **Options:** TiDB everywhere (local TiDB through Docker); MySQL 8 locally and TiDB Cloud when deployed.
- **Choice:** MySQL 8 locally, TiDB Cloud on Vercel, and a `pingcap/tidb` service in CI so every push is tested on the same engine as production.
- **Trade-off:** the SQL has to run on both, so it sticks to what they share: no `CHECK` reliance (decision 2), `ENUM` statuses and a quoted `groups` table name.

## 16. One currency per group, no conversion

- **Problem:** a classmate who tried Hati asked for other currencies, for trips and for friends abroad.
- **Options:** a currency per expense, converted into a group currency with exchange rates; a currency per user; one currency per group.
- **Choice:** each group picks one currency when it is created (PHP by default), and every amount in it uses that currency. There is no conversion. An admin can change it until the first expense or payment is recorded; after that the server answers `409`.
- **Why:** converting needs a rate source (a third-party API and a dependency), a rate for each date, and rounding rules, and the balances would move whenever the rate moved. One currency per group keeps every sum exact and every balance stable. Locking it after the first entry stops a change from silently turning ₱1,000 into $1,000.
- **How amounts work:** still integers in the smallest unit, so the split code did not change. The number of decimals comes from the built-in `Intl.NumberFormat` (`maximumFractionDigits`: 2 for PHP, 0 for JPY and KRW). The columns kept their `_centavos` names to avoid renaming every column and API field. The 100,000,000 cap is in the smallest unit, so it is ₱1,000,000 or ¥100,000,000.
- **Trade-off:** payment QRs stay pesos-only, because QR Ph (InstaPay) carries pesos, so other groups never show a QR. A group that mixes currencies has to pick one or be split into two groups.

## 17. Monthly report as a hand-written CSV

- **Problem:** members wanted a month's spending in a spreadsheet, to check it or to hand to someone else.
- **Options:** a PDF (a library and a layout to maintain); an Excel file (a library); a CSV built by hand.
- **Choice:** `GET /groups/:id/report?month=YYYY-MM` returns a CSV from `server/src/domain/csv.ts`, about ten lines of code and no dependency. The Summary tab links to it directly, so the browser downloads it with the session cookie.
- **Safety:** a description such as `=HYPERLINK(...)` would run as a formula when the file is opened, so any cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` (OWASP's advice for CSV injection), and fields with commas, quotes or line breaks are quoted.
- **Trade-off:** amounts are written as plain numbers (`1250.50`) with the currency code in the header, not as `₱1,250.50`, so a spreadsheet can add them up. Each export is capped at 2,000 expenses and 2,000 payments, far above a real month.

## 18. The tour is a client machine; the server stores one timestamp

- **Problem:** first-time users did not know where to start, and the tour should not come back once they have seen it, on any device.
- **Options:** a tour library; a new value in `users.status`; a nullable `users.onboarded_at`; the browser's `localStorage`.
- **Choice:** a hand-written dialog driven by `tourReducer` (no dependency), and `users.onboarded_at`, set by `POST /auth/onboarded` the first time the tour is finished or skipped.
- **Why not `users.status`:** that column is the account-setup lifecycle, and `requireActive` blocks the API until it is `active`. Folding the tour into it would double its states (active with and without the tour) and let an unseen tour block every route. Whether the tour was seen is a single fact with no data that depends on it, so a timestamp is enough, and the steps themselves live in the client machine. `localStorage` would show the tour again on every new device.
- **Accessibility:** the tour is a native modal `<dialog>` with a small example beside each step, so focus stays inside it until it ends. Focus moves to each step's heading, a polite live region says "Step 2 of 4", Escape skips it, and focus goes to the page when it closes.
- **Trade-off:** it was first a corner panel that outlined the real buttons and left the page usable. The dialog shows an example of every step, even in an empty account, but the page can't be used until the tour is finished or skipped.

## 19. The receiver confirms a payment, using its reference number

- **Problem:** any payer could record a payment and clear their own debt without the receiver agreeing.
- **Options:** keep trusting the group; make the payer upload a receipt screenshot; make the payer give the transfer's reference number and have the receiver confirm.
- **Choice:** a payment the payer records is `pending` and needs the GCash, Maya or bank reference number. The receiver looks it up in their own app and confirms or rejects it, and only `confirmed` payments count. Cash has no reference number, so only the receiver can mark it paid, and a payment the receiver records is confirmed straight away. The same reference number can't be used twice in one group (a unique key on `group_id, reference_no`).
- **Why not screenshots:** they would bring file uploads back, which decision 14 avoids, and a screenshot is easy to fake while a reference number can be checked in the receiver's own app.
- **Trade-off:** GCash and Maya have no public API for checking a reference, so the receiver checks it by hand. Payments recorded before this change were kept as `confirmed`.

## 20. No demo account

- **Problem:** the shared demo login needed a fence around its groups, a locked password and QRs, a daily reset job and a seed step on every deploy, and visitors never tried the real sign-up.
- **Choice:** remove it. People try Hati with their own email and password, or Google or GitHub. Migration 008 deletes the demo users and their sample group and drops `users.is_demo`.
- **Trade-off:** a visitor has to make an account before seeing a group. The landing page still shows a sample balances screen.

## 21. Expense filters run on the server and live in the URL

- **Problem:** the expense list loads 20 at a time with no search, so an old entry is found only by paging back to it.
- **Options:** filter the loaded rows in the browser; filter on the server and keep the filters in the page; filter on the server and keep them in the URL.
- **Choice:** `GET /groups/:id/expenses` takes `q`, `category`, `paidBy`, `from` and `to`, and the Expenses tab reads them from its own address. Dates are a range rather than a month, because it also covers a week or a trip, and some browsers have no month picker.
- **Why:** the browser holds only the loaded pages, so filtering there could say "no matches" when there are some. In the URL, the filters survive a reload and a member can send the link to the group; the server still checks membership on every request.
- **Collation:** MySQL 8 ignores letter case by default (`utf8mb4_0900_ai_ci`) and TiDB does not (`utf8mb4_bin`), so the search names the collation. Without it, a search would work locally and miss matches in production.
- **Trade-off:** the search text shows in the address and the browser history. Page views never include it, because `redactUrl` drops the query string (decision 13). Someone who opens a filtered link while signed out gets the unfiltered list after signing in, since the sign-in redirect keeps only the path. Descriptions saved before this change with separately typed accents are found once they are edited and saved again.

## 22. The password is optional

- **Problem:** someone invited to a group had to sign in with Google or GitHub, then invent a username and a password before seeing anything. The password protected nothing extra, because the provider had already signed them in.
- **Options:** keep it required (decision 7); drop passwords; make the password optional.
- **Choice:** setup needs only a username. A password can be added during setup or later on the account page, and works as before once set. `GET /auth/me` reports `hasPassword`, and migration 010 lets an active account have no `password_hash`.
- **Without a password,** adding one or deleting the account needs a Google or GitHub sign-in from the last 10 minutes, the same proof that already resets a forgotten password.
- **Trade-off:** someone who loses access to their Google or GitHub account and never set a password can't get back in.

## 23. Invite links have their own page shell

- **Problem:** an invite link shared in a chat previewed as just "Hati", and `robots.txt` told preview bots not to open it.
- **Choice:** `/join/*` is served from `web/join.html`, a copy of `app.html` with preview tags, and `robots.txt` no longer lists `/join/`. The page is `noindex`, which keeps it out of search results.
- **Why not show the group's name:** anyone holding the link could then read it without signing in. The preview and the signed-out page only say it is an invite.

## 24. Writes in a group take a row lock, under read committed

- **Problem:** each write checks first and writes second: leaving needs a zero balance, stepping down needs another admin, a review needs a pending payment. Two requests at the same moment could both pass their checks, so someone left owing money, a group lost its last admin, or a payment ended up both confirmed and rejected.
- **Options:** a unique or conditional update per rule; a version column with retries; one lock per group.
- **Choice:** every write in a group first runs `SELECT … FOR UPDATE` on the group's row (`groups.lock`), and transactions use `READ COMMITTED`.
- **Why:** one lock covers every rule, including ones added later, without a schema change. Read committed matters as much as the lock: under repeatable read, a write that waited for the lock could still read the snapshot from before the write it waited for, on TiDB as well as MySQL.
- **Trade-off:** writes in the same group run one after another. Groups are small and writes are short, so the wait is milliseconds; writes in different groups don't wait on each other.
