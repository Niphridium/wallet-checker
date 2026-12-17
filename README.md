# Nexus

[![CI](https://github.com/Niphridium/wallet-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/Niphridium/wallet-checker/actions/workflows/ci.yml)

**Check a TRON or Bitcoin address before you send funds.** Nexus screens an address against the OFAC sanctions list, reads the Tether freeze status straight from the USDT contract, analyses its counterparties and explains the result in plain language — with a downloadable PDF report and an interactive connection map.

> Non-commercial portfolio project built by an AML practitioner. Live demo: **https://app-one-alpha-10.vercel.app**

| Home | Report | Connection map |
|---|---|---|
| ![Home](docs/screenshots/home.png) | ![Report](docs/screenshots/report.png) | ![Connection map](docs/screenshots/graph.png) |

## What it does

- **Sanctions screening** — the official OFAC SDN list. When an address matches, the report shows the listed name, the sanctions programme and the SDN entry number.
- **USDT freeze check** — `isBlackListed()` is read directly from the USDT-TRC20 contract at the moment of the check.
- **Counterparty analysis** — the latest 400 USDT transfers are aggregated into counterparties; the largest are checked for sanctions and freezes.
- **Behavioural heuristics** — new addresses, pass-through ("transit") patterns, service-scale turnover, address-poisoning attempts.
- **Verdict in plain language** — risk level, a 0–100 score, every finding explained, and concrete advice on what to do.
- **PDF report** — A4, with sources, dates, methodology and a SHA-256 checksum, in English or Russian.
- **Connection map** — directional TRON/USDT and BTC transfers, direction and risk filters, transaction details per link, and on-demand expansion of first-hop counterparties. The original snapshot stays fixed. The PDF shows the original graph with arrows. Older BTC snapshots can show saved direction totals, while individual output attribution is recorded by new checks.
- **Owner account** — saved reports and daily monitoring of addresses (Supabase + Vercel Cron). Registration is closed; the workspace serves only the owner, signed in with a password and a code from an authenticator app.

## How it works

```mermaid
flowchart LR
  U[User pastes address] --> V[Validate base58check]
  V --> E[Risk engine]
  E --> O[OFAC SDN<br/>local snapshot]
  E --> T[USDT-TRC20 contract<br/>isBlackListed]
  E --> G[TronGrid API<br/>balances, transfers]
  G --> C[Counterparties<br/>+ heuristics]
  O & S & T & C --> R[Report: codes + params]
  R --> W[Web report<br/>EN / RU]
  R --> P[PDF report<br/>EN / RU]
  R --> M[Connection map]
```

The engine is **language-agnostic**: it returns finding codes with parameters, and all text comes from typed dictionaries (`src/lib/i18n`). The same report renders identically on the site and in the PDF, in either language.

### Risk scoring

| Severity | Weight | Examples |
|---|---|---|
| High | 90 | Address on a sanctions list, USDT frozen, direct transfers with sanctioned addresses |
| Medium | 45 | Address younger than 7 days, pass-through pattern |
| Low | 15 | Address younger than 30 days |
| Note | 0 | Service catalogue labels, exchange-scale turnover, address-poisoning attempts |

Score = weight of the most serious finding + 15 % of the rest, capped at 100. Levels: 0–34 low, 35–69 medium, 70–100 high.

Checks created under `tron-v2` and `btc-v2` retain service labels for the checked address and its counterparties as context. The labels do not contribute to the score. Findings reference matching source records, relevant transactions or the data used by a heuristic. The PDF shows up to four evidence items per finding. Saved checks retain the score and methodology version they were created with.

**Incomplete checks are explicit.** If a data source fails, the report is marked `complete: false` and says "incomplete check" instead of showing a misleading low score. Confirmed findings are kept. Each source error records its cause (timeout, rate limit, provider error and so on).

## Tech stack

Next.js 16 (App Router, React 19, Cache Components) · TypeScript · Tailwind CSS 4 · `@react-pdf/renderer` · Cytoscape.js · Zod · Supabase · Vercel (hosting + Cron) · `node:test`.

## Project structure

```
src/app/[lang]/              pages: home, report, about, project, terms, privacy, account
src/app/[lang]/report/[id]/  report page and /pdf route
src/app/api/                 check API, account, saved reports, monitoring cron
src/lib/risk/                engine, heuristics, types, connection-map layout
src/lib/sources/             OFAC and other data sources
src/lib/tron/                TronGrid client (rate limiting, retries)
src/lib/i18n/                EN / RU dictionaries and report text builders
src/lib/pdf/                 PDF layout
scripts/update-ofac.mjs      parse the official OFAC sdn.xml into data/ofac-tron.json
src/shared/, src/programs/   new code: the shared base, and one folder per program (Graph, Relay) with its menu in nav.ts
tests/                       engine and PDF tests (fictional data, no network); boundaries.cjs keeps programs apart
```

## Running locally

```bash
npm install
cp .env.example .env.local   # all keys are optional for a basic run
npm run dev                  # http://localhost:3000
npm test                     # engine + PDF tests
npm run update:ofac          # refresh the OFAC snapshot
```

Use Node.js 22 or later, in line with the CI configuration and the Supabase client requirements.

`.npmrc` sets `ignore-scripts=true`: `npm install` and `npm ci` run no install scripts of packages, on the Mac, in CI and in the Vercel build. `npm run` and `npm test` still run the project's own scripts, which have no pre- or post-steps. Today only the development package `unrs-resolver` (used by ESLint) has an install script, a check for its prebuilt binary, which npm installs anyway as an optional dependency; the build and the tests need no install script. A new package that needs one needs a decision first (00-security C-31).

The app reads `data/service-catalog-tron.json` and `data/service-catalog-bitcoin.json`. Both catalogues are empty by default. The old local service exports are excluded from Git and Vercel uploads. OFAC screening and owner-only personal lists use their own sources.

See the [release checklist](docs/RELEASE.ru.md) for the migration order and deployment verification.

`supabase/migrations/20261216140000_drop_unused_tables.sql` drops the 13 tables of removed features (community reports, alert webhooks, demo reviews, report API keys, demo transfer workspaces, case reviews, demo list hits) and the functions that used them. Apply it after `20261216130000` and a full backup.

### Check snapshots and PDF

Opening `/<lang>/report/<address>` starts a check and redirects to `/<lang>/report/<checkId>`. The page and its `/pdf` download read the same stored snapshot. `POST /api/check` returns the check ID and both URLs. An address-only PDF URL returns 404. A new check creates a new ID; a repeated check that is answered from the five-minute report cache returns the ID already stored for that result and adds no row. The address link builds a report only for a person: a page of this site, or a top-level page opened from a link elsewhere. Another site's image, frame, fetch or prefetch of the link, and cross-site requests to `/api/check`, `/api/graph/*` and `/api/transaction-analysis`, build nothing (403 for the API).

Apply `supabase/migrations/20261129173449_public_check_snapshots.sql` before deploying. Public snapshots are available to anyone with the check link for up to seven days: only the newest 2,000 are kept, so anonymous checks cannot fill the database. Below about 285 checks a day every link lives the full seven days. The scheduled monitor job deletes expired snapshots. Private saved reports have their own storage and access rules. When developing without Supabase credentials, snapshots are written to `.next/cache/wallet-check-snapshots`.

### Analysis history

Apply `supabase/migrations/20261201084400_wallet_analysis_history.sql` before deploying the analysis history.

### Radar signals and «Входящие» (Inbox)

Since wave C2 the radar raises **signals**, not alerts, and they arrive in **Relay → Входящие** (`/[lang]/inbox`). Three migrations: `20261217030000_core_signals_tasks.sql` adds the tables `core_signals` and `core_tasks` before the deploy; after the deploy `20261217070100_copy_alerts.sql` copies the alerts and `20261217070200_drop_alerts.sql` removes them. The order of every migration of the release and the checks between them are in [docs/RELEASE.ru.md](docs/RELEASE.ru.md). The copy keeps every old alert. An alert with a rise of risk becomes a signal with the same id in a task. Every other alert (every alert of the first release, which recorded no rise) becomes one read-only journal row `legacy.alert` with its status, close reason, case, report and changes; personal lists are left out, and changes too long for a journal row are kept as their SHA-256 and short form. Each status change becomes a `legacy.alert_status` row. The numbers are reconciled, and any difference stops the migration with nothing kept. After `20261217070100` the previous release can no longer open a case from an alert or change an alert's status: if the site is rolled back to it, those two actions show an error, while its radar keeps writing new alerts. `20261217070200` runs the copy again for those, refuses (`WC409`) unless every alert and status change is copied, and only then removes the alert tables, their functions and the copy function. Old alerts without a rise are listed read-only in the address history, and a case that cites one opens it in «Входящие». Old links to `/monitoring/alerts` redirect to the task of the signal or to the radar's tab «Сигналы».

Only a rise of risk is a signal (ADR-047): a new risk flag that is not `info`, a new match in OFAC or the USDT freeze list, a higher level, or a score at least 5 points above the reference (the lowest comparable score since the last signal, or since the address was added). A fall, new transfers, a vanished flag and a methodology change go to the address history without a signal; across a methodology change only a new list match is one. Matches in the owner's personal lists (blocklist, custom list) never enter a signal (C-33). Each signal keeps its exact text and SHA-256; `emit_signal` is the only way in, refuses unknown fields, and groups the signals of one wallet into one open task (at most 150 a task). New tasks a day are limited per source (10 strong, 40 others); signals beyond that are not saved and a notice says how many.

A task is New, In work or Closed. Closing needs a code and a reason of 20 to 2,000 characters; every change of a task writes one row in the action journal in the same transaction. The one exception is **Просмотрено** (Reviewed, wave R2): on the radar's tab «Сигналы» an open task of radar signals below high closes with the code `reviewed` and no reason (a task with a sanctions or frozen-list match, or any other high signal, still needs a decision code and a reason), through the same `task_transition` (`20261217060000_task_reviewed.sql`, applied before the deploy; the order is in [docs/RELEASE.ru.md](docs/RELEASE.ru.md)); it can be reopened like any closed task. **To a case** opens a case whose evidence is the wallet, the check report and the task's signals (evidence kind `signal`). When the wallet's previous task led to a case, a new signal opens a task linked to that case and marked as a repeat, with high priority if the case is closed; the case itself is not reopened. The counter in the top bar counts what needs the owner now: new high-priority tasks, unread notices and overdue tasks. The site also leaves notices when the second sign-in factor changes and when a storage part reaches 80 % of its limit.

### Monitored wallets

Apply `supabase/migrations/20261130025220_wallet_monitored_wallets.sql` after `20261130025158_wallet_monitor_queue.sql`. **Radar → Addresses** lists the addresses by their rise over 24 hours, 7 and 30 days, with 30 bars of rises by day; a bar filters the list. The address card (`/radar?wallet=`) shows first why the risk rose (the newest check whose report stood above the report before it), the score over 30 days, the factors of the score, the counterparties of the latest report with links to where its funds came from and went, and every check of the last 30 days; all of it is read again from the saved radar reports, with no outside call. A user can have up to five active addresses. Adding and removing an address writes a `monitor.change` row in the journal. Removing an address archives the monitor so its report history stays available. Adding the address again reuses the monitor and its links.

### Investigation cases

Apply `supabase/migrations/20261129182038_wallet_cases.sql` to enable **Account → Cases**. A case belongs to its owner and can contain up to 40 TRON and BTC addresses, notes, and graphs attached from check snapshots. Drag nodes on the case graph and click **Save version** to keep their positions. A version stores the whole case document, including the copied report graphs, so an attached graph remains available after its original public link expires. The history panel opens older versions for review. If another session saves first, the case rejects stale saves and retains the unsaved draft in the editor.

From a saved case, choose a TRON or BTC address and run **Deep check**. The server runs the check as a background job and the page polls its collection, analysis and save steps; a daily cron resumes a job that was interrupted. The sample covers up to 800 confirmed USDT-TRC20 transfers or 100 confirmed BTC transactions using the existing scoring rules. Each result is saved privately in a new case version, including coverage gaps and transaction evidence. A case can store up to 20 deep checks, subject to its storage size.

Use **Transfer tracing** to search between two saved case addresses on the same network. The search reads their saved deep-check history and shows a direct transfer or a chronological sequence of two transfers. Save a result to retain the transaction IDs, amounts, timestamps and source check IDs in a new case version. The case graph includes deep checks and saved paths. Searching and saving use stored data and require no blockchain requests.

Use **Case dossier** to download PDF, CSV or JSON for the saved version shown on screen. Select a past version in **Version history** to export it. PDF contains the case graph, timeline and saved paths with transaction links. CSV contains typed rows for the case, timeline, path hops and graph links. JSON preserves the structured dossier and its version. The export is available to the case owner and reads stored data.

`supabase/migrations/20261216120100_case_storage_budget.sql` caps what one account stores for cases at 100 MB: case versions, frozen packages and the account's address index together. A version save over the budget answers 409 `case_storage_limit` and writes nothing; existing versions stay readable. A dossier ZIP over the budget is still downloaded, only not stored.

### Browser protection

`next.config.ts` sends a Content-Security-Policy and related headers on every path. Scripts, styles, images, fonts and connections are limited to this site; connections also to the Supabase origin from `SUPABASE_URL`, which must be set at build time or sign-in is blocked. Frames of the site and plugins are refused. Inline scripts stay allowed because prerendered pages cannot carry a per-request nonce, so the policy does not stop an injected inline script; it limits where such a script could load code from or send data to. The browser sign-in uses PKCE, so a link with session tokens after `#` cannot replace a session. `supabase/migrations/20261216120000_revoke_browser_reads.sql` removes the old direct table reads of signed-in browsers; every read goes through the server.

### Sign-in code

Every workspace page and signed-in API needs a code from an authenticator app (Supabase Auth MFA, TOTP). A password-only session sees the code step; an account without an authenticator adds one there from a QR code. The server serves only the account whose `app_metadata.role` is `owner`, at assurance level `aal2`, with a code entered in the last 12 hours and exactly the authenticators pinned in `app_metadata.factors`: an authenticator added with a stolen session cannot renew it. Imports (batch start, list imports) and data files (dossier CSV, JSON, XLSX and ZIP, batch CSV) also need a code from the last 15 minutes; otherwise the page asks for a new code. PDF downloads need no new code. `src/app/routes.manifest.ts` lists every route handler with its access level and the layer of code it runs, and `tests/routes-manifest.cjs` fails when a handler is missing from it, does not end in its own `ownerRoute` call, or answers without a session.

After adding the first and a backup authenticator, the owner runs `node --env-file=.env.local scripts/owner/pin-factors.mjs <owner email> <factor id>...` on their own computer. The script first prints the account's authenticators (ID, kind, state, date added, name; the account page shows the same IDs) and writes only when the IDs given are exactly the verified ones; `--subset` pins some of them on purpose (PT-31). It sets the owner role and the pinned list. After an authenticator is added or removed, the workspace stops with `factor_changed` until the list is pinned again. A stolen session can add an authenticator too: if the list has one you did not add yourself, do not pin. Remove it in Supabase (Authentication → Users → the account → MFA factors), sign out everywhere (the app's Sign out ends every session of the account), change the password, and only then pin.

`supabase/migrations/20261216150000_named_entries_wallet_address_only.sql` limits named list entries to wallet addresses, and `20261216150100_close_browser_grants.sql` closes browser access to two trigger functions and a sequence. Both are applied before the deploy; the order is in [docs/RELEASE.ru.md](docs/RELEASE.ru.md).

### Environment variables

| Variable | Purpose |
|---|---|
| `TRONGRID_API_KEY` | Higher TronGrid rate limits (optional; without it TRC-20 history pages start at most 1.5 a second) |
| `TRON_INDEX_ADDRESSES` | Comma-separated list of up to five selected public TRON addresses for the daily USDT index (optional) |
| `NEXT_PUBLIC_SITE_URL` | Canonical URL in production |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Accounts, saved reports, monitoring |
| `CRON_SECRET` | Protects the cron endpoints; at least 32 characters, otherwise every cron call is refused |
| `NEXT_PUBLIC_AUTHOR_NAME`, `NEXT_PUBLIC_AUTHOR_LINKEDIN`, `NEXT_PUBLIC_GITHUB_REPO` | Author links on the "About the project" page |

### TRON USDT history index

Apply `supabase/migrations/20261130120949_wallet_tron_transfer_index.sql` to enable the index. Set `TRON_INDEX_ADDRESSES` to the selected public addresses. The server refreshes the previous 90 days of confirmed USDT-TRC20 transfer records once a day at 02:30 UTC. An empty list keeps the job idle.

Each refresh has a budget of 2,000 records per address. A failed or incomplete fetch leaves the last complete window and its update time in place. When live history is unavailable, wallet reports and graph branches can use that window and display its update time. Wallet monitoring continues to require live history.

## Data sources and licences

| Source | Used for | Licence / terms |
|---|---|---|
| [OFAC SDN list](https://sanctionssearch.ofac.treas.gov/) | Sanctioned TRON addresses | US government public data |
| [OpenSanctions](https://www.opensanctions.org/) | No longer queried. Owner profiles in reports saved while it was used | CC BY-NC 4.0 — used non-commercially |
| USDT-TRC20 contract | Freeze status | Public blockchain data |
| [TronGrid](https://www.trongrid.io/) | Balances, transfers | TronGrid terms of service |

## Disclaimer

Reports are for information only and are not an official compliance opinion. An address match is a reason to be careful, not proof of wrongdoing by a specific person.

### Personal lists and scheduled OFAC refresh

Apply `supabase/migrations/202610110003_lists_ofac.sql` in Supabase before deploying.
The account page accepts UTF-8 CSV with `address,label` and optional
`chain,category,reason,source`. Category is `blacklist` (default) or `trusted`.
Uploads are previewed and validated on the server: mainnet TRON/Bitcoin checksums,
1000 rows / 500 KB per upload, 5000 active entries per account. Existing addresses
are updated; duplicate rows in one file keep the first entry. Removal deactivates
an entry. Supabase RLS isolates each account; the import RPC is server-only.

Named lists hold TRON and Bitcoin addresses only; their CSV columns are
`address,reason,network,valid_until` with an optional header. Entries of the removed kinds
(application, email, phone, document number, IP, country) are never shown.
`supabase/migrations/20261216130000_named_lists_wallet_only.sql` deletes them and replaces
`wallet_named_search_v2` with a version that no longer reads `wallet_demo_list_hits`; apply it after a backup.

Private matches cover the checked address and the counterparties displayed in the
report (up to 12). They do not affect the public score or override sanctions.
A saved report keeps the private matches at save time and shows them to its owner on
the account page. No PDF prints personal labels, also not the PDF of a saved report:
a file leaves the account. Recheck and save again for updated labels.

The protected daily Vercel cron (`/api/cron/monitor`, 03:00 UTC) refreshes the
**official OFAC SDN XML** into one atomic Supabase snapshot for TRON and Bitcoin,
then checks due monitors. XML/date/checksum/empty-list/count-regression validation
runs before replacement. A failed refresh retains the previous snapshot. After
7 days without a successful refresh, OFAC is marked unavailable and the report
incomplete. The account page shows the last successful refresh and failures.
Bundled source files remain a fallback if database access fails. Home-page source
counts describe the bundled file; each report shows the source version it used.
