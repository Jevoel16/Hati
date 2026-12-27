<a id="top"></a>

<div align="center">

<img src="web/public/favicon.svg" alt="Hati logo" width="96" />

# Hati

A shared expense splitter with live balances.

[![CI](https://img.shields.io/github/actions/workflow/status/Jevoel16/Hati/ci.yml?branch=main&label=CI&style=flat)](https://github.com/Jevoel16/Hati/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-1.2.0-blue?style=flat)
![Platform](https://img.shields.io/badge/platform-web-lightgrey?style=flat)
![React](https://img.shields.io/badge/React-19-blue?style=flat)

</div>

<p align="center">
  <a href="#about">About</a> · <a href="#group-members">Group Members</a> · <a href="#setup">Setup</a> · <a href="#screenshots">Screenshots</a> · <a href="#architecture">Architecture</a>
</p>

---

## About

ITE183 final project. Hati (Filipino for "to split") is for housemates, project groups and friends who share costs and are tired of tracking them in a group chat. Everyone in a group records what they paid, Hati works out who owes whom to the centavo, and every member sees the balances change the moment an expense is added. It keeps records only and never moves money. The reasoning behind its main choices is in [docs/decisions.md](docs/decisions.md).

It is built from scratch as one TypeScript app: a React front end and an Express API with WebSockets, deployed together as one Vercel Function on TiDB Cloud, with MySQL 8 for local development. The site, API and WebSocket share one origin, so sign-in is a first-party cookie and there is no CORS.

What a group can do:

- Join with an invite link, a code or by scanning its QR code, with admins and members
- Pick a currency when the group is created (Philippine peso by default, or USD, EUR, JPY, SGD, KRW or HKD), with no conversion
- Split expenses equally, by exact amounts or by percentage
- See each member's balance and the fewest payments that settle the whole group, updated live with no refresh
- Pay with a QR in peso groups: members save up to 5 InstaPay QRs (GCash, Maya, Landbank or any bank), and the people who owe them pick one and get it with the exact amount filled in
- Record payments with the GCash, Maya or bank reference number; they count once the receiver confirms them, and cash is marked paid by the person who got it
- Search expenses by description and filter them by category, payer or date range, with a link that keeps the filters
- Read a spending summary by category and by month, and download any month as a CSV expense report

Sign-in is with Google or GitHub, and the first sign-in asks for a username. A password is optional and adds email sign-in. Accounts can be deleted from the account page, which erases your personal data and leaves your past expenses in each group as Deleted user. First-time users get a short guided tour that can be skipped or replayed. The layout uses the full width on desktop and phones, with a system, light or dark theme and full keyboard access.

## Group Members

| Member                | GitHub                                       | Contributions                                                                                                                                                                                              |
| --------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jevoel Orbilla        | [@Jevoel16](https://github.com/Jevoel16)     | API and database, Google and GitHub sign-in, money and settle-up logic, live updates, React app, landing and info pages, payment QRs and confirmations, currencies, CSV report, deployment, tests and docs |
| Mark Leo Bagood       | [@MirkoLouis](https://github.com/MirkoLouis) | Expense search and filters by category, payer and date range, on the server and in the Expenses tab, with links that keep the filters, plus their tests and docs                                           |
| Chris Kibra           | [@kibrachris](https://github.com/kibrachris) | Optional passwords at sign-up, invite link previews and the invited sign-in page, payment QR section on the home page, header links on the public pages, web app manifest and icons, plus tests and docs   |
| Alsodais Manonguiring | [@orcaaa01](https://github.com/orcaaa01)     | Guided tour as a dialog with an example for each step, category and monthly charts in the Summary tab, collapsible invite panel, group page heading and theme transitions                                  |

## Setup

You need Node.js 26 and MySQL 8 (Workbench) with an empty `hati` database and a user for it, plus a Google or GitHub OAuth app.

```bash
git clone https://github.com/Jevoel16/Hati.git
cd Hati
npm install

# settings: copy the template, then fill in DATABASE_URL, JWT_SECRET and your OAuth app
cp .env.example .env

npm run migrate
npm run dev
```

Open http://localhost:5173 and sign in with Google or GitHub. The first sign-in creates your account. From there:

1. Create a group and send its invite link or QR code to the others; they can scan it from Join a group.
2. Optionally add the InstaPay QR of each wallet or bank you use on the Account page, so people who owe you can pay the exact amount.
3. Add expenses as they happen and pick how each one is split.
4. Check the Balances tab for the fewest payments that settle up, use Show QR to pick one of the payee's QRs (only the two of you can see them), and record each payment with its reference number once it is made.

All settings are environment variables; [.env.example](.env.example) lists them for local, development and production use. Deploying is covered in [docs/deploy.md](docs/deploy.md).

<details>
<summary>Environment variables</summary>

| Variable                                   | Required   | Purpose                                                          |
| ------------------------------------------ | ---------- | ---------------------------------------------------------------- |
| `NODE_ENV`                                 | no         | `development`, `test` or `production`                            |
| `PORT`                                     | no         | API port for local development (default 3000)                    |
| `APP_URL`                                  | yes        | Public address of the site; used for OAuth callbacks and SEO     |
| `DATABASE_URL`                             | yes        | `mysql://` connection string (MySQL 8 locally, TiDB deployed)    |
| `TEST_DATABASE_URL`                        | tests only | A MySQL or TiDB server where tests may create and drop databases |
| `JWT_SECRET`                               | yes        | At least 32 random characters; signs the session cookie          |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no         | Turns on Google sign-in                                          |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | no         | Turns on GitHub sign-in                                          |
| `CRON_SECRET`                              | production | At least 16 characters; protects the daily maintenance route     |

</details>

<details>
<summary>Scripts</summary>

| Script              | What it does                                     |
| ------------------- | ------------------------------------------------ |
| `npm run dev`       | API on port 3000 and web app on port 5173        |
| `npm run build`     | Builds the web app into `public/`                |
| `npm start`         | Runs the API without watching for changes        |
| `npm test`          | Unit tests, plus API tests when a test DB is set |
| `npm run typecheck` | Type-checks the server and the web app           |
| `npm run lint`      | ESLint                                           |
| `npm run format`    | Prettier                                         |
| `npm run migrate`   | Applies database migrations                      |

</details>

## Screenshots

| Sign in                                                                                                                                  | Your groups                                                                                                           | Expenses                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Sign-in page with Google and GitHub buttons with their logos, a theme switch, and an email and password form](docs/images/sign-in.png) | ![Groups list beside the forms to start a group or join one by code or by scanning a QR code](docs/images/groups.png) | ![Expenses tab with a search box and category, payer and date filters above the list of expenses, each with its date, category, who paid, your share and the amount](docs/images/expenses.png) |

| Group balances: what you are owed, everyone's balance and the fewest payments to settle up                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Group page: the amount you are owed with Add expense and Record payment on the left, everyone's balance and the fewest payments to settle up with Show QR buttons on the right](docs/images/hero.png) |

| Pay with a QR: the payer picks one of the payee's wallets or banks and gets the exact amount                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Payment dialog: Dana Lim pays you 3,399.84 pesos, with a choice between GCash and Landbank above the QR code, and Share and Download buttons](docs/images/payment-qr.png) |

| Spending summary by category and month, with a CSV download for any month                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Summary tab: a pie chart with the amount and percentage of each category, a bar chart of the last six months and a button to download a month as CSV](docs/images/summary.png) |

| Dark mode                                                 | Phone (light and dark)                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| ![Group balances in dark mode](docs/images/dark-mode.png) | ![Group balances at phone width, in light mode on the left and dark mode on the right](docs/images/phone.png) |

## Architecture

```mermaid
flowchart LR
  browser["Browser<br/>landing pages + React app"] -->|"pages"| static["Vercel static files"]
  browser <-->|"REST /api/* and WebSocket /api/ws"| fn["One Vercel Function<br/>Express + ws"]
  fn -->|mysql2| db[("TiDB Cloud")]
  fn --> oauth["Google / GitHub OAuth"]
  cron["Vercel Cron, daily"] --> fn
```

- On the server, routes call services and services call the data layer; the money math is pure functions in `server/src/domain`.
- Every write also adds a row to `group_events`; each instance polls it every second and tells its sockets "this group changed", and the browser refetches.
- Amounts are whole numbers in the group currency's smallest unit (centavos, yen) everywhere, so shares and balances always add up exactly.

| Layer     | Tools                                                                                    |
| --------- | ---------------------------------------------------------------------------------------- |
| Front end | React 19.3.1, React Router 7.18.5, Vite 8.3.8, plain CSS, Instrument Serif (self-hosted) |
| QR codes  | qrcode-generator 2.0.4 (drawing), jsQR 1.4.0 (camera and photo scanning)                 |
| Back end  | Node.js 26.13.1, Express 5.3.0, ws 8.23.0, Zod 4.6.7, TypeScript 6.0.3                   |
| Database  | MySQL 8 locally, TiDB Cloud deployed, through mysql2 3.27.0                              |
| Hosting   | Vercel (static site, API and WebSocket in one function), TiDB Cloud                      |
| Analytics | Vercel Web Analytics through @vercel/analytics 2.0.1                                     |
| Tooling   | node:test through tsx 4.23.15, ESLint 10.15.0, Prettier 3.10.1, GitHub Actions           |

The request path, live updates, auth, data model and front end are in [docs/architecture.md](docs/architecture.md). API: [docs/api.md](docs/api.md). Security: [docs/security.md](docs/security.md). State machines: [docs/state-machines.md](docs/state-machines.md). Performance: [docs/performance.md](docs/performance.md).

<p align="right"><a href="#top">Back to top</a></p>
