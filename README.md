# Wallet Checker

[![CI](https://github.com/Niphridium/wallet-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/Niphridium/wallet-checker/actions/workflows/ci.yml)

**Check a TRON address before you send USDT.** Wallet Checker screens an address against sanctions lists, reads the Tether freeze status straight from the USDT contract, analyses its counterparties and explains the result in plain language — with a downloadable PDF report and an interactive connection map.

> Non-commercial portfolio project built by an AML practitioner. Live demo: **https://app-one-alpha-10.vercel.app**

| Home | Report | Connection map |
|---|---|---|
| ![Home](docs/screenshots/home.png) | ![Report](docs/screenshots/report.png) | ![Connection map](docs/screenshots/graph.png) |

## What it does

- **Sanctions screening** — the official OFAC SDN list plus the [OpenSanctions](https://www.opensanctions.org/) API (EU, UK, UN and other national lists). When an address matches, the report shows *who is behind it*: the listed owner, every sanction against them and their known connections.
- **USDT freeze check** — `isBlackListed()` is read directly from the USDT-TRC20 contract at the moment of the check.
- **Counterparty analysis** — the latest 400 USDT transfers are aggregated into counterparties; the largest are checked for sanctions and freezes.
- **Behavioural heuristics** — new addresses, pass-through ("transit") patterns, service-scale turnover, address-poisoning attempts.
- **Verdict in plain language** — risk level, a 0–100 score, every finding explained, and concrete advice on what to do.
- **PDF report** — A4, with sources, dates, methodology and a SHA-256 checksum, in English or Russian.
- **Connection map** — directional TRON/USDT and BTC transfers, direction and risk filters, transaction details per link, and on-demand expansion of first-hop counterparties. The original snapshot stays fixed. The PDF shows the original graph with arrows. Older BTC snapshots can show saved direction totals, while individual output attribution is recorded by new checks.
- **Optional account** — saved reports and daily monitoring of addresses (Supabase + Vercel Cron).

## How it works

```mermaid
flowchart LR
  U[User pastes address] --> V[Validate base58check]
  V --> E[Risk engine]
  E --> O[OFAC SDN<br/>local snapshot]
  E --> S[OpenSanctions API<br/>lists, owners, links]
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

**Incomplete checks are explicit.** If a data source fails, the report is marked `complete: false` and says "incomplete check" instead of showing a misleading low score. Confirmed findings are kept.

## Tech stack

Next.js 16 (App Router, React 19, Cache Components) · TypeScript · Tailwind CSS 4 · `@react-pdf/renderer` · Cytoscape.js · Zod · Supabase · Vercel (hosting + Cron) · `node:test`.

## Project structure

```
src/app/[lang]/              pages: home, report, about, project, terms, privacy, account
src/app/[lang]/report/[id]/  report page and /pdf route
src/app/api/                 check API, account, saved reports, monitoring cron
src/lib/risk/                engine, heuristics, types, connection-map layout
src/lib/sources/             OFAC, OpenSanctions and other data sources
src/lib/tron/                TronGrid client (rate limiting, retries)
src/lib/i18n/                EN / RU dictionaries and report text builders
src/lib/pdf/                 PDF layout
scripts/update-ofac.mjs      parse the official OFAC sdn.xml into data/ofac-tron.json
tests/                       engine and PDF tests (fictional data, no network)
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

The app reads `data/service-catalog-tron.json` and `data/service-catalog-bitcoin.json`. Both catalogues are empty by default. The old local service exports are excluded from Git and Vercel uploads. OFAC screening and owner-only personal lists use their own sources.

See the [release checklist](docs/RELEASE.ru.md) for the migration order and deployment verification.

### Check snapshots and PDF

Opening `/<lang>/report/<address>` starts a check and redirects to `/<lang>/report/<checkId>`. The page and its `/pdf` download read the same stored snapshot. `POST /api/check` returns the check ID and both URLs. An address-only PDF URL returns 404. A new check creates a new ID, even when the upstream result was served from the short-lived cache.

Apply `supabase/migrations/20261129173449_public_check_snapshots.sql` before deploying. Public snapshots are available to anyone with the check link for seven days. The scheduled monitor job deletes expired snapshots. Private saved reports have their own storage and access rules. When developing without Supabase credentials, snapshots are written to `.next/cache/wallet-check-snapshots`.

### Saved report API

Create a key in **Workspace → Integrations** and copy the snapshot ID from a saved risk report. The key grants read access to that account’s saved TRON and BTC reports by ID. Keys expire after 30 or 90 days and can be revoked in the workspace.

```sh
curl --silent --show-error --fail-with-body \
  --header "Authorization: Bearer ${WALLET_CHECKER_API_KEY}" \
  "${WALLET_CHECKER_URL}/api/v1/reports/${WALLET_CHECKER_SNAPSHOT_ID}"
```

The JSON includes the saved snapshot ID, generation time, original digest, risk score and factor codes, source coverage, and saved transactions. Scores and levels are `null` when the snapshot verdict is `insufficient`. The digest identifies the original stored report. The response omits personal labels and notes. Requests read the snapshot with no additional blockchain checks. Invalid, expired or revoked keys receive `401`. A report that is absent or belongs to another account receives `404` for a valid key. Rate-limited requests receive `429` with `Retry-After`.

### Saved transaction API

Create a **Transaction analyses** key in the Integrations section. Existing keys keep their **Risk reports** permission. A valid key for the other section receives `403`.

`GET /api/v1/transactions/{snapshotId}` returns the original transaction status, saved OFAC screening coverage and recorded transfers. Select a transfer in the saved analysis to copy the corresponding API path. Use one zero-based selector per request.

| Selector | Meaning |
| --- | --- |
| `outputIndex` | BTC output position in the transaction. The response reports the recipient and satoshis without attributing the output to a particular input. |
| `eventIndex` | USDT transfer log position in the TRON receipt, including offsets for other receipt logs. |
| `contractIndex` | Native TRX transfer contract position in the TRON transaction. |
| `transferIndex` | Row position among the recorded TRON transfers. Use this for older snapshots that lack receipt and contract offsets. |

Units are decimal strings in satoshis, sun or millionths of USDT. The selection returns the saved transfer and OFAC matches for its recorded addresses. A missing index returns `404`. A malformed selector or a selector for the wrong network returns `400`. Both reads use the same Bearer header as the report API and read only the saved snapshot.

Apply `supabase/migrations/20261201084400_wallet_analysis_history.sql`, `supabase/migrations/20261201154500_wallet_report_api_keys.sql` and `supabase/migrations/20261201160000_wallet_transaction_api_access.sql` in migration order before deploying the integration routes.

### Start a transfer check

Create a **Run transfer checks** key. Send `POST /api/v1/transactions` with a Bearer key, a UUID in the `Idempotency-Key` header and a JSON body. For example:

```json
{
  "chain": "bitcoin",
  "txId": "<64-character transaction hash>",
  "recipient": "<recipient address>",
  "asset": "BTC",
  "units": "545",
  "selector": { "field": "outputIndex", "index": 1 }
}
```

The expected `units` and selector are optional. Use exact decimal strings for amounts. The response contains the saved transaction status and, for a confirmed match, the selected transfer and OFAC coverage. Pending, failed or unverified executions return their saved status without a selected transfer. Multiple matching transfers return `409 ambiguous_transfer` with the candidate selectors. A confirmed transaction with no matching transfer returns `404 transfer_not_found` with its snapshot ID. Use a Transaction analyses key and a selector to read the same snapshot.

Reuse the same request ID and input for retries. The first matching result is `201`, the saved replay is `200`, and a request still processing is `202`. Retry temporarily unavailable requests as directed by `Retry-After`. Different input under an existing request ID receives `409 idempotency_conflict`. Successful snapshots remain in private history. A check with no transaction snapshot keeps its request ID for seven days. Use a fresh request ID to check again for a new confirmation.

Apply `supabase/migrations/20261201162000_wallet_transaction_api_checks.sql` after the preceding integration migrations.

### Signed monitoring alerts

The operator provides `WALLET_ALERT_WEBHOOK_KEY` (32 random bytes in hex) and
`WALLET_ALERT_WEBHOOK_TARGETS` (a JSON object mapping each participating account UUID to its exact public HTTPS receiver).
Use port 443, public IPv4 DNS records and a path without credentials, query parameters or redirects.
Then the account owner enables delivery in **Integrations → Alert delivery** and copies the one-time signing key.
New TRON and BTC alerts queue automatically. The worker runs once daily at 05:00 UTC. Disabling delivery cancels queued attempts.
Enable again to issue a new signing key. Disable connected receivers before rotating the server key, then enable them again.

The POST contains only `version`, `type` (`monitor.alert.created`), `id`, `chain` (`tron` or `bitcoin`) and `occurredAt` (UTC).
To verify it, decode the signing key from hex, compute HMAC-SHA256 over the exact bytes of
`<X-Wallet-Timestamp>.<raw body>`, and compare the hex digest in constant time with
`X-Wallet-Signature` after removing `v1=`. The timestamp is Unix seconds. Reject timestamps more than five minutes from the receiver clock.
Deduplicate processing by event `id` (also sent as `X-Wallet-Event-Id`) and acknowledge with a 2xx only once the event is recorded.
Timeouts, network errors, HTTP 408, 425, 429 and 5xx are retried on later runs for at most three attempts.
Delivery can repeat after a lost acknowledgment. The signed body and event ID stay stable across attempts.

### Monitoring alert queue

Apply `supabase/migrations/20261130025158_wallet_monitor_queue.sql` after the case migration and before deploying the queue. In **Account → Monitoring alerts**, filter by New, In progress or Closed. **Create case** attaches the alert's immutable report snapshot and moves a new alert to In progress. Returning to an already linked alert opens the same case. A database transaction saves the alert and advances the monitor baseline together. Previously observed transaction hashes are tracked per monitor, including hashes recorded in older alerts.

### Monitored wallets

Apply `supabase/migrations/20261130025220_wallet_monitored_wallets.sql` after the alert queue migration. **Account → Monitored wallets** shows private report snapshots, alert status and links to cases. A user can have up to five active addresses. Removing an address archives the monitor so alert and report history stays available. Adding the address again reuses the monitor and its links.

### Investigation cases

Apply `supabase/migrations/20261129182038_wallet_cases.sql` to enable **Account → Cases**. A case belongs to its owner and can contain up to 40 TRON and BTC addresses, notes, and graphs attached from check snapshots. Drag nodes on the case graph and click **Save version** to keep their positions. A version stores the whole case document, including the copied report graphs, so an attached graph remains available after its original public link expires. The history panel opens older versions for review. If another session saves first, the case rejects stale saves and retains the unsaved draft in the editor.

From a saved case, choose a TRON or BTC address and run **Deep check**. The page streams the collection, analysis and save steps as the server reaches them. The sample covers up to 800 confirmed USDT-TRC20 transfers or 100 confirmed BTC transactions using the existing scoring rules. Each result is saved privately in a new case version, including coverage gaps and transaction evidence. A case can store up to 20 deep checks, subject to its storage size.

Use **Transfer tracing** to search between two saved case addresses on the same network. The search reads their saved deep-check history and shows a direct transfer or a chronological sequence of two transfers. Save a result to retain the transaction IDs, amounts, timestamps and source check IDs in a new case version. The case graph includes deep checks and saved paths. Searching and saving use stored data and require no blockchain requests.

Use **Case dossier** to download PDF, CSV or JSON for the saved version shown on screen. Select a past version in **Version history** to export it. PDF contains the case graph, timeline and saved paths with transaction links. CSV contains typed rows for the case, timeline, path hops and graph links. JSON preserves the structured dossier and its version. The export is available to the case owner and reads stored data.

### Environment variables

| Variable | Purpose |
|---|---|
| `TRONGRID_API_KEY` | Higher TronGrid rate limits (optional) |
| `TRON_INDEX_ADDRESSES` | Comma-separated list of up to five selected public TRON addresses for the daily USDT index (optional) |
| `OPENSANCTIONS_API_KEY` | Multi-country sanctions, owners and connections (optional) |
| `NEXT_PUBLIC_SITE_URL` | Canonical URL in production |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Accounts, saved reports, monitoring |
| `CRON_SECRET` | Protects the monitoring and TRON index cron endpoints |
| `NEXT_PUBLIC_AUTHOR_NAME`, `NEXT_PUBLIC_AUTHOR_LINKEDIN`, `NEXT_PUBLIC_GITHUB_REPO` | Author links on the "About the project" page |

### TRON USDT history index

Apply `supabase/migrations/20261130120949_wallet_tron_transfer_index.sql` to enable the index. Set `TRON_INDEX_ADDRESSES` to the selected public addresses. The server refreshes the previous 90 days of confirmed USDT-TRC20 transfer records once a day at 02:30 UTC. An empty list keeps the job idle.

Each refresh has a budget of 2,000 records per address. A failed or incomplete fetch leaves the last complete window and its update time in place. When live history is unavailable, wallet reports and graph branches can use that window and display its update time. Wallet monitoring continues to require live history.

## Data sources and licences

| Source | Used for | Licence / terms |
|---|---|---|
| [OFAC SDN list](https://sanctionssearch.ofac.treas.gov/) | Sanctioned TRON addresses | US government public data |
| [OpenSanctions](https://www.opensanctions.org/) | Multi-country lists, owners, connections | CC BY-NC 4.0 — used non-commercially |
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

Private matches cover the checked address and the counterparties displayed in the
report (up to 12). They do not affect the public score or override sanctions.
Saved report PDFs preserve the private matches at save time; the public address
PDF never includes personal labels. Recheck and save again for updated labels.

The protected daily Vercel cron (`/api/cron/monitor`, 03:00 UTC) refreshes the
**official OFAC SDN XML** into one atomic Supabase snapshot for TRON and Bitcoin,
then checks due monitors. XML/date/checksum/empty-list/count-regression validation
runs before replacement. A failed refresh retains the previous snapshot. After
7 days without a successful refresh, OFAC is marked unavailable and the report
incomplete. The account page shows the last successful refresh and failures.
Bundled source files remain a fallback if database access fails. Home-page source
counts describe the bundled file; each report shows the source version it used.
