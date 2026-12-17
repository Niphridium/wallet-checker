/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (typeof imports === 'function') return imports(name);
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error(`Unexpected dependency in ${file}: ${name}`);
  }, fixture, fixture.exports);
  return fixture.exports;
}

const address = 'fixture-address';
const origin = 'https://wallet.example';
const reportRoute = 'src/app/[lang]/(report)/report/[id]';
const i18n = {
  DEFAULT_LANG: 'en',
  getDict: () => ({ report: { snapshotMissing: 'Missing', snapshotUnavailable: 'Unavailable' }, pdf: { fileName: 'nexus-check' },
    api: { rateLimit: reason => `Limit: ${reason}`, badRequest: 'Bad request', noAddress: 'No address' } }),
  href: (route, lang) => `/${lang}${route}`,
  isLang: lang => lang === 'ru' || lang === 'en',
};

function fixtureStore() {
  const rows = new Map();
  let unavailable = false;
  const adapter = {
    storageConfigured: () => true,
    storageClient: () => ({
      from(table) {
        assert.equal(table, 'wallet_check_snapshots');
        return {
          delete() {
            return { lte: async (key, limit) => {
              assert.equal(key, 'expires_at');
              for (const [id, row] of rows) if (row.expires_at <= limit) rows.delete(id);
              return { error: null };
            } };
          },
          insert(row) {
            assert.ok(!rows.has(row.id));
            rows.set(row.id, structuredClone(row));
            return { error: null };
          },
          select(columns) {
            if (columns === 'expires_at') {
              // The row cap: expiry of the row just past the newest N.
              return { order(key, { ascending }) {
                assert.deepEqual([key, ascending], ['expires_at', false]);
                return { range: async (from, to) => ({ error: null, data: [...rows.values()].map(row => row.expires_at)
                  .sort().reverse().slice(from, to + 1).map(expires_at => ({ expires_at })) }) };
              } };
            }
            assert.equal(columns, 'id,payload,digest,expires_at');
            return {
              eq(key, id) {
                assert.equal(key, 'id');
                return {
                  gt(expiryKey, now) {
                    assert.equal(expiryKey, 'expires_at');
                    return {
                      maybeSingle: () => {
                        const row = rows.get(id);
                        if (unavailable) return { data: null, error: {} };
                        return { data: row?.expires_at > now ? structuredClone(row) : null, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    }),
  };
  const storage = () => load('src/lib/storage/check-snapshots.ts', {
    'server-only': {}, './server': adapter,
    'node:crypto': require('node:crypto'),
    'node:fs/promises': require('node:fs/promises'),
    'node:path': require('node:path'),
  });
  return { rows, storage, fail: () => { unavailable = true; } };
}

/** The daily limits (src/shared/budget/budget.ts) over a database that answers `answer` to every reservation. */
function budget(answer = 'ok', calls = []) {
  return load('src/shared/budget/budget.ts', name => name === 'server-only' ? {} : name === '@/lib/storage/server'
    ? { storageConfigured: () => true, storageClient: () => ({ rpc: async (fn, args) => { calls.push([fn, args]); return { data: answer, error: null }; } }) }
    : require(name));
}
const ownerRoute = load('src/lib/api/owner-route.ts', { 'server-only': {}, '@/app/routes.manifest': {}, '@/lib/storage/server': {} });

function checkRoute(storage, buildReport, limits = budget()) {
  return load('src/app/api/check/route.ts', {
    zod: require('zod'),
    '@/lib/api/cross-site': load('src/lib/api/cross-site.ts', {}),
    '@/lib/api/owner-route': ownerRoute,
    '@/lib/chains/address': { validateAddress: async value => ({ ok: true, address: value }) },
    '@/lib/i18n': i18n,
    '@/lib/i18n/report': {},
    '@/lib/risk/engine': { buildReport },
    '@/lib/storage/check-snapshots': storage,
    '@/lib/storage/server': { storageConfigured: () => false, requestOwner: async () => ({ refusal: 'sign_in' }) },
    '@/shared/budget/budget': limits,
  });
}

function pdfRoute(storage, renders, pdf) {
  return load(`${reportRoute}/pdf/route.ts`, {
    '@react-pdf/renderer': pdf?.renderer ?? { renderToBuffer: async document => Buffer.from(`%PDF-\n${JSON.stringify(document)}`) },
    '@/lib/i18n': pdf?.i18n ?? i18n,
    '@/lib/pdf/ReportDocument': { ReportDocument: props => {
      const doc = pdf ? pdf.ReportDocument(props) : props;
      renders.push(pdf ? doc : props);
      return doc;
    } },
    '@/lib/storage/check-snapshots': storage,
  });
}

function reportPage(storage, buildReport, overrides = {}, lang = 'en') {
  const imports = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: require('react'),
    'next/link': () => null,
    'next/headers': { headers: async () => new Headers() },
    '@/lib/api/cross-site': load('src/lib/api/cross-site.ts', {}),
    'next/server': { connection: async () => {} },
    'next/navigation': { redirect: url => { throw new Error(`Redirect: ${url}`); } },
    '@/lib/storage/server': {},
    '@/lib/storage/check-snapshots': storage,
    '@/lib/chains/address': { validateAddress: async value => ({ ok: true, address: value }) },
    '@/lib/chains/chain': reportModules()('lib/chains/chain'),
    '@/lib/i18n': i18n,
    '@/lib/i18n/params': { langFrom: async () => lang },
    '@/lib/i18n/report': {},
    '@/lib/risk/engine': { buildReport },
    '@/lib/risk/graph': {},
    '@/shared/short-addr': load('src/shared/short-addr.ts'),
    '@/shared/budget/budget': budget(),
  };
  for (const name of ['AddressGroups', 'Disclaimer', 'EntitySection', 'RelationGraph', 'Hint', 'ReportActions', 'ReportOwnerActions', 'PersonalMatches', 'SaveReport', 'Evidence', 'RiskScale']) {
    imports[`@/components/${name}`] = {};
  }
  // Pass 2: the page draws with the shared primitives and a colocated retry button.
  const real = reportModules();
  for (const name of ['AddressText', 'Badge', 'Button', 'DataTable', 'Disclosure', 'Notice', 'PageHeader', 'Panel']) {
    imports[`@/components/ui/${name}`] = real(`components/ui/${name}`);
  }
  // Design A: the details segments hold every panel in the page; icons come from lucide.
  imports['@/components/ReportSegments'] = real('components/ReportSegments');
  imports['lucide-react'] = require('lucide-react');
  imports['./RetryButton'] = {};
  const page = load(`${reportRoute}/page.tsx`, { ...imports, ...overrides }).default;
  return async id => {
    const tree = await page({ params: Promise.resolve({ id, lang }), searchParams: Promise.resolve({}) });
    const reportContent = tree.props.children[1].props.children;
    return reportContent.type(reportContent.props);
  };
}

function result(score) {
  return {
    id: address, address, chain: 'tron', score, verdict: 'clean',
    generatedAt: '2026-11-29T01:00:00Z', flags: [], sources: [], evidence: [],
    personalMatches: [{ label: 'private fixture' }],
  };
}

function pdfRequest(route, id, lang = 'en') {
  return route.GET(new Request(`${origin}/${lang}/report/${id}/pdf`), {
    params: Promise.resolve({ id, lang }),
  });
}

test('address page allocates a snapshot, and the ID page and PDF only read it', async () => {
  const db = fixtureStore();
  let built = 0;
  const resolvePage = reportPage(db.storage(), async value => {
    assert.equal(value, address);
    built++;
    return result(12);
  });
  let url;
  await assert.rejects(resolvePage(address), error => {
    url = error.message.replace('Redirect: ', '');
    return url.startsWith('/en/report/');
  });
  const id = url.split('/').at(-1);
  assert.equal(db.storage().isCheckId(id), true);
  assert.equal(built, 1);

  const noRescan = () => { throw new Error('Unexpected provider check'); };
  const samePage = reportPage(db.storage(), noRescan);
  const page = await samePage(id);
  assert.equal(page.props.report.id, id);
  assert.equal(page.props.report.score, 12);
  assert.equal(Object.hasOwn(page.props.report, 'personalMatches'), false);

  const renders = [];
  const download = pdfRoute(db.storage(), renders);
  for (let i = 0; i < 2; i++) {
    const response = await pdfRequest(download, id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Check-Id'), id);
    assert.equal(response.headers.get('X-Report-Sha256'), createHash('sha256').update(db.rows.get(id).payload).digest('hex'));
    assert.match(await response.text(), /^%PDF-/);
  }
  for (const props of renders) {
    assert.deepEqual(props.report, page.props.report);
    assert.equal(props.meta.onlineUrl, origin + url);
  }
  assert.equal(built, 1);
  assert.equal(db.rows.size, 1);
});

function reportModules(renderer) {
  const root = path.join(__dirname, '..');
  const modules = new Map();
  function resolve(file) {
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')]
      .find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) throw new Error(file);
    if (modules.has(target)) return modules.get(target);
    const value = load(path.relative(root, target), name => {
      if (name === '@react-pdf/renderer') return renderer;
      if (name === 'server-only') return {};
      if (name.startsWith('@/')) return resolve(path.join(root, 'src', name.slice(2)));
      if (name.startsWith('.')) return resolve(path.resolve(path.dirname(target), name));
      return require(name);
    });
    modules.set(target, value);
    return value;
  }
  return name => resolve(path.join(root, 'src', name));
}

function pdfText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(pdfText).join(' ');
  if (!node?.props) return '';
  if (typeof node.type === 'function') return pdfText(node.type(node.props));
  return pdfText(node.props.children);
}

function parityResult(chain, coverage) {
  const report = result(coverage === 'failed' ? 0 : 90);
  const btc = chain === 'bitcoin';
  const wallet = btc ? 'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y' : 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
  const asset = btc ? 'BTC' : 'USDT';
  const time = Date.parse('2026-11-28T00:00:00Z');
  const hasHistory = coverage !== 'failed';
  const evidence = hasHistory ? Array.from({ length: 10 }, (_, i) => ({
    txId: i.toString(16).repeat(64), timestamp: time + 3600000 * i, direction: 'incoming',
    amount: 1, asset, from: ['counterparty'], to: [wallet], attribution: btc ? 'utxo' : 'direct',
  })) : [];
  if (hasHistory) evidence[1] = evidence[0];
  return {
    ...report,
    id: wallet,
    address: wallet,
    chain,
    level: hasHistory ? 'high' : 'low',
    verdict: hasHistory ? 'high' : 'insufficient',
    methodologyVersion: btc ? 'btc-v2' : 'tron-v2',
    complete: coverage === 'complete',
    flags: [
      ...(hasHistory ? [{ code: 'OFAC_COUNTERPARTY', source: 'ofac_sdn', severity: 'high', params: { amount: 1, count: 1 }, evidence: [{ kind: 'transactions', indexes: [0, 1] }] }] : []),
      { code: 'SERVICE_MATCH', source: 'services', severity: 'info', params: { name: 'Fixture label' } },
    ],
    facts: { transfersAnalyzed: evidence.length, windowFrom: hasHistory ? time : undefined, windowTo: evidence.at(-1)?.timestamp, windowTruncated: coverage === 'truncated', historyStatus: hasHistory ? 'checked' : 'error', usdtIn: 0, usdtOut: 0 },
    sources: [
      { id: 'ofac_sdn', status: 'checked', note: { kind: 'ofac', publishDate: '2026-11-27', count: 50 } },
      { id: 'onchain', status: hasHistory ? 'checked' : 'error', note: hasHistory
        ? { kind: 'transfers', count: evidence.length, truncated: coverage === 'truncated', from: time, to: evidence.at(-1).timestamp }
        : { kind: 'error' } },
      ...(coverage === 'truncated' ? [{ id: 'opensanctions', status: 'error', note: { kind: 'error' } }] : []),
      ...(coverage === 'complete' ? [{ id: 'opensanctions', status: 'unavailable', note: { kind: 'error', reason: 'quota_exhausted' } }] : []),
    ],
    evidence,
    counterparties: [],
  };
}

test('TRON and BTC HTML and downloaded PDFs show matching snapshot data, coverage, factors and links', async () => {
  const renderer = await import('@react-pdf/renderer');
  const { renderToStaticMarkup } = require('react-dom/server');
  const modules = reportModules(renderer);
  const appI18n = modules('lib/i18n');
  const reportI18n = modules('lib/i18n/report');
  const { ReportDocument } = modules('lib/pdf/ReportDocument.tsx');
  const { Evidence } = modules('components/Evidence.tsx');
  const { RiskScale } = modules('components/RiskScale.tsx');
  const react = require('react');
  const htmlText = html => html.replace(/<[^>]*>/g, ' ').replace(/<!--.*?-->/g, ' ').replace(/\s+/g, ' ');
  const normalized = text => text.replace(/\s+/g, ' ').trim();
  const overrides = {
    '@/lib/i18n': appI18n,
    '@/lib/i18n/report': reportI18n,
    '@/lib/storage/server': { storageConfigured: () => false },
    '@/components/ReportActions': { ReportActions: () => null },
    '@/components/AddressGroups': { AddressGroups: () => null },
    '@/components/Disclaimer': { Disclaimer: () => null },
    '@/components/Hint': { Hint: ({ children }) => children ?? null },
    '@/components/RiskScale': { RiskScale },
    '@/components/Evidence': { Evidence },
  };
  const db = fixtureStore();
  const noRescan = () => { throw new Error('Unexpected provider check'); };
  const rendered = [];
  const download = pdfRoute(db.storage(), rendered, { renderer, ReportDocument, i18n: appI18n });
  for (const [chain, lang, coverage] of [
    ['tron', 'ru', 'complete'], ['tron', 'en', 'truncated'],
    ['bitcoin', 'en', 'complete'], ['bitcoin', 'ru', 'failed'],
  ]) {
    const { report } = await db.storage().storeCheckSnapshot(parityResult(chain, coverage));
    const summary = reportI18n.reportPresentation(report, lang);
    const page = await reportPage(db.storage(), noRescan, overrides, lang)(report.id);
    const html = renderToStaticMarkup(react.createElement(page.type, page.props));
    const response = await pdfRequest(download, report.id, lang);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Check-Id'), report.id);
    assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="nexus-check_${report.address}_${report.generatedAt.slice(0, 10)}.pdf"`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const document = rendered.at(-1);
    assert.ok(document.props.subject.includes(summary.network));
    const printed = normalized(pdfText(document));
    const webpage = htmlText(html);
    const dict = appI18n.getDict(lang);
    for (const value of [
      report.id, report.methodologyVersion, summary.network, summary.historyWindow, summary.coverageStatus,
      summary.partial, summary.limitedHistory, summary.noCounterparties, reportI18n.verdictText(report, lang),
      ...summary.sources.flatMap(source => [source.label, source.text]),
      ...report.flags.flatMap(flag => {
        const text = reportI18n.flagText(flag, lang, chain);
        return [text.title, text.detail, dict.severity[flag.severity]];
      }),
    ].filter(Boolean)) {
      assert.ok(webpage.includes(normalized(value)), `HTML (${chain}/${lang}): ${value}`);
      assert.ok(printed.includes(normalized(value)), `PDF (${chain}/${lang}): ${value}`);
    }
    const sourceText = id => summary.sources.find(source => source.id === id).text;
    if (coverage === 'complete') {
      // OpenSanctions without credits: named as not checked, without the incomplete-check banner.
      assert.equal(summary.partial, undefined);
      assert.ok(sourceText('opensanctions').startsWith(lang === 'ru' ? 'не проверено · ' : 'not checked · '));
    } else {
      // Snapshots stored before error reasons existed keep a neutral text.
      assert.ok(sourceText(coverage === 'failed' ? 'onchain' : 'opensanctions').endsWith(lang === 'ru' ? 'источник не ответил' : 'source did not respond'));
    }
    if (coverage === 'failed') {
      assert.ok(!html.includes('role="meter"'));
      assert.ok(!printed.includes(dict.report.outOf));
      assert.ok(!printed.includes(dict.report.keyTransactions));
    } else {
      assert.ok(html.includes('aria-valuenow="90"'));
      assert.ok(printed.includes(`90 ${dict.report.outOf}`));
      assert.equal(summary.keyTransactions.length, 8);
      assert.equal(summary.keyTransactions[0].txId, '0'.repeat(64));
      assert.ok(!summary.keyTransactions.some(tx => tx.txId === '2'.repeat(64)));
      for (const tx of summary.keyTransactions) {
        assert.ok(html.includes(`href="${tx.href}"`));
        assert.ok(printed.includes(tx.txId));
        assert.ok(bytes.includes(tx.href));
      }
      assert.ok(bytes.includes(`${origin}/${lang}/report/${report.id}`));
    }
    if (process.env.WALLET_PDF_TEST_OUTPUT) {
      fs.writeFileSync(path.join(process.env.WALLET_PDF_TEST_OUTPUT, `${chain}-${lang}-${coverage}.pdf`), bytes);
    }
  }
});

// Reports saved between October and December 2026 may hold an OpenSanctions finding and owner profile. They are evidence
// and must keep opening, on the page and in the PDF, although the site no longer queries OpenSanctions.
test('a snapshot saved while OpenSanctions was used still shows its finding, owner profile and source on the page and in the PDF', async () => {
  const renderer = await import('@react-pdf/renderer');
  const { renderToStaticMarkup } = require('react-dom/server');
  const react = require('react');
  const modules = reportModules(renderer);
  const appI18n = modules('lib/i18n');
  const reportI18n = modules('lib/i18n/report');
  const { ReportDocument } = modules('lib/pdf/ReportDocument.tsx');
  const { EntityCard } = load('src/components/EntitySection.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/link': ({ href, children, ...props }) => react.createElement('a', { href, ...props }, children),
    '@/lib/i18n': appI18n,
    '@/lib/i18n/report': reportI18n,
    '@/components/ui/AddressText': modules('components/ui/AddressText.tsx'),
    '@/components/ui/Badge': modules('components/ui/Badge.tsx'),
    '@/components/ui/Panel': modules('components/ui/Panel.tsx'),
  });
  const overrides = {
    '@/lib/i18n': appI18n,
    '@/lib/i18n/report': reportI18n,
    '@/lib/storage/server': { storageConfigured: () => false },
    '@/components/ReportActions': { ReportActions: () => null },
    '@/components/AddressGroups': { AddressGroups: () => null },
    '@/components/Disclaimer': { Disclaimer: () => null },
    '@/components/Hint': { Hint: ({ children }) => children ?? null },
    '@/components/RiskScale': modules('components/RiskScale.tsx'),
    '@/components/Evidence': modules('components/Evidence.tsx'),
    '@/components/EntitySection': { EntityCard },
    // The owner profile also becomes a node of the connection map.
    '@/lib/risk/graph': { buildGraph: report => { graphs.push(modules('lib/risk/graph').buildGraph(report)); return graphs.at(-1); } },
    '@/components/RelationGraph': { RelationGraph: () => null },
  };
  const graphs = [];
  const db = fixtureStore();
  const rendered = [];
  const download = pdfRoute(db.storage(), rendered, { renderer, ReportDocument, i18n: appI18n });
  const htmlText = html => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const normalized = text => text.replace(/\s+/g, ' ').trim();
  for (const [chain, lang] of [['tron', 'ru'], ['bitcoin', 'en']]) {
    const base = parityResult(chain, 'complete');
    const stored = {
      ...base, score: 90, level: 'high', verdict: 'sanctioned_intl',
      flags: [{ code: 'WATCHLIST_MATCH', source: 'opensanctions', severity: 'high', params: { name: 'Fixture Holder', count: 1, sanctioned: true },
        evidence: [{ kind: 'watchlist', address: base.address, walletId: 'fixture-wallet', datasets: ['fixture_list'] }] }],
      sources: [...base.sources.filter(source => source.id !== 'opensanctions'),
        { id: 'opensanctions', status: 'checked', note: { kind: 'opensanctions', matched: true } }],
      entity: { id: 'fixture-holder', name: 'Fixture Holder', schema: 'Person', aliases: [], countries: [], topics: ['sanction'],
        sanctions: [{ authority: 'Fixture authority', program: 'Fixture programme' }], wallets: [], links: [],
        url: 'https://www.opensanctions.org/entities/fixture-holder/' },
      watchlist: { topics: ['sanction'], datasets: ['fixture_list'] },
    };
    const { report } = await db.storage().storeCheckSnapshot(stored);
    const page = await reportPage(db.storage(), () => { throw new Error('Unexpected provider check'); }, overrides, lang)(report.id);
    assert.deepEqual(page.props.report.entity, stored.entity);
    const html = renderToStaticMarkup(react.createElement(page.type, page.props));
    const response = await pdfRequest(download, report.id, lang);
    assert.equal(response.status, 200);
    const printed = normalized(pdfText(rendered.at(-1)));
    const webpage = htmlText(html);
    const dict = appI18n.getDict(lang);
    const summary = reportI18n.reportPresentation(report, lang);
    const source = summary.sources.find(item => item.id === 'opensanctions');
    assert.equal(source.label, lang === 'ru' ? 'OpenSanctions (больше не используется)' : 'OpenSanctions (no longer used)');
    const flag = reportI18n.flagText(report.flags[0], lang, chain);
    for (const value of [source.label, source.text, flag.title, reportI18n.verdictText(report, lang), 'Fixture Holder', 'Fixture authority', dict.entity.note]) {
      assert.ok(webpage.includes(normalized(value)), `HTML (${chain}/${lang}): ${value}`);
      assert.ok(printed.includes(normalized(value)), `PDF (${chain}/${lang}): ${value}`);
    }
    assert.ok(html.includes('href="https://www.opensanctions.org/entities/fixture-holder/"'));
    assert.ok(graphs.at(-1).nodes.some(node => node.type === 'entity' && node.fullLabel === 'Fixture Holder'));
  }
});

function workbookRows(buffer) {
  const { unzipSync } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const { XMLParser } = require('fast-xml-parser');
  const parser = new XMLParser({
    ignoreAttributes: false, parseTagValue: false,
    isArray: (_name, path) => ['worksheet.sheetData.row', 'worksheet.sheetData.row.c', 'sst.si'].includes(path),
  });
  const zip = unzipSync(new Uint8Array(buffer));
  const xml = name => Buffer.from(zip[name]).toString();
  const strings = zip['xl/sharedStrings.xml'] ? parser.parse(xml('xl/sharedStrings.xml')).sst.si.map(item => item.t) : [];
  return index => parser.parse(xml(`xl/worksheets/sheet${index}.xml`)).worksheet.sheetData.row.map(row => {
    const cells = [];
    for (const cell of row.c ?? []) {
      const column = cell['@_r'].charCodeAt(0) - 'A'.charCodeAt(0);
      cells[column] = cell['@_t'] === 's' ? strings[Number(cell.v)] : cell.is?.t ?? cell.v ?? null;
    }
    return cells;
  });
}

test('TRON graph and Excel use the same stored snapshot for top 20 and remaining connections', async () => {
  const db = fixtureStore();
  const modules = reportModules();
  const graphLib = modules('lib/risk/graph');
  const workbookLib = modules('lib/risk/graph-xlsx');
  const route = load(`${reportRoute}/xlsx/route.ts`, {
    '@/lib/i18n': i18n,
    '@/lib/risk/graph': graphLib,
    '@/lib/risk/graph-xlsx': workbookLib,
    '@/lib/storage/check-snapshots': db.storage(),
  });
  const base = parityResult('tron', 'complete');
  const peer = i => `fixture-peer-${String(i).padStart(2, '0')}`;
  const date = Date.parse('2026-11-30T06:00:00Z');
  const transfer = (i, amount, incoming = false) => ({
    txId: (incoming ? 100 + i : i).toString(16).padStart(64, '0'), timestamp: date,
    amount, amountUnits: String(amount * 1000000), asset: 'USDT', attribution: 'direct',
    from: [incoming ? peer(i) : base.address], to: [incoming ? base.address : peer(i)],
  });
  const evidence = Array.from({length: 25}, (_, index) => transfer(index, index + 1));
  evidence.push(transfer(0, 30, true), transfer(25, 0));
  const { report, digest } = await db.storage().storeCheckSnapshot({ ...base, evidence });
  const page = await reportPage(db.storage(), () => { throw Error('New scan was unexpected'); })(report.id);
  const graph = graphLib.buildGraph(page.props.report);
  const ranked = graphLib.rankTronCounterparties(graph);
  assert.deepEqual(ranked.slice(0, 2).map(item => item.address), [peer(0), peer(24)]);
  assert.equal(ranked.length, 25);
  const remaining = ranked.slice(graphLib.TRON_VISIBLE_COUNTERPARTIES);
  assert.equal(remaining.length, 5);
  const hidden = new Set(remaining.map(item => item.id));
  assert.equal(graphLib.visibleTronGraph(graph, hidden).nodes.length, 21);
  hidden.delete(remaining[0].id);
  assert.equal(graphLib.visibleTronGraph(graph, hidden).nodes.length, 22);

  const request = id => route.GET(new Request(`${origin}/en/report/${id}/xlsx`), { params: Promise.resolve({id,lang:'en'}) });
  const reply = await request(report.id);
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('X-Check-Id'), report.id);
  assert.equal(reply.headers.get('X-Report-Sha256'), digest);
  assert.equal(reply.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(reply.headers.get('Content-Disposition'), `attachment; filename="nexus-graph-${report.id}.xlsx"`);
  assert.equal((await request(report.address)).status, 404);
  const rows = workbookRows(await reply.arrayBuffer());
  assert.equal(rows(1)[1][1], report.id);
  assert.equal(rows(1)[4][1], digest);
  assert.deepEqual(rows(2).slice(1).map(row => [row[1], row[3], row[4]]),
    ranked.map((item,index) => [item.address,item.amount.toString(),index < 20 ? 'Yes' : 'No']));
  assert.equal(rows(4).length, graph.edges.length + 1);
  assert.deepEqual(rows(5).slice(1).map(row => [row[3], row[6], row[8]]),
    graph.edges.flatMap(edge => edge.transactions.map(tx => [tx.txId, tx.amountUnits, '2026-11-30 11:00:00'])));
  assert.equal(db.rows.size, 1);
});

test('Excel preserves exact USDT and satoshi values on both connection and transaction rows', async () => {
  const { graphXlsx } = reportModules()('lib/risk/graph-xlsx');
  const cases = [
    { asset: 'USDT', units: '9007199254740999', decimal: '9007199254.740999' },
    { asset: 'BTC', units: '5', decimal: '0.00000005' },
  ];
  for (const { asset, units, decimal } of cases) {
    const graph = { nodes: [], edges: [{
      id: 'connection', kind: 'transfer', source: 'a', target: 'b', asset, volumeUnits: units,
      transactions: [{ txId: 'd'.repeat(64), amount: Number(decimal), ...(asset === 'USDT' ? { amountUnits: units } : {}) }],
    }] };
    const rows = workbookRows(await graphXlsx(graph, { id: 'fixture', version: 2, createdAt: '2026-12-01' }, 'en'));
    for (const sheet of [4, 5]) {
      const data = rows(sheet)[1];
      assert.equal(data[6], units);
      if (asset === 'USDT') assert.equal(data[5], decimal);
      else assert.equal(Number(data[5]), Number(decimal));
    }
  }
});

test('Excel preserves all disputed observations outside transfer totals in the same graph snapshot', async () => {
  const { graphXlsx } = reportModules()('lib/risk/graph-xlsx');
  const hash = 'a'.repeat(64);
  const observations = ['9007199254740999','7000000'].map(amountUnits => ({
    source:'account_history',from:'sender',to:'receiver',amountUnits,timestamp:1000,
  }));
  const graph = { nodes:[],edges:[],tronTransferConflicts:[{txId:hash,eventIndex:4,observations}] };
  const decision = {txId:hash,eventIndex:4,mode:'verify',note:'Audited',version:3,savedAt:'2026-12-01',match:{block:77,observation:observations[0]}};
  const rows = workbookRows(await graphXlsx(graph,{id:'fixture',version:3,createdAt:'2026-12-01',transferDecisions:[decision]},'en'));
  assert.deepEqual(rows(7)[1].slice(0,10),[hash,'4','Receipt matched','Audited','3','2026-12-01','77','sender','receiver',observations[0].amountUnits]);
  assert.equal(rows(4).length,1);
  assert.equal(rows(5).length,1);
  assert.deepEqual(rows(6).slice(1).map(row=>[row[0],row[6]]),observations.map(row=>[hash,row.amountUnits]));
});

test('API gives repeat checks distinct IDs and PDF cannot fall back to a fresh check', async () => {
  const db = fixtureStore();
  let built = 0;
  const create = checkRoute(db.storage(), async () => result(++built));
  const request = () => new Request(`${origin}/api/check`, {
    method: 'POST',
    body: JSON.stringify({ address, lang: 'en' }),
  });
  const one = await (await create.POST(request())).json();
  const two = await (await create.POST(request())).json();
  assert.notEqual(one.id, two.id);
  assert.equal(one.reportUrl, `/en/report/${one.id}`);
  assert.equal(one.pdfUrl, `/en/report/${one.id}/pdf`);
  assert.equal(built, 2);

  const renders = [];
  const download = pdfRoute(db.storage(), renders);
  assert.equal((await pdfRequest(download, one.id)).status, 200);
  assert.equal(renders[0].report.score, 1);
  assert.equal((await pdfRequest(download, address)).status, 404);

  db.rows.get(one.id).expires_at = '2000-01-01T00:00:00Z';
  assert.equal((await pdfRequest(download, one.id)).status, 404);
  assert.equal((await pdfRequest(download, '3c76cc06-7921-47cf-a502-4c423f5d9782')).status, 404);

  db.rows.get(two.id).digest = '0'.repeat(64);
  assert.equal((await pdfRequest(download, two.id)).status, 503);
  db.fail();
  assert.equal((await pdfRequest(download, two.id)).status, 503);
  assert.equal(renders.length, 1);
  assert.equal(built, 2);
});

test('a stored TRON report keeps native TRX and USDT between the same peers separate on the graph and in Excel', async () => {
  const modules = reportModules(), { buildGraph, rankTronCounterparties } = modules('lib/risk/graph');
  const { filterGraphTransfers, parseTransferFilter } = modules('lib/risk/graph-transfer-filter');
  const { graphXlsx } = modules('lib/risk/graph-xlsx');
  const base = parityResult('tron', 'complete'), root = base.address, peer = 'fixture-peer', hash = 'c'.repeat(64);
  const native = { from:peer,to:root,txId:hash,units:'3',contractIndex:0,timestamp:1800000000000,direction:'incoming' };
  const graph = buildGraph({ ...base, counterparties:[], evidence:[{ from:[peer],to:[root],txId:hash,amount:5200,
    amountUnits:'5200000000',timestamp:native.timestamp,asset:'USDT',attribution:'direct',direction:'incoming' }],
    nativeTrxHistory:{ status:'partial',scanned:200,hasMore:true,transfers:[native, native,
      { ...native,units:'4',contractIndex:1 }, { ...native,from:root,to:peer,txId:'d'.repeat(64),units:'2000000' },
      { ...native,from:root,to:root,txId:'a'.repeat(64),units:'8' }] } });
  assert.equal(new Set(graph.edges.map(edge=>edge.id)).size,graph.edges.length);
  const incoming = graph.edges.filter(edge=>edge.source==='a:'+peer && edge.target==='a:'+root);
  assert.deepEqual(incoming.map(e=>[e.asset,e.transactions[0].amountUnits]).sort(),[['TRX','7'],['USDT','5200000000']]);
  assert.equal(incoming.find(e=>e.asset==='TRX').transactions[0].eventCount,2);
  assert.equal(rankTronCounterparties(graph,'TRX')[0].amount,2000007n);
  assert.equal(rankTronCounterparties(graph)[0].amount,5200000000n);
  assert.equal(graph.transferWindows[0].nativeStatus,'partial');
  const { filter }=parseTransferFilter({asset:'TRX',minimum:'0.000007',from:'',through:''});
  const filtered=filterGraphTransfers(graph,filter);
  assert.equal(filtered.edges.length,3);
  assert.ok(filtered.edges.every(e=>e.asset==='TRX'));
  const xlsx = workbookRows(await graphXlsx(graph,{id:'s',createdAt:base.generatedAt},'en'));
  assert.deepEqual(xlsx(3)[1].slice(1,4),[peer,'2.000007','2000007']);
  assert.deepEqual(xlsx(6).slice(1).map(row=>[row[3],row[4],row[6]]).sort(),
    graph.edges.flatMap(edge=>edge.transactions.map(tx=>[tx.txId,edge.asset,tx.amountUnits])).sort());
});

test('account actions take the retained server snapshot even when a different report is submitted', async () => {
  const db = fixtureStore();
  const storage = db.storage();
  const { report } = await storage.storeCheckSnapshot(result(10));
  assert.deepEqual(await storage.resolveSubmittedReport(report.id), report);
  for (const value of ['invalid', undefined, { report: result(99), signature: 'a'.repeat(64) }]) {
    assert.equal(await storage.resolveSubmittedReport(value), null);
  }
  db.rows.get(report.id).expires_at = '2001-01-01T00:00:00Z';
  assert.equal(await storage.resolveSubmittedReport(report.id), null);
});

test('Excel and both transfer CSV views use the quote for the exact saved transfer only', async () => {
  const modules = reportModules();
  const { graphXlsx } = modules('lib/risk/graph-xlsx');
  const { graphTransactionsCsv, graphTransferRowsCsv } = modules('lib/risk/graph-transactions-csv');
  const timestamp = Date.parse('2026-12-01T04:00:00Z');
  const hash = 'a'.repeat(64);
  for (const asset of ['BTC', 'USDT', 'TRX']) {
    const source = 'a:owner', target = 'a:peer';
    const units = asset === 'BTC' ? '100000000' : '1000000';
    const tx = { amount: 1, txId: hash, timestamp };
    const edge = { id: 'direct', kind: 'transfer', source, target, asset, volumeUnits: units, transactions: [tx] };
    const alternatives = [
      { ...edge, id: 'reverse', source: target, target: source },
      { ...edge, id: 'unrelated', target: 'a:different' },
      { ...edge, id: 'changed', transactions: [{ ...tx, amount: 2 }] },
      { ...edge, id: 'unknown', transactions: [{ ...tx, timestamp: undefined }] },
      { ...edge, id: 'later', transactions: [{ ...tx, timestamp: timestamp + 1 }] },
    ];
    const quote = { asOf: '2026-12-01T03:59:00Z', transferAt: '2026-12-01T04:00:00Z', units, rate: '84321.1000000001', source: 'https://example.com/archive' };
    const note = { transfer: { asset, from: 'owner', to: 'peer', txId: hash.toUpperCase() }, usdQuote: quote };
    const graph = { nodes: [{ id: source, type: 'address', address: 'owner' }, { id: target, type: 'wallet', address: 'peer' }], edges: [edge, ...alternatives] };
    const book = workbookRows(await graphXlsx(graph, { id: 'case', version: 4, createdAt: quote.transferAt }, 'en', {}, [], [], undefined, [note]));
    const connections = book(asset === 'TRX' ? 5 : 4);
    assert.deepEqual(connections[0].slice(14), ['Analyst estimate, USD','Valuation coverage','Hashes with rate']);
    assert.equal(Number(connections[1][14]),84321.1);
    assert.equal(connections[1][15],'Complete');
    assert.ok(connections.slice(2).every(row=>row[14] == null));
    const { connectionUsdEstimate, visibleUsdFlows } = modules('lib/cases/transfer-estimate');
    const small = {...note, usdQuote:{...quote,rate:'0.004'}};
    const anotherHash = 'b'.repeat(64);
    const second = {...small, transfer:{...small.transfer,txId:anotherHash}};
    const two = {...edge,volumeUnits:String(BigInt(units)*2n),transactions:[tx,{...tx,txId:anotherHash}]};
    assert.deepEqual(connectionUsdEstimate([small,second],two),{amount:'0.01',subcent:false,valued:2,hashes:2,complete:true});
    assert.deepEqual(connectionUsdEstimate([small],two),{amount:'0.00',subcent:true,valued:1,hashes:2,complete:false});
    assert.equal(connectionUsdEstimate([small],{...edge,volumeUnits:two.volumeUnits}).complete,false);
    assert.equal(connectionUsdEstimate([small],alternatives[0]),undefined);
    const missing = {...edge,id:'missing',target:'a:other'};
    const flows = visibleUsdFlows([small,second], [{edge:two,direction:'out'},{edge:missing,direction:'out'},{edge:alternatives[0],direction:'in'}]);
    assert.equal(flows[0].estimate,undefined);
    assert.deepEqual(flows[1].estimate,{amount:'0.01',subcent:false,complete:false});
    assert.equal(flows[1].valued,1);
    const rows = book(asset === 'TRX' ? 6 : 5);
    assert.deepEqual(rows[0].slice(10), ['Analyst estimate, USD','USD rate per unit','Rate time, UTC','Rate source']);
    assert.equal(Number(rows[1][10]),84321.1);
    assert.equal(rows[1][11],quote.rate);
    assert.deepEqual(rows[1].slice(12),[quote.asOf, quote.source]);
    assert.ok(rows.slice(2).every(row=>row[10] == null && row[13] == null));
    if (asset === 'BTC') {
      assert.equal(book(2)[0][3], 'Satoshis');
      assert.equal(book(2)[1][1], 'peer');
      assert.equal(book(2)[1][3], '500000000');
    }
    const csvRow = graphTransactionsCsv(edge, [tx], [note]).split('\r\n')[1];
    const csv = graphTransferRowsCsv(graph.edges.map(e => ({ edge: e, tx: e.transactions[0] })), [note]).split('\r\n');
    assert.equal(csv[1],csvRow);
    assert.ok(csvRow.includes(quote.source));
    assert.ok(csv.slice(2,-1).every(row=>row.endsWith(',"","","",""')));
    const prior = workbookRows(await graphXlsx(graph,{ id:'case', version:3, createdAt:quote.transferAt },'en'));
    assert.equal(prior(asset === 'TRX' ? 6 : 5)[0].length,10);
  }
});

test('empty saved Bitcoin snapshots keep BTC units in Excel without fabricating counterparties', async () => {
  const { graphXlsx } = reportModules()('lib/risk/graph-xlsx');
  const rows = workbookRows(await graphXlsx({ nodes: [], edges: [] }, { id:'empty', createdAt:'2026-12-01', chains:['bitcoin'] },'en'));
  assert.deepEqual(rows(2), [['Rank','Address','Volume BTC','Satoshis','Top 20']]);
  assert.equal(rows(5).length,1);
});

test('a check served from the short cache reuses its stored snapshot; the newest rows are kept up to the cap', async t => {
  const db = fixtureStore();
  const storage = db.storage();
  const cached = result(7);
  const one = await storage.storeCheckSnapshot(cached);
  const two = await storage.storeCheckSnapshot(cached);
  assert.equal(two.report.id, one.report.id);
  assert.equal(db.rows.size, 1);
  assert.equal(Object.hasOwn(cached, 'personalMatches'), true);
  assert.notEqual((await storage.storeCheckSnapshot(result(7))).report.id, one.report.id);

  const full = fixtureStore();
  const capped = full.storage();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T00:00:00Z') });
  const ids = [];
  for (let i = 0; i < capped.MAX_SNAPSHOT_ROWS + 5; i++) {
    t.mock.timers.tick(1000);
    ids.push((await capped.storeCheckSnapshot(result(i))).report.id);
  }
  assert.equal(full.rows.size, capped.MAX_SNAPSHOT_ROWS);
  assert.equal(full.rows.has(ids[4]), false);
  assert.equal(full.rows.has(ids[5]), true);
  assert.equal(full.rows.has(ids.at(-1)), true);
});

test('the address link builds a report for a person, never for another site\'s image, frame, fetch or prefetch', async () => {
  const crossSite = load('src/lib/api/cross-site.ts', {});
  const tried = async headers => {
    const db = fixtureStore();
    let built = 0;
    const open = reportPage(db.storage(), async () => { built++; return result(3); }, {
      'next/headers': { headers: async () => new Headers(headers) }, '@/lib/api/cross-site': crossSite,
    });
    const outcome = await open(address).then(() => 'page', error => error.message.startsWith('Redirect: ') ? 'built' : error.message);
    return [outcome, built, db.rows.size];
  };
  const person = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  assert.deepEqual(await tried({}), ['built', 1, 1]);
  assert.deepEqual(await tried({ ...person, 'sec-fetch-site': 'none' }), ['built', 1, 1]);
  assert.deepEqual(await tried({ ...person, 'sec-fetch-site': 'cross-site' }), ['built', 1, 1]);
  assert.deepEqual(await tried({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', rsc: '1' }), ['built', 1, 1]);
  for (const headers of [
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' },
    { ...person, 'sec-fetch-site': 'cross-site', 'sec-purpose': 'prefetch;prerender' },
  ]) assert.deepEqual(await tried(headers), ['page', 0, 0], JSON.stringify(headers));
});

test('a printed report never shows the owner\'s personal list matches, also for an old saved report that holds them', async () => {
  const renderer = await import('@react-pdf/renderer');
  const { ReportDocument } = reportModules(renderer)('lib/pdf/ReportDocument.tsx');
  const report = { ...parityResult('tron', 'complete'), personalMatches: [{ address: 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm',
    label: 'PRIVATE_LABEL', category: 'blacklist', reason: 'PRIVATE_REASON', source: 'PRIVATE_SOURCE' }] };
  const printed = pdfText(ReportDocument({ report, lang: 'en', meta: { reportHash: 'f'.repeat(64), onlineUrl: origin } }));
  assert.ok(printed.includes(report.methodologyVersion));
  for (const secret of ['PRIVATE_LABEL', 'PRIVATE_REASON', 'PRIVATE_SOURCE', 'My personal lists']) assert.ok(!printed.includes(secret), secret);
});

test('a used-up guest pool stops new checks only: a stored check opens, a refusal builds and stores nothing (PT-12)', async () => {
  const db = fixtureStore();
  const { report } = await db.storage().storeCheckSnapshot(result(4));
  let built = 0;
  const build = async () => { built++; return result(3); };
  const calls = [];
  const limited = answer => ({ '@/shared/budget/budget': budget(answer, calls) });
  const stored = await reportPage(db.storage(), build, limited('pool'))(report.id);
  assert.equal(stored.props.report.id, report.id);
  assert.equal(calls.length, 0, 'opening a stored check takes nothing from the pool');
  const before = db.rows.size;
  for (const answer of ['pool', 'subject']) {
    const page = await reportPage(db.storage(), build, limited(answer))(address);
    assert.equal(page.type.name, 'RateLimited');
    assert.equal(page.props.reason, answer);
  }
  assert.equal((await reportPage(db.storage(), build, limited('unexpected'))(address)).type.name, 'ReportUnavailable');
  assert.deepEqual(calls.map(([fn, args]) => [fn, args.p_pool, args.p_cost]), Array(3).fill(['reserve_budget', 'guest', 1]));
  assert.equal(built, 0);
  assert.equal(db.rows.size, before);
  // The API answers 429 until the next UTC day, before the sources and the store as well.
  const api = checkRoute(db.storage(), build, budget('pool'));
  const reply = await api.POST(new Request(`${origin}/api/check`, { method: 'POST', body: JSON.stringify({ address, lang: 'en' }) }));
  assert.equal(reply.status, 429);
  assert.deepEqual(await reply.json(), { error: 'Limit: pool' });
  const retry = Number(reply.headers.get('Retry-After'));
  assert.ok(retry >= 1 && retry <= 86_400, String(retry));
  assert.equal((await checkRoute(db.storage(), build, budget(null)).POST(new Request(`${origin}/api/check`, { method: 'POST',
    body: JSON.stringify({ address, lang: 'en' }) }))).status, 503);
  assert.equal(built, 0);
  assert.equal(db.rows.size, before);
});
