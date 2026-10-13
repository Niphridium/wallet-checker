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
- **Connection map** — address → counterparties → owner → related entities, rendered with Cytoscape.js on the site and as a static diagram in the PDF.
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
| Note | 0 | Exchange-scale turnover, address-poisoning attempts (shown, not scored) |

Score = weight of the most serious finding + 15 % of the rest, capped at 100. Levels: 0–34 low, 35–69 medium, 70–100 high.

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

Node.js 20+.

Service address lists (`data/services-*.json`) are not published in this repository. On a fresh clone `npm install` puts small synthetic samples in their place, so the app builds and the tests run; the live demo uses the full lists. A Vercel build without the real lists fails on purpose instead of silently using the samples.

### Environment variables

| Variable | Purpose |
|---|---|
| `TRONGRID_API_KEY` | Higher TronGrid rate limits (optional) |
| `OPENSANCTIONS_API_KEY` | Multi-country sanctions, owners and connections (optional) |
| `NEXT_PUBLIC_SITE_URL` | Canonical URL in production |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Accounts, saved reports, monitoring |
| `CRON_SECRET` | Protects the monitoring cron endpoint |
| `NEXT_PUBLIC_AUTHOR_NAME`, `NEXT_PUBLIC_AUTHOR_LINKEDIN`, `NEXT_PUBLIC_GITHUB_REPO` | Author links on the "About the project" page |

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
