/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const id = 'c4bd34cd-cd40-4507-973c-4f21adaf888a';
const checkId = 'c4bd34cd-cd40-4507-973c-4f21adaf888b';
const tron = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const party = 'TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
const btc = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const stamp = '2026-11-29T00:00:00Z';

function mockDatabase({ reviewInboxRows = [], integrationRpc, lifecycleRpc, graphVersionMatches = [], graphNameMatches = [] } = {}) {
  const packages = [];
  const jobs = [];
  const leases = [];
  const cases = [];
  const versions = [];
  const mentions = [];
  const transactionAnalyses = [];
  const personalLabels = [];
  const reports = [];
  const reviews = [];
  const searches = [];
  const reviewInboxQueries = [];
  let raced = false;
  return {
    packages, jobs, cases, versions, mentions, transactionAnalyses, personalLabels, reports, reviews, searches, reviewInboxQueries, race: () => { raced = true; },
    storageClient: () => ({
      from(table) {
        const rows = { wallet_case_packages: packages, wallet_deep_check_jobs: jobs, wallet_case_stream_leases: leases, wallet_cases: cases, wallet_case_versions: versions, wallet_address_mentions: mentions, wallet_transaction_analyses: transactionAnalyses,
          wallet_personal_addresses: personalLabels, wallet_reports: reports, wallet_case_reviews: reviews }[table];
        let filtered = rows.slice();
        let columns;
        const ordering = [];
        let wantsCount = false;
        let limit;
        let deleting = false;
        function selection() {
          return { ...(wantsCount && { count: filtered.length }), data: filtered.slice(0, limit).map(row => structuredClone(Object.fromEntries(columns.map(key => [key, row[key]])))) };
        }
        return {
          insert(value) {
            if (table === 'wallet_case_packages' && rows.some(row => ['case_id','version','lang'].every(key => row[key] === value[key]))) {
              return Promise.resolve({ error: { code: '23505' } });
            }
            rows.push(value); return Promise.resolve({ error: null });
          },
          match(criteria) { for (const [key, value] of Object.entries(criteria)) this.eq(key, value); return this; },
          delete() { deleting = true; return this; },
          select(value, options) { columns = value.split(','); wantsCount = options?.count === 'exact'; return this; },
          eq(key, value) { filtered = filtered.filter(row => row[key] === value); return this; },
          contains(key, expected) {
            const [field, [match]] = Object.entries(expected.transaction)[0];
            filtered = filtered.filter(row => row[key].transaction[field]?.some(item =>
              Object.entries(match).every(([name, value]) => item[name] === value)));
            return this;
          },
          or(expression) {
            const match = /^valid_until\.is\.null,valid_until\.gte\.(\d{4}-\d{2}-\d{2})$/.exec(expression);
            assert.ok(match, 'Unsupported expiry filter');
            filtered = filtered.filter(row => row.valid_until == null || row.valid_until >= match[1]);
            return this;
          },
          in(key, values) { filtered = filtered.filter(row => values.includes(row[key])); return this; },
          gte(key, value) { filtered = filtered.filter(row => row[key] >= value); return this; },
          lte(key, value) { filtered = filtered.filter(row => row[key] <= value); return this; },
          order(key, { ascending = true } = {}) {
            ordering.push([key, ascending]);
            filtered.sort((a, b) => {
              for (const [column, asc] of ordering) {
                if (a[column] !== b[column]) return (a[column] > b[column] ? 1 : -1) * (asc ? 1 : -1);
              }
              return 0;
            });
            return this;
          },
          is(key, value) { return this.eq(key, value); },
          filter(key, op, value) {
            assert.equal(op, 'imatch');
            const pattern = new RegExp(value,'i');
            filtered = filtered.filter(row=>pattern.test(row[key]));
            return this;
          },
          ilike(key, value) {
            filtered = filtered.filter(row => row[key].toLowerCase().includes(value.slice(1, -1).toLowerCase()));
            return this;
          },
          range(from, to) { filtered = filtered.slice(from, to + 1); return this; },
          single() { return Promise.resolve({ data: selection().data[0] }); },
          limit(value) { limit = value; return Promise.resolve(selection()); },
          maybeSingle() { return Promise.resolve({ data: selection().data[0] ?? null }); },
          then(resolve) { if (deleting) { for (const row of filtered) rows.splice(rows.indexOf(row), 1); return Promise.resolve({error:null}).then(resolve); } return Promise.resolve(selection()).then(resolve); },
        };
      },
      async rpc(name, args) {
        const { p_owner, p_case, p_base, p_document } = args;
        if (name === 'transition_wallet_case') return { data: lifecycleRpc(args) };
        if (integrationRpc && ['create_wallet_report_api_key', 'revoke_wallet_report_api_key', 'read_wallet_report_with_key'].includes(name)) {
          return { data: integrationRpc(name, args) };
        }
        if (name === 'search_wallet_workspace') {
          searches.push(args);
          return { data: [] };
        }
        if (name === 'search_wallet_graph_versions') {
          searches.push(args);
          return { data: args.p_owner === 'alice' ? graphVersionMatches : [] };
        }
        if (name === 'search_wallet_graph_names') {
          searches.push(args);
          return { data: args.p_owner === 'alice'
            ? graphNameMatches.filter(item => args.p_kind === 'auto' || item.match_kind === args.p_kind) : [] };
        }
        if (name === 'list_wallet_case_review_inbox') {
          reviewInboxQueries.push(args);
          return { data: reviewInboxRows };
        }
        if (name === 'search_wallet_risk_reports') {
          const { p_address, p_chain, p_tx_id, p_direction, p_offset } = args;
          const data = reports.filter(row => row.owner_id === p_owner && row.chain === p_chain
            && (!p_address || row.address === p_address)
            && ((!p_tx_id && p_direction === 'all') || row.report.evidence?.some(tx =>
              (!p_tx_id || tx.txId.toLowerCase() === p_tx_id) && (p_direction === 'all' || tx.direction === p_direction))));
          return { data: data.slice(p_offset, p_offset + 21) };
        }
        assert.equal(name, 'commit_wallet_case');
        const item = cases.find(row => row.id === p_case);
        if (item && item.owner_id !== p_owner) return { data: 0 };
        if (p_base === 0) {
          if (item) return { data: item.current_version };
          cases.push({ archived: false, closed: false, id: p_case, owner_id: p_owner, title: p_document.title, current_version: 1, updated_at: stamp });
        } else {
          if (!item) return { data: 0 };
          if (raced || item.current_version !== p_base) return { data: -(item.current_version + Number(raced)) };
          item.current_version++;
          item.title = p_document.title;
        }
        const version = p_base + 1;
        versions.push({ case_id: p_case, version, document: structuredClone(p_document), created_at: stamp });
        return { data: version };
      },
    }),
  };
}

function loadApp(db, { fetchSolidReceipt, waitForTron, bitcoinOutage, tronHistory, bitcoinHistory, historyCalls = [], renderer, onDossierDocument, monitorAlerts, monitoredWallets, ofacByChain = {}, checkReports = {}, reviewUsers = {} } = {}) {
  const root = path.join(__dirname, '..', 'src');
  const modules = new Map();
  const source = {
    id: checkId, chain: 'tron', address: tron, score: 0, level: 'low', verdict: 'clean', flags: [], generatedAt: stamp,
    counterparties: [{ address: party, inUsdt: 0, outUsdt: 50, flags: [] }],
    evidence: [{ txId: 'd'.repeat(64), from: [tron], to: [party], amount: 50, asset: 'USDT', attribution: 'direct' }],
  };
  const stubs = {
    'server-only': {},
    ...(renderer ? {
      '@react-pdf/renderer': {
        ...renderer,
        renderToBuffer: async document => {
          onDossierDocument?.(document);
          return renderer.renderToBuffer(document);
        },
      },
    } : {}),
    '@/lib/storage/server': {
      storageConfigured: () => true,
      requestOwner: async request => {
        const token = request.headers.get('authorization');
        return token ? (reviewUsers[token] ?? { id: token }) : null;
      },
      storageClient: db.storageClient,
      reportDigest: () => "fixture-digest",
    },
    '@/lib/storage/check-snapshots': {
      isCheckId: value => value === checkId || value === id,
      readCheckSnapshot: async value => checkReports[value] ? { report: checkReports[value] } : value === checkId ? { report: source } : null,
    },
    '@/lib/lists/server': { withPersonalMatches: async (_owner, report) => report },
    '@/lib/ofac/runtime': { currentOfac: async chain => {
      const entries = ofacByChain[chain] ?? {};
      return { available: true, publishDate: '2026-11-29', lookup: address => entries[address], entries };
    } },
    '@/lib/sources/opensanctions': { screenWallet: () => null },
    '@/lib/sources/services': {
      SERVICE_META: { count: 1, importedAt: stamp },
      serviceMeta: () => ({ count: 1, importedAt: stamp }),
      serviceLookup: address => address === party ? ['Fixture service'] : [],
    },
    '@/lib/tron/client': {
      fetchSolidReceipt,
      USDT_CONTRACT: 'fixture',
      getAccount: async () => ({ exists: true, createTime: Date.now() - 100 * 86_400_000 }),
      getUsdtBalance: async () => 10,
      isUsdtBlacklisted: async () => false,
      getUsdtTransfers: async (address, max) => {
        historyCalls.push(['tron', address, max]);
        if (waitForTron) await waitForTron;
        if (tronHistory) return { transfers: tronHistory[address] ?? [], truncated: false };
        return { transfers: [{ from: party, to: address, txId: 'f'.repeat(64), amount: 44, timestamp: Date.parse(stamp) }], truncated: true };
      },
    },
    '@/lib/bitcoin/client': {
      BITCOIN_PAGE_SIZE: 25,
      getBitcoinAccount: async () => ({ chain_stats: { tx_count: 11, funded_txo_sum: 90000, spent_txo_sum: 0 }, mempool_stats: { tx_count: 0 } }),
      getBitcoinTransactions: async (address, pages) => {
        historyCalls.push(['bitcoin', address, pages]);
        if (bitcoinOutage) throw Error('Fixture provider outage');
        if (bitcoinHistory) return bitcoinHistory[address] ?? [];
        return [{
          txid: 'a'.repeat(64), status: { confirmed: true, block_time: Date.parse(stamp) / 1000 },
          vin: [{ prevout: { scriptpubkey_address: 'sender', value: 100000 } }],
          vout: [{ scriptpubkey_address: address, value: 90000 }],
        }];
      },
    },
    '@/lib/rate-limit': { clientIp: () => 'fixture', rateLimit: () => ({ ok: true }) },
  };
  function resolve(file) {
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) throw Error(file);
    if (modules.has(target)) return modules.get(target);
    const fixture = { exports: {} };
    const output = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
      fileName: target,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    new Function('require', 'module', 'exports', output)(name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith('@/')) return resolve(path.join(root, name.slice(2)));
      if (name.startsWith('.')) return resolve(path.resolve(path.dirname(target), name));
      return require(name);
    }, fixture, fixture.exports);
    modules.set(target, fixture.exports);
    return fixture.exports;
  }
  return {
    collection: resolve(path.join(root, 'app/api/cases/route')),
    reportGraph: resolve(path.join(root, 'app/api/cases/report/route')),
    attachReport: resolve(path.join(root, 'app/api/cases/[id]/report/route')),
    travelCase: resolve(path.join(root, 'app/api/travel-rule/case/route')),
    travelWorkspace: resolve(path.join(root, 'app/api/travel-rule/workspace/route')),
    travelSync: resolve(path.join(root, 'lib/travel-rule/sync')),
    travelDemo: resolve(path.join(root, 'lib/travel-rule/demo')),
    validateAddress: resolve(path.join(root, 'lib/chains/address')).validateAddress,
    graphSvg: renderer && resolve(path.join(root, 'lib/pdf/ReportDocument')).GraphSvg,
    graphOverview: resolve(path.join(root, 'app/api/graphs/overview/route')),
    graphLibrary: resolve(path.join(root, 'app/api/graphs/route')),
    searchCanvas: resolve(path.join(root, 'lib/cases/canvas-search')).searchCanvas,
    canvasMatchIndex: resolve(path.join(root, 'lib/cases/canvas-search')).canvasMatchIndex,
    valuation: resolve(path.join(root, 'lib/cases/annotations')),
    graphFocus: resolve(path.join(root, 'lib/cases/graph-library')),
    parseGraphLibraryFocus: resolve(path.join(root, 'lib/cases/server')).parseGraphLibraryFocus,
    pathElements: resolve(path.join(root, 'lib/cases/graph-path')).casePathElements,
    browserDraft: resolve(path.join(root, 'lib/cases/browser-draft')),
    graphImport: resolve(path.join(root, 'lib/cases/graph-import')),
    graphHistory: resolve(path.join(root, 'lib/cases/graph-history')),
    draftMerge: resolve(path.join(root, 'lib/cases/merge-draft')),
    graphView: resolve(path.join(root, 'lib/cases/graph-view')),
    versionChanges: resolve(path.join(root, 'lib/cases/version-changes')),
    addressHistory: resolve(path.join(root, 'app/api/address-history/route')),
    workspaceSearch: resolve(path.join(root, 'app/api/workspace-search/route')),
    workspaceLinks: resolve(path.join(root, 'lib/analysis/workspace-search')),
    riskReports: resolve(path.join(root, 'app/api/risk-reports/route')),
    savedRisk: resolve(path.join(root, 'lib/reports/saved-risk')),
    reportApiKeys: resolve(path.join(root, 'app/api/integrations/keys/route')),
    reportIntegration: resolve(path.join(root, 'app/api/v1/reports/[id]/route')),
    fundSources: resolve(path.join(root, 'lib/reports/fund-sources')),
    entities: resolve(path.join(root, 'app/api/entities/route')),
    entityLinks: resolve(path.join(root, 'lib/entities/model')),
    monitoring: monitoredWallets ? resolve(path.join(root, 'app/api/monitoring/route')) : undefined,
    alerts: monitorAlerts ? resolve(path.join(root, 'app/api/monitor-alerts/route')) : undefined,
    transferReview: resolve(path.join(root, 'app/api/cases/[id]/transfer-review/route')),
    receipts: resolve(path.join(root, 'app/api/cases/[id]/receipts/route')),
    dossier: renderer ? resolve(path.join(root, 'app/api/cases/[id]/dossier/route')) : undefined,
    handoff: renderer ? resolve(path.join(root, 'app/api/case-review/[id]/handoff/route')) : undefined,
    csvCells: resolve(path.join(root, 'lib/lists/csv')).csvCells,
    detail: resolve(path.join(root, 'app/api/cases/[id]/route')),
    lifecycle: resolve(path.join(root, 'app/api/cases/[id]/lifecycle/route')),
    conclusion: resolve(path.join(root, 'app/api/cases/[id]/conclusion/route')),
    caseReview: resolve(path.join(root, 'lib/cases/review-server')),
    reviewMaterials: resolve(path.join(root, 'app/api/case-review/[id]/route')),
    reviewInbox: resolve(path.join(root, 'app/api/case-review/inbox/route')),
    reviewInboxLinks: resolve(path.join(root, 'lib/cases/review-inbox')),
    buildReviewGraph: resolve(path.join(root, 'lib/cases/review-graph')).buildReviewGraph,
    formatEvidenceAmount: resolve(path.join(root, 'lib/cases/evidence')).formatEvidenceAmount,
    deepCheck: resolve(path.join(root, 'app/api/cases/[id]/deep-check/route')),
    paths: resolve(path.join(root, 'app/api/cases/[id]/paths/route')),
    ...resolve(path.join(root, 'lib/cases/paths')),
    ...resolve(path.join(root, 'lib/cases/risk-preview')),
    answerCaseQuestion: resolve(path.join(root, 'lib/cases/assistant')).answerCaseQuestion,
    readStream: resolve(path.join(root, 'lib/cases/deep-check-stream')).readDeepCheckStream,
    buildCaseCanvas: resolve(path.join(root, 'lib/cases/graph-layout')).buildCaseCanvas,
    savedBitcoinPeers: resolve(path.join(root, 'lib/cases/graph-layout')).savedBitcoinPeers,
    caseBranchAction: resolve(path.join(root, 'lib/cases/graph-layout')).caseBranchAction,
    caseAddressConnections: resolve(path.join(root, 'lib/cases/graph-layout')).caseAddressConnections,
    arrangeCounterparties: resolve(path.join(root, 'lib/cases/graph-layout')).arrangeCounterparties,
    layoutCaseGraph: resolve(path.join(root, 'lib/cases/graph-layout')).layoutCaseGraph,
    buildCaseGraph: resolve(path.join(root, 'lib/cases/model')).buildCaseGraph,
    buildGraph: resolve(path.join(root, 'lib/risk/graph')).buildGraph,
  };
}

function send(handler, { method = 'GET', body, owner = 'alice', version, caseId = id } = {}) {
  const headers = owner ? { authorization: owner } : {};
  return handler(new Request(`https://wallet.example/api/cases/${caseId}${version ? `?version=${version}` : ''}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), { params: Promise.resolve({ id: caseId }) });
}

test('case status endpoint binds the signed-in owner and preserves conflict reasons', async () => {
  let outcome = 'collection_active';
  const calls = [];
  const app = loadApp(mockDatabase({ lifecycleRpc: args => {
    calls.push(args);
    return args.p_owner === 'alice' ? outcome : 'not_found';
  } }));
  const post = (action, owner = 'alice') => send(app.lifecycle.POST, {
    method: 'POST', owner, body: { baseVersion: 2, action, owner: 'alice' },
  });
  assert.equal((await post('delete')).status, 400);
  assert.equal((await post('close', '')).status, 401);
  assert.deepEqual(calls, []);
  for (outcome of ['collection_active', 'conflict', 'invalid_transition']) {
    const response = await post('close');
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: outcome });
  }
  assert.equal((await post('restore', 'bob')).status, 404);
  assert.deepEqual(calls.at(-1), { p_owner: 'bob', p_case: id, p_base: 2, p_action: 'restore' });
});

test('locked TRON and BTC cases retain their snapshot and deny edits and new collection', async () => {
  for (const address of [tron, btc]) {
    const db = mockDatabase();
    const historyCalls = [];
    const app = loadApp(db, { historyCalls });
    const created = await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case', addresses: [address] } });
    assert.equal(created.status, 201);
    const original = (await (await send(app.detail.GET)).json()).document;
    for (const flags of [{ archived: false, closed: true }, { archived: true, closed: false }]) {
      Object.assign(db.cases[0], flags);
      const result = await send(app.deepCheck.POST, { method: 'POST', body: { runId: checkId, address } });
      assert.equal(result.status, 409);
      assert.deepEqual(await result.json(), { error: 'case_locked' });
      const edit = await send(app.detail.PUT, { method: 'PUT', body: {
        baseVersion: 1, title: 'New', notes: '', addresses: [address], positions: {},
      } });
      assert.equal(edit.status, 409);
      assert.deepEqual(await edit.json(), { error: 'case_locked' });
      const saved = await send(app.detail.GET, { version: 1 });
      assert.deepEqual((await saved.json()).document, original);
      assert.equal((await send(app.detail.GET, { owner: 'bob' })).status, 404);
      const list = async (owner, archived) => (await (await app.collection.GET(new Request(
        'https://wallet.example/api/cases?archived=' + Number(archived), { headers: { authorization: owner } }
      ))).json()).cases.map(item => item.id);
      assert.deepEqual(await list('alice', flags.archived), [id]);
      assert.deepEqual(await list('alice', !flags.archived), []);
      assert.deepEqual(await list('bob', flags.archived), []);
    }
    assert.deepEqual(historyCalls, []);
    assert.equal(db.versions.length, 1);
  }
});

test('case graph excludes disputed USDT logs across snapshots, aggregate-only edges and saved paths', () => {
  const app = loadApp(mockDatabase()), hash = 'e'.repeat(64);
  const makeGraph = (target, units, date) => ({ nodes: [], width: 600, height: 400, edges: [
    { id:'flow', source:'a:sender', target:'a:'+target, asset:'USDT', kind:'transfer', direction:'out', checkedAt:date,
      volume:22, transactions:[{txId:hash,amount:Number(units)/1e6,timestamp:10,
        indexedEvents:[{index:2,amountUnits:units}, {index:3,amountUnits:'1000000'}]}] }
  ] });
  const first = makeGraph('alice','4000000','2026-11-29T00:00:00Z');
  const second = makeGraph('bob','6000000','2026-11-30T00:00:00Z');
  // The undisputed sibling stays on the original directed edge.
  second.edges[0].transactions[0].indexedEvents.pop();
  const legacy = { ...first,edges:[{...first.edges[0], transactions:[],volume:1000}] };
  const document={addresses:[],positions:{},snapshots:[first,second,legacy].map((graph,i)=>({graph,id:String(i),chain:'tron',address:'sender'})),
    paths:[{chain:'tron',hops:[{from:'sender',to:'bob',txId:hash,amount:6,amountUnits:'6000000'}]}]};
  const before=structuredClone(document);
  for(const snapshots of [document.snapshots,[...document.snapshots].reverse()]){
    const graph=app.buildCaseGraph({...document,snapshots});
    assert.deepEqual(graph.edges.map(e=>[e.source,e.target,e.volumeUnits]),[['a:sender','a:alice','1000000']]);
    assert.deepEqual(graph.edges[0].transactions[0].indexedEvents,[{index:3,amountUnits:'1000000'}]);
    assert.equal(graph.tronTransferConflicts.length,1);
    const [issue]=graph.tronTransferConflicts;
    assert.deepEqual([issue.txId,issue.eventIndex],[hash,2]);
    assert.deepEqual(issue.observations.map(r=>[r.to,r.amountUnits,r.checkedAt]).sort(),[
      ['alice','4000000','2026-11-29T00:00:00Z'],['bob','6000000','2026-11-30T00:00:00Z']]);
  }
  assert.deepEqual(document,before);
});

test('portable graph import accepts checked TRON and BTC layout and ignores embedded evidence', async () => {
  const { graphImport } = loadApp(mockDatabase());
  const addresses = [{ address: tron, chain: 'tron' }, { address: btc, chain: 'bitcoin' }];
  const layout = { title: 'Imported layout', notes: 'My note', addresses,
    nodeViews: { ['a:' + btc]: { pinned: true, note: 'BTC', label: 'Exchange deposit' }, unknown: { note: 'irrelevant' } } };
  const exported = { schemaVersion: 1, caseId: id, version: 2, ...layout, checks: [checkId],
    graph: { nodes: [{ id: 'a:' + tron, x: -10, y: 36 }, { id: 'a:' + btc, x: 89, y: 54 }, { id: 'other', x: 1, y: 2 }],
      edges: [{ from: tron, to: btc, txId: 'a'.repeat(64), risk: 'high' }] } };
  const imported = await graphImport.parseGraphImport('\uFEFF' + JSON.stringify(exported));
  assert.deepEqual(imported.source, { caseId: id, version: 2 });
  assert.deepEqual(imported.document.addresses, addresses);
  assert.deepEqual(imported.document.positions, { ['a:' + tron]: { x: -10, y: 36 }, ['a:' + btc]: { x: 89, y: 54 } });
  assert.deepEqual(imported.document.nodeViews, { ['a:' + btc]: { pinned: true, note: 'BTC', label: 'Exchange deposit' } });
  assert.deepEqual(imported.document.snapshots, []);
  assert.equal(imported.document.paths, undefined);
  const fromDraft = await graphImport.parseGraphImport(JSON.stringify({ schema: 1,
    editable: { ...layout, positions: imported.document.positions }, snapshots: [{ id: checkId, address: tron }] }));
  assert.equal(fromDraft.source, undefined);
  assert.deepEqual(fromDraft.document.snapshots, []);
  for (const [rows, row, reason, firstRow] of [
    [[...addresses, addresses[0]], 3, 'duplicate', 1],
    [[addresses[0], { address: btc, chain: 'tron' }], 2, 'chain'],
    [[addresses[0], { address: btc, chain: 'other' }], 2, 'chain'],
    [[addresses[0], { address: 'bad', chain: 'bitcoin' }], 2, 'address'],
    [[addresses[0], { chain: 'bitcoin' }], 2, 'address'],
  ]) {
    for (const file of [{ ...exported, addresses: rows }, { schema: 1, editable: { ...layout, addresses: rows, positions: {} } }]) {
      await assert.rejects(graphImport.parseGraphImport(JSON.stringify(file)), error =>
        error.message === 'invalid_address' && error.row === row && error.reason === reason && error.firstRow === firstRow);
    }
  }
  await assert.rejects(graphImport.parseGraphImport(JSON.stringify({ ...exported, schemaVersion: 2 })), /import_format/);
});

test('an imported copy restores only the owner’s selected version and remains idempotent', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const target = 'c4bd34cd-cd40-4507-973c-4f21adaf888c';
  const txId = 'f'.repeat(64);
  db.cases.push({ id, owner_id: 'alice', title: 'Existing', current_version: 2, updated_at: stamp });
  const addresses = [{ address: tron, chain: 'tron' }, { address: btc, chain: 'bitcoin' }];
  const old = { title: 'Original', notes: 'Version 1', addresses, positions: {}, snapshots: [],
    travelRuleDemo: { transferId: 'DEMO-TRON-01' }, conclusion: { text: 'Original analyst conclusion' }, monitorAlert: { id: checkId }, paths: [{
      chain: 'tron', hops: [{ from: tron, to: party, txId, amount: 48, reportId: checkId }],
    }] };
  db.versions.push({ case_id: id, version: 1, document: old, created_at: stamp },
    { case_id: id, version: 2, document: { ...old, paths: [] }, created_at: stamp });
  const body = { id: target, title: 'Copy', addresses: [tron, btc], graph: { snapshotIds: [],
    positions: { ['a:' + btc]: { x: 55, y: 60 } }, importFrom: { caseId: id, version: 1 },
    paths: [], snapshots: [{ id: 'fabricated' }] } };
  assert.equal((await send(app.collection.POST, { method: 'POST', body, owner: 'bob' })).status, 404);
  assert.equal(db.cases.length, 1);
  for (let i = 0; i < 2; i++) {
    const result = await send(app.collection.POST, { method: 'POST', body });
    assert.equal(result.status, 201);
    assert.deepEqual(await result.json(), { id: target, version: 1 });
  }
  const saved = db.versions.find(version => version.case_id === target).document;
  assert.deepEqual(saved.importedFrom, { caseId: id, version: 1 });
  assert.deepEqual(saved.travelRuleDemo, old.travelRuleDemo);
  assert.equal(saved.paths[0].hops[0].txId, txId);
  assert.deepEqual(saved.snapshots, []);
  assert.equal(saved.conclusion, undefined);
  assert.equal(saved.monitorAlert, undefined);
  assert.deepEqual(saved.positions, { ['a:' + btc]: { x: 55, y: 60 } });
  assert.equal(app.buildCaseGraph(saved).edges[0].transactions[0].amount, 48);
  assert.equal(db.versions.length, 3);
});

test('copy pins event decisions to their source observations and keeps only receipts of retained runs', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const txId = 'a'.repeat(64);
  const observation = { source: 'snapshot', checkedAt: stamp, from: tron, to: party, amountUnits: '17000000' };
  const issue = { txId, eventIndex: 0, observations: [observation, { ...observation, amountUnits: '19000000' }] };
  const snapshot = { id: checkId, chain: 'tron', address: tron, checkedAt: stamp, graph: { nodes: [], edges: [], tronTransferConflicts: [issue] } };
  const original = { title: 'Source', notes: '', addresses: [{ address: tron, chain: 'tron' }, { address: btc, chain: 'bitcoin' }],
    positions: {}, snapshots: [snapshot], deepChecks: [{ id: checkId, chain: 'tron', address: tron, flags: [], counterparties: [], facts: {}, generatedAt: stamp }],
    transferDecisions: [{ txId, eventIndex: 0, note: 'Original decision', version: 2, mode: 'verify', savedAt: stamp,
      match: { observation, block: 7, blockTime: 8, receiptHash: 'b'.repeat(64) } }],
    eventReceiptSources: { [txId]: 'test receipt' },
    receiptReviews: [{ id: checkId, runId: checkId, version: 3, checkedAt: stamp, results: [{txId, status: 'matched'}] }],
    tronReceipts: [{ runId: checkId, txId, raw: 'test receipt', savedAt: stamp, block: 7, indexes: [0] }] };
  db.cases.push({ id, owner_id: 'alice', current_version: 4, title: 'Source', updated_at: stamp });
  db.versions.push({ case_id: id, version: 3, document: original, created_at: stamp });
  async function copy(source, version, addresses) {
    const target = crypto.randomUUID();
    const body = { id: target, title: 'Copy', addresses, graph: { positions: {}, snapshotIds: [], importFrom: { caseId: source, version },
      transferDecisions: [{ note: 'Spoofed' }], eventReceiptSources: { [txId]: 'spoofed' } } };
    const res = await send(app.collection.POST, { method: 'POST', body });
    assert.equal(res.status, 201, await res.text());
    return db.versions.find(row => row.case_id === target);
  }
  const first = await copy(id, 3, [tron, btc]);
  const nested = await copy(first.case_id, 1, [tron, btc]);
  for (const row of [first, nested]) {
    assert.deepEqual(row.document.transferDecisions, [{ ...original.transferDecisions[0], sourceCaseId: id }]);
    assert.deepEqual(row.document.receiptReviews, [{ ...original.receiptReviews[0], sourceCaseId: id }]);
    assert.deepEqual(row.document.eventReceiptSources, original.eventReceiptSources);
    assert.deepEqual(row.document.tronReceipts, original.tronReceipts);
  }
  assert.deepEqual(nested.document.importedFrom, { caseId: first.case_id, version: 1 });
  const onlyBtc = await copy(id, 3, [btc]);
  for (const key of ['transferDecisions', 'eventReceiptSources', 'receiptReviews', 'tronReceipts'])
    assert.equal(onlyBtc.document[key], undefined);
  const changed = structuredClone(first.document);
  changed.snapshots[0].graph.tronTransferConflicts[0].observations[1].amountUnits = '99000000';
  app.graphImport.retainCopiedEvidence(changed, original, app.buildCaseGraph(changed));
  assert.equal(changed.transferDecisions, undefined);
  assert.equal(changed.eventReceiptSources, undefined);
  assert.equal(original.transferDecisions[0].sourceCaseId, undefined);
});

test('new analysis seeds an owned case atomically and reuses it on retry', async () => {
  const btcPeer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  for (const [from, to, chain, otherChain] of [[tron, party, 'tron', btc], [btc, btcPeer, 'bitcoin', tron]]) {
    const db = mockDatabase();
    const app = loadApp(db);
    const create = (addresses, owner = 'alice') => send(app.collection.POST, {
      method: 'POST', owner, body: { id, title: 'New analysis', addresses, notes: 'Review transfer evidence' },
    });
    assert.equal((await create([from, otherChain])).status, 400);
    assert.equal((await create([from, from])).status, 400);
    assert.equal((await create([from, 'invalid'])).status, 400);
    assert.equal((await create([from, to], '')).status, 401);
    assert.equal(db.versions.length, 0);
    assert.equal((await create([from, to])).status, 201);
    assert.equal((await create([from, to])).status, 201);
    assert.equal((await create([from, to], 'bob')).status, 404);
    assert.equal(db.versions.length, 1);
    const { document, version } = await (await send(app.detail.GET)).json();
    assert.equal(version, 1);
    assert.equal(document.notes, 'Review transfer evidence');
    assert.deepEqual(document.addresses, [{ chain, address: from }, { chain, address: to }]);
  }
});

test('case answers cite saved TRON and BTC graph evidence and expose the newest partial check', () => {
  const app = loadApp(mockDatabase());
  const btcPeer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const hash = 'f'.repeat(64);
  const address = [{ chain: 'tron', address: tron }, { chain: 'bitcoin', address: btc }];
  const reports = address.map((entry, index) => {
    const target = index ? btcPeer : party;
    const amount = index ? 0.003 : 30;
    return {
      ...entry, id: index ? id : checkId, generatedAt: stamp, score: 18, verdict: 'clean', complete: true,
      level: 'low', flags: [], sources: [], facts: { historyStatus: 'checked' },
      counterparties: [{ address: target, outUsdt: index ? 0 : amount, inUsdt: 0, btcOut: index ? amount : 0, flags: [] }],
      evidence: [{ txId: hash, amount, asset: index ? 'BTC' : 'USDT', from: [entry.address], to: [target],
        transfers: [{ from: entry.address, to: target, amount }] }],
    };
  });
  const partial = { ...reports[1], id: 'partial', generatedAt: '2026-11-30T00:00:00Z', score: 0,
    complete: false, verdict: 'insufficient', facts: { historyStatus: 'error' }, counterparties: [], evidence: [] };
  const snapshot = { ...address[0], id: 'snapshot', checkedAt: stamp, graph: app.buildGraph(reports[0]) };
  const document = { title: 'Saved', notes: '', addresses: address, positions: {}, deepChecks: [...reports, partial], snapshots: [snapshot] };
  const query = question => app.answerCaseQuestion(document, question);
  const both = query({ kind: 'transfer', lookup: hash.toUpperCase(), direction: 'incoming' });
  assert.equal(both.total, 2);
  assert.deepEqual(both.rows.map(row => [row.transfer.asset, row.citations]), [['USDT', ['E1', 'E2']], ['BTC', ['E3']]]);
  assert.equal(query({ kind: 'transfer', lookup: tron, direction: 'incoming' }).total, 0);
  assert.equal(query({ kind: 'transfer', lookup: tron, direction: 'outgoing' }).total, 1);
  assert.equal(query({ kind: 'risk', address: btc }).report.verdict, 'insufficient');
  assert.deepEqual(query({ kind: 'coverage', address: btc }).citations, ['E4']);
  assert.equal(query({ kind: 'risk', address: 'missing' }).report, undefined);
  assert.deepEqual(query({ kind: 'path', from: tron, to: btc }).rows, []);
  assert.equal(query({ kind: 'overview' }).partialChecks, 1);
});

test('report opens in a graph and is attached to a new or existing case from the same TRON or BTC snapshot', async () => {
  const btcPeer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  for (const kind of ['check', 'saved']) {
    for (const [chain, address, peer, asset, amount] of [['tron', tron, party, 'USDT', 12], ['bitcoin', btc, btcPeer, 'BTC', 0.012]]) {
      const db = mockDatabase();
      const historyCalls = [];
      const report = {
        id: checkId, chain, address, generatedAt: stamp, flags: [], level: 'low',
        counterparties: [{ address: peer, inUsdt: 0, outUsdt: chain === 'tron' ? amount : 0, btcOut: chain === 'bitcoin' ? amount : 0, flags: [] }],
        evidence: [{ txId: 'e'.repeat(64), timestamp: Date.parse(stamp), amount, asset, attribution: chain === 'tron' ? 'direct' : 'utxo',
          from: [address], to: [peer], transfers: [{ from: address, to: peer, amount }] }],
      };
      const savedId = 'c4bd34cd-cd40-4507-973c-4f21adaf888c';
      const newCaseId = 'c4bd34cd-cd40-4507-973c-4f21adaf888d';
      if (kind === 'saved') db.reports.push({ id: savedId, owner_id: 'alice', report });
      const app = loadApp(db, { historyCalls, checkReports: { [checkId]: report } });
      const source = { kind, id: kind === 'check' ? checkId : savedId };
      const query = `${kind === 'check' ? 'checkId' : 'reportId'}=${source.id}`;
      const preview = owner => app.reportGraph.GET(new Request(`https://wallet.example/api/cases/report?${query}`, { headers: { authorization: owner } }));
      const response = await preview('alice');
      assert.equal(response.status, 200);
      const { snapshot } = await response.json();
      assert.equal(snapshot.id, source.id);
      assert.equal(snapshot.chain, chain);
      assert.equal(snapshot.address, address);
      assert.deepEqual(snapshot.graph, JSON.parse(JSON.stringify(app.buildGraph(report))));
      const [edge] = snapshot.graph.edges;
      assert.deepEqual([edge.source, edge.target, edge.asset, edge.transactions[0].txId], [`a:${address}`, `a:${peer}`, asset, 'e'.repeat(64)]);
      if (kind === 'saved') assert.equal((await preview('bob')).status, 404);

      const create = (caseId, owner, graph) => send(app.collection.POST, { method: 'POST', owner, body: { id: caseId, title: 'Evidence', graph } });
      const graph = { positions: {}, snapshotIds: [], reportSource: source };
      if (kind === 'saved') assert.equal((await create(newCaseId, 'bob', graph)).status, 404);
      for (let attempt = 0; attempt < 2; attempt++) {
        const created = await create(newCaseId, 'alice', graph);
        assert.equal(created.status, 201);
        assert.deepEqual(await created.json(), { id: newCaseId, version: 1 });
      }
      const newVersions = db.versions.filter(version => version.case_id === newCaseId);
      assert.equal(newVersions.length, 1);
      assert.deepEqual(JSON.parse(JSON.stringify(newVersions[0].document.snapshots)), [snapshot]);
      assert.deepEqual(newVersions[0].document.addresses, [{ chain, address }]);

      assert.equal((await create(id, 'alice')).status, 201);
      const attach = owner => send(app.attachReport.POST, { method: 'POST', owner, body: source });
      assert.equal((await attach('bob')).status, 404);
      const attached = await attach('alice');
      assert.equal(attached.status, 200);
      const { version: attachedVersion } = await attached.json();
      assert.equal(attachedVersion, 2);
      assert.deepEqual(await (await attach('alice')).json(), { id, version: attachedVersion });
      const reopened = await (await send(app.detail.GET)).json();
      assert.equal(reopened.version, 2);
      assert.deepEqual(reopened.document.snapshots, [snapshot]);
      assert.deepEqual((await (await send(app.detail.GET, { version: 1 })).json()).document.snapshots, []);
      const changed = await send(app.detail.PUT, { method: 'PUT', body: {
        baseVersion: attachedVersion, title: 'Updated case', notes: '', addresses: [], positions: {},
      } });
      assert.equal(changed.status, 200);
      assert.deepEqual((await changed.json()).document.snapshots, []);
      assert.deepEqual((await (await send(app.detail.GET, { version: attachedVersion })).json()).document.snapshots, [snapshot]);
      assert.deepEqual(historyCalls, []);
    }
  }
});

test('case version reopens the low-volume BTC link between placed addresses without rescanning', async () => {
  const peer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const txId = 'e'.repeat(64);
  const historyCalls = [];
  const report = { chain: 'bitcoin', address: btc, id: checkId, flags: [], level: 'low', generatedAt: stamp,
    counterparties: Array.from({length: 12}, (_, i) => ({address: 'rank-' + i, flags: [], btcOut: 1, inUsdt: 0, outUsdt: 0})),
    evidence: [{txId, amount: 0.00000001, asset: 'BTC', from: [btc], to: [peer], attribution: 'utxo',
      transfers: [{from: btc, to: peer, amount: 0.00000001}]}] };
  const app = loadApp(mockDatabase(), {historyCalls, checkReports: {[checkId]: report}});
  const created = await send(app.collection.POST, {method: 'POST', body: {id, title: 'Minor transfer', addresses: [btc, peer],
    graph: {positions: {}, snapshotIds: [checkId]}}});
  assert.equal(created.status, 201);
  const reopened = await (await send(app.detail.GET, {version: 1})).json();
  const graph = app.buildCaseGraph(reopened.document);
  const [link] = app.caseAddressConnections(reopened.document, graph).connections;
  assert.deepEqual([link.source, link.target, link.volume, link.transactions[0].txId], ['a:' + btc, 'a:' + peer, 0.00000001, txId]);
  assert.deepEqual(historyCalls, []);
});

test('placing a BTC peer after attaching the report exposes only its proven transfers across versions', async () => {
  const peer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', other = 'another-peer';
  const opposite = 'another-input', hash = 'd'.repeat(64), refund = 'c'.repeat(64);
  const historyCalls = [];
  const report = { id: checkId, chain: 'bitcoin', address: btc, generatedAt: stamp, flags: [], level: 'low',
    counterparties: Array.from({length: 8}, (_, i) => ({address: 'rank-' + i, btcOut: 1, inUsdt: 0, outUsdt: 0, flags: []})),
    evidence: [
      {txId: hash, timestamp: Date.parse(stamp), asset: 'BTC', attribution: 'utxo', from: [btc], to: [peer, other],
        transfers: [{from: btc, to: peer, amount: 1e-8}, {from: btc, to: peer, amount: 2e-8}, {from: btc, to: other, amount: 4e-8}]},
      {txId: refund, asset: 'BTC', attribution: 'utxo', from: [peer], to: [btc], transfers: [{from: peer, to: btc, amount: 1e-8}]},
      {txId: 'b'.repeat(64), asset: 'BTC', attribution: 'utxo', from: [btc, opposite], to: [peer]}
    ] };
  const app = loadApp(mockDatabase(), {historyCalls, checkReports: {[checkId]: report}});
  const created = await send(app.collection.POST, {method:'POST',body:{id,title:'Late peer',addresses:[btc],
    graph:{positions:{},snapshotIds:[checkId]}}});
  assert.equal(created.status, 201);
  const read = async version => (await (await send(app.detail.GET, {version})).json()).document;
  const first = await read(1);
  const firstBytes = JSON.stringify(first);
  assert.equal(app.buildCaseGraph(first).nodes.some(node => node.address === peer), false);
  assert.deepEqual(app.savedBitcoinPeers(first, btc), [peer, other].sort());
  assert.deepEqual(app.savedBitcoinPeers(first, opposite), []);
  const focusedPeer = app.buildCaseCanvas(first, {kind:'address',value:peer});
  assert.deepEqual(app.graphFocus.graphFocusMatches(focusedPeer,{kind:'address',value:peer}),[{id:'a:'+peer,nodes:['a:'+peer]}]);
  assert.ok(!focusedPeer.nodes.some(n => n.address === other || n.address === opposite));
  const focusedHash = app.buildCaseCanvas(first, {kind:'transaction',value:hash});
  assert.equal(app.graphFocus.graphFocusMatches(focusedHash,{kind:'transaction',value:hash}).length,2);
  const searchable = app.buildCaseCanvas(first, 'allSavedTransfers');
  const results = app.searchCanvas(searchable, undefined, [], hash.slice(0,16));
  assert.deepEqual(results.map(hit=>hit.endpoints.join('>')).sort(), ['a:'+btc+'>a:'+other, 'a:'+btc+'>a:'+peer].sort());
  assert.ok(results.every(hit => app.canvasMatchIndex(focusedHash)(hit)));
  assert.equal(app.searchCanvas(searchable, undefined, [], opposite).length,0);
  const chosen = app.buildCaseCanvas(first, undefined, {root:btc, peer});
  assert.deepEqual(chosen.edges.filter(edge => [edge.source,edge.target].includes('a:'+peer))
    .map(edge => [edge.direction,edge.volumeUnits]).sort(), [['in','1'],['out','3']]);
  assert.ok(!chosen.nodes.some(node => [other,opposite].includes(node.address)));
  assert.ok(!app.buildCaseCanvas(first).nodes.some(node => node.address === peer));
  assert.equal(JSON.stringify(first), firstBytes);
  const focused = app.buildCaseGraph(first, hash.toUpperCase());
  const matches = app.graphFocus.graphFocusMatches(focused, {kind:'transaction',value:hash.toUpperCase()});
  assert.deepEqual(matches.map(match => match.nodes).sort(), [['a:'+btc,'a:'+other], ['a:'+btc,'a:'+peer]].sort());
  assert.ok(matches.every(match => match.txId === hash));
  assert.equal(JSON.stringify(first), firstBytes);
  const edit = {...first, addresses: [...first.addresses, {chain:'bitcoin',address:peer}]};
  const connections = doc => app.caseAddressConnections(doc, app.buildCaseGraph(doc)).connections
    .map(edge => [edge.source, edge.target, edge.volumeUnits, edge.transactions.map(tx => tx.txId)]).sort();
  assert.deepEqual(connections(edit), [
    ['a:' + btc, 'a:' + peer, '3', [hash]], ['a:' + peer, 'a:' + btc, '1', [refund]],
  ].sort());
  assert.equal(JSON.stringify(first), firstBytes);
  const saved = await send(app.detail.PUT, {method:'PUT',body:{baseVersion:1,title:first.title,notes:'',addresses:[btc,peer],positions:{}}});
  assert.equal(saved.status, 200);
  const second = await read(2);
  assert.deepEqual(connections(second), connections(edit));
  assert.deepEqual(second.snapshots[0].graph.additionalBitcoinTransfers.map(row => row.peer), [other]);
  assert.ok(!app.buildCaseGraph(second).nodes.some(node => node.address === other || node.address === opposite));
  assert.equal(JSON.stringify(await read(1)), firstBytes);
  assert.deepEqual(historyCalls, []);
});

test('saved report API exchanges a scoped key for the original snapshot and excludes private annotations', async () => {
  const { createHash } = require('node:crypto');
  const snapshotIds = { tron: id, bitcoin: checkId };
  const stored = {};
  const historyCalls = [];
  let key;
  for (const [chain, address, asset] of [['tron', tron, 'USDT'], ['bitcoin', btc, 'BTC']]) {
    stored[snapshotIds[chain]] = { id: snapshotIds[chain], generated_at: stamp, digest: 'original-digest', report: {
      chain, address, score: 24, level: 'low', verdict: chain === 'tron' ? 'clean' : 'insufficient',
      complete: chain === 'tron', methodologyVersion: '2026-fixture',
      facts: { transfersAnalyzed: 1, windowTruncated: false, historyStatus: 'checked' },
      flags: [{ code: 'SERVICE_MATCH', source: 'services', severity: 'info', params: { name: 'Private label' } }],
      sources: [{ id: 'onchain', status: 'checked' }],
      personalMatches: [{ address, label: 'Private wallet', reason: 'Private notes' }],
      evidence: [{ txId: 'e'.repeat(64), timestamp: Date.parse(stamp), direction: 'outgoing',
        asset, amount: 12, from: [address], to: [party], attribution: chain === 'tron' ? 'direct' : 'utxo',
      }],
    } };
  }
  const db = mockDatabase({ integrationRpc: (name, args) => {
    if (name === 'create_wallet_report_api_key') { key = { ...args }; return 'created'; }
    if (name === 'revoke_wallet_report_api_key') {
      if (args.p_owner !== key.p_owner || args.p_key !== key.p_key) return false;
      key.revoked = true;
      return true;
    }
    return key.revoked || args.p_hash !== key.p_hash ? { status: 'unauthorized' }
      : stored[args.p_report] ? { status: 'found', snapshot: stored[args.p_report] } : { status: 'not_found' };
  } });
  const { reportApiKeys, reportIntegration } = loadApp(db, { historyCalls });
  const body = { label: ' Analyst export ', days: 30 };
  const created = await send(reportApiKeys.POST, { method: 'POST', body });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('Cache-Control'), 'private, no-store');
  const { id: keyId, secret } = await created.json();
  assert.match(secret, /^wc_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(key, { p_owner: 'alice', p_key: keyId, p_label: 'Analyst export',
    p_hash: createHash('sha256').update(secret).digest('hex'), p_days: 30, p_scope: 'reports:read' });
  const get = (reportId, token = secret) => reportIntegration.GET(new Request(`https://wallet.example/api/v1/reports/${reportId}`, {
    headers: { Authorization: `Bearer ${token}` },
  }), { params: Promise.resolve({ id: reportId }) });
  for (const chain of ['tron', 'bitcoin']) {
    const snapshotId = snapshotIds[chain];
    const response = await get(snapshotId);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    const report = await response.json();
    assert.equal(report.chain, chain);
    assert.equal(report.snapshotId, snapshotId);
    assert.equal(report.generatedAt, stamp);
    assert.equal(report.risk.score, chain === 'tron' ? 24 : null);
    assert.equal(report.coverage.historyStatus, 'checked');
    assert.equal(report.transactions[0].txId, 'e'.repeat(64));
    assert.ok(!JSON.stringify(report).includes('Private'));
  }
  assert.equal((await get('c4bd34cd-cd40-4507-973c-4f21adaf888c')).status, 404);
  assert.equal((await get(id, 'browser-session')).status, 401);
  assert.equal((await get(id, 'wc_' + 'a'.repeat(43))).status, 401);
  assert.equal((await send(reportApiKeys.PATCH, { method: 'PATCH', owner: 'bob', body: { id: keyId } })).status, 404);
  assert.equal((await send(reportApiKeys.PATCH, { method: 'PATCH', body: { id: keyId } })).status, 200);
  assert.equal((await get(id)).status, 401);
  assert.deepEqual(historyCalls, []);
});

test('case saves multiple networks, notes and graph positions across a new request context', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const createInput = { id, title: 'Investigation' };
  assert.equal((await send(app.collection.POST, { method: 'POST', body: createInput })).status, 201);
  assert.equal((await send(app.collection.POST, { method: 'POST', body: createInput })).status, 201);
  assert.equal(db.versions.length, 1);
  const position = { x: 217, y: -55 };
  const input = {
    baseVersion: 1, title: 'Linked payments', notes: 'First note\nSecond line',
    addresses: [tron, btc, tron], positions: { [`a:${tron}`]: position, 'a:unknown': {x: 0, y: 0} },
    snapshotId: checkId,
  };
  const saved = await send(app.detail.PUT, { method: 'PUT', body: input });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).version, 2);

  const reopened = loadApp(db);
  const response = await send(reopened.detail.GET);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  const view = await response.json();
  assert.equal(view.document.notes, input.notes);
  assert.equal(view.item.title, input.title);
  assert.deepEqual(view.document.addresses, [{ address: tron, chain: 'tron' }, { address: btc, chain: 'bitcoin' }]);
  assert.equal(view.document.snapshots[0].id, checkId);
  assert.deepEqual(view.document.positions, { [`a:${tron}`]: position });
  const graph = reopened.buildCaseGraph(view.document);
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges[0].transactions[0].txId, 'd'.repeat(64));
  assert.deepEqual(graph.nodes.find(n => n.address === tron), { id: `a:${tron}`, address: tron, type: 'address', risk: 'low', label: graph.nodes[0].label, ...position });
  assert.deepEqual(view.history.map(v => v.version), [2, 1]);
  assert.deepEqual((await (await send(reopened.detail.GET, { version: 1 })).json()).document.addresses, []);
  assert.deepEqual((await (await send(reopened.collection.GET)).json()).cases.map(item => item.id), [id]);

  const unlinked = await send(reopened.detail.PUT, { method: 'PUT', body: { ...input, baseVersion: 2, addresses: [btc], snapshotId: undefined } });
  assert.equal(unlinked.status, 200);
  assert.equal((await unlinked.json()).document.snapshots.length, 0);
  assert.equal((await (await send(reopened.detail.GET, { version: 2 })).json()).document.snapshots.length, 1);
});

test('owner boundaries, invalid address, and concurrent revisions preserve the saved case', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  assert.equal((await send(app.collection.POST, { method: 'POST', body: { id, title: 'Private case' } })).status, 201);
  const input = { baseVersion: 1, title: 'Revised', notes: 'Private', addresses: [btc], positions: {} };
  assert.equal((await send(app.detail.GET, { owner: null })).status, 401);
  assert.deepEqual((await (await send(app.collection.GET, { owner: 'bob' })).json()).cases, []);
  assert.equal((await send(app.detail.GET, { owner: 'bob', version: 1 })).status, 404);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', owner: 'bob', body: input })).status, 404);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...input, addresses: ['bad-wallet'] } })).status, 400);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...input, snapshotId: id } })).status, 404);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: input })).status, 200);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...input, notes: 'Stale edit' } })).status, 409);
  db.race();
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...input, baseVersion: 2 } })).status, 409);
  assert.equal((await (await send(app.detail.GET)).json()).document.notes, 'Private');
  assert.equal(db.versions.length, 2);
});

test('deep check streams actual engine phases, preserves concurrent edits and reopens both networks', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const gate = Promise.withResolvers();
  const app = loadApp(db, { waitForTron: gate.promise, historyCalls });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case' } });
  const edits = { baseVersion: 1, title: 'Case', notes: '', addresses: [tron, btc], positions: {} };
  await send(app.detail.PUT, { method: 'PUT', body: edits });

  const run = (runId, address, owner = 'alice') => send(app.deepCheck.POST, {
    method: 'POST', body: { runId, address }, owner,
  });
  assert.equal((await run(id, tron, 'bob')).status, 404);
  assert.equal((await run(id, party)).status, 400);
  assert.deepEqual(historyCalls, []);

  const response = await run(id, tron);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  const steps = [];
  const started = Promise.withResolvers();
  const done = app.readStream(response, event => {
    steps.push(event.step);
    if (event.step === 'collect') started.resolve();
  });
  await started.promise;
  assert.deepEqual(steps, ['collect']);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...edits, baseVersion: 2, notes: 'Another tab added a note' } })).status, 200);
  gate.resolve();
  assert.deepEqual(await done, { step: 'saved', version: 4, partial: false });
  assert.deepEqual(steps, ['collect', 'analyze', 'save', 'saved']);
  assert.equal((await app.readStream(await run(id, tron), () => {})).version, 4);
  assert.equal((await run(id, btc)).status, 400);
  const btcSteps = [];
  await app.readStream(await run(checkId, btc), event => btcSteps.push(event.step));
  assert.deepEqual(btcSteps, steps);
  assert.deepEqual(historyCalls, [['tron', tron, 800], ['bitcoin', btc, 4]]);

  const reopened = loadApp(db);
  const latest = await (await send(reopened.detail.GET)).json();
  assert.equal(latest.document.notes, 'Another tab added a note');
  assert.deepEqual(latest.document.deepChecks.map(report => [report.id, report.chain, report.evidence[0].txId, report.facts.windowTruncated]), [
    [id, 'tron', 'f'.repeat(64), true], [checkId, 'bitcoin', 'a'.repeat(64), true],
  ]);
  assert.deepEqual((await (await send(reopened.detail.GET, { version: 4 })).json()).document.deepChecks.map(report => report.id), [id]);
  const saved = await send(reopened.detail.PUT, { method: 'PUT', body: { ...edits, baseVersion: 5, notes: 'Later edits' } });
  assert.deepEqual((await saved.json()).document.deepChecks.map(report => report.id), [id, checkId]);
});

test('deep check parser accepts split frames and reports an interrupted stream', async () => {
  const { readStream } = loadApp(mockDatabase());
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const part of [': ping\n\ndata: {"step":"col', 'lect"}\n\ndata: {"step":"save"}\n', '\n']) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
  const seen = [];
  await assert.rejects(readStream(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }), event => seen.push(event.step)), /stream_interrupted/);
  assert.deepEqual(seen, ['collect', 'save']);
});

test('deep check saves a provider outage with explicit incomplete history', async () => {
  const app = loadApp(mockDatabase(), { bitcoinOutage: true });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case' } });
  await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'Case', notes: '', addresses: [btc], positions: {} } });
  const response = await send(app.deepCheck.POST, { method: 'POST', body: { runId: checkId, address: btc } });
  assert.deepEqual(await app.readStream(response, () => {}), { step: 'saved', version: 3, partial: true });
  const saved = (await (await send(app.detail.GET)).json()).document.deepChecks[0];
  assert.equal(saved.facts.historyStatus, 'error');
  assert.equal(saved.complete, false);
  assert.equal(saved.verdict, 'insufficient');
});

test('TRON traces a chronological path and saves transaction evidence without double-counting snapshots', async () => {
  const end = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const timestamp = Date.parse(stamp);
  const first = { from: tron, to: party, txId: '1'.repeat(64), amount: 11, timestamp };
  const sameTx = { ...first, amount: 7 };
  const second = { from: party, to: end, txId: '2'.repeat(64), amount: 17, timestamp: timestamp + 1000 };
  const direct = { from: tron, to: end, txId: '3'.repeat(64), amount: 5, timestamp };
  const reversedTime = { from: party, to: end, txId: '4'.repeat(64), amount: 200, timestamp: timestamp - 1000 };
  const historyCalls = [];
  const db = mockDatabase();
  const app = loadApp(db, { tronHistory: { [tron]: [first, sameTx, direct], [end]: [direct, second, reversedTime] }, historyCalls });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Trace' } });
  const edits = { baseVersion: 1, title: 'Trace', notes: 'Keep this note', addresses: [tron, end, btc], positions: {} };
  await send(app.detail.PUT, { method: 'PUT', body: edits });
  for (const [address, runId] of [[tron, id], [end, checkId]]) {
    await app.readStream(await send(app.deepCheck.POST, { method: 'POST', body: { address, runId } }), () => {});
  }
  const view = await (await send(app.detail.GET)).json();
  const graph = app.buildCaseGraph(view.document);
  const directEdge = graph.edges.find(edge => edge.source === `a:${tron}` && edge.target === `a:${end}`);
  assert.equal(directEdge.volume, 5);
  assert.deepEqual(directEdge.transactions.map(tx => tx.txId), [direct.txId]);
  const [oneHop, twoHops] = app.findCasePaths(view.document, tron, end);
  assert.deepEqual(oneHop.hops.map(item => item.txId), [direct.txId]);
  assert.deepEqual(twoHops.hops.map(item => [item.txId, item.amount, item.reportId]), [[first.txId, 18, id], [second.txId, 17, checkId]]);
  assert.deepEqual(app.findCasePaths(view.document, end, tron), []);
  assert.deepEqual(app.findCasePaths(view.document, tron, btc), []);
  const candidate = app.answerCaseQuestion(view.document, { kind: 'path', from: tron, to: end });
  assert.equal(candidate.saved, false);
  assert.deepEqual(candidate.rows[1].citations, ['E1', 'E2']);
  const key = app.casePathKey(twoHops);
  const input = { from: tron, to: end, key, baseVersion: view.version };
  assert.equal((await send(app.paths.POST, { method: 'POST', owner: 'bob', body: input })).status, 404);
  assert.equal((await send(app.paths.POST, { method: 'POST', body: { ...input, key: 'invented' } })).status, 404);
  assert.equal((await send(app.paths.POST, { method: 'POST', body: { ...input, baseVersion: 1 } })).status, 409);
  const response = await send(app.paths.POST, { method: 'POST', body: input });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).version, 5);
  assert.equal((await (await send(app.paths.POST, { method: 'POST', body: input })).json()).version, 5);
  assert.equal(historyCalls.length, 2);
  const reopened = loadApp(db);
  const saved = await (await send(reopened.detail.GET)).json();
  assert.deepEqual(saved.document.paths[0].hops, twoHops.hops);
  const answer = reopened.answerCaseQuestion(saved.document, { kind: 'path', from: tron, to: end });
  assert.equal(answer.saved, true);
  assert.deepEqual(answer.rows[0].citations, ['E3']);
  assert.equal(saved.document.notes, edits.notes);
  const versionBefore = await (await send(reopened.detail.GET, { version: 4 })).json();
  assert.equal(versionBefore.document.paths, undefined);
  const edited = await send(reopened.detail.PUT, {
    method: 'PUT', body: { ...edits, baseVersion: 5, notes: 'Updated', positions: { [`a:${party}`]: { x: 50, y: 60 } } },
  });
  const laterDocument = (await edited.json()).document;
  assert.deepEqual(laterDocument.paths[0].hops, twoHops.hops);
  assert.deepEqual(laterDocument.positions[`a:${party}`], { x: 50, y: 60 });

  const criteria = { asset: 'USDT', from: '2026-11-29', through: '2026-11-29', minimum: '17,000000' };
  const [filtered] = reopened.findCasePaths(laterDocument, tron, end, criteria);
  assert.deepEqual(filtered.hops, twoHops.hops);
  assert.deepEqual(filtered.criteria, { asset: 'USDT', from: criteria.from, through: criteria.through, minimumUnits: '17000000' });
  assert.deepEqual(reopened.findCasePaths(laterDocument, tron, end, { ...criteria, minimum: '17.000001' }), []);
  assert.deepEqual(reopened.findCasePaths(laterDocument, tron, end, { ...criteria, from: '2026-11-28', through: '2026-11-28' }), []);
  const filteredInput = { ...input, baseVersion: 6, key: reopened.casePathKey(filtered), criteria };
  const saveFiltered = body => send(reopened.paths.POST, { method: 'POST', body });
  assert.equal((await saveFiltered({ ...filteredInput, criteria: { ...criteria, asset: 'BTC' } })).status, 400);
  assert.equal((await saveFiltered({ ...filteredInput, criteria: { ...criteria, minimum: '16' } })).status, 404);
  const filteredResponse = await saveFiltered(filteredInput);
  assert.equal(filteredResponse.status, 200);
  const filteredView = await filteredResponse.json();
  assert.equal(filteredView.version, 7);
  assert.deepEqual(filteredView.document.paths[1].criteria, filtered.criteria);
  assert.equal((await (await saveFiltered({ ...filteredInput, criteria: { ...criteria, minimum: '17' } })).json()).version, 7);
  assert.equal(historyCalls.length, 2);
});

test('BTC path survives reopening and excludes change, ambiguous inputs and unorderable hops', async () => {
  const end = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const middle = 'btc-mid';
  const timestamp = Date.parse(stamp) / 1000;
  const tx = (id, blockTime, from, outputs) => ({
    txid: id.repeat(64), status: { confirmed: true, block_time: blockTime },
    vin: from.map(scriptpubkey_address => ({ prevout: { scriptpubkey_address, value: 100000 } })),
    vout: outputs.map(([scriptpubkey_address, value]) => ({ scriptpubkey_address, value })),
  });
  const first = tx('a', timestamp, [btc], [[btc, 40_000], [middle, 20_000], [middle, 30_000]]);
  const ambiguous = tx('b', timestamp + 1, [btc, 'other'], [[end, 50_000]]);
  const sameTime = tx('c', timestamp, [middle], [[end, 10_000]]);
  const second = tx('d', timestamp + 3, [middle], [[end, 30_000]]);
  const db = mockDatabase();
  const heavy = tx('e', timestamp, [btc], Array.from({ length: 9 }, (_, i) => [`heavy-${i}`, 60_000]));
  const history = { [btc]: [first, ambiguous, heavy], [end]: [second, sameTime, ambiguous] };
  const app = loadApp(db, { bitcoinHistory: history });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'BTC trace' } });
  await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'BTC trace', notes: '', addresses: [btc, end], positions: {} } });
  for (const [address, runId] of [[btc, id], [end, checkId]]) {
    await app.readStream(await send(app.deepCheck.POST, { method: 'POST', body: { address, runId } }), () => {});
  }
  const view = await (await send(app.detail.GET)).json();
  assert.ok(!app.buildCaseGraph(view.document).edges.some(edge => edge.source === `a:${btc}` && edge.target === `a:${middle}`));
  const oracle = structuredClone(view.document);
  oracle.deepChecks[1].evidence = oracle.deepChecks[1].evidence.filter(tx => tx.txId !== second.txid);
  assert.deepEqual(app.findCasePaths(oracle, btc, end), []);
  const criteria = { asset: 'BTC', from: '2026-11-29', through: '2026-11-29', minimum: '0.00030000' };
  assert.deepEqual(app.findCasePaths(view.document, btc, end, { ...criteria, minimum: '0.00030001' }), []);
  const candidates = app.findCasePaths(view.document, btc, end, criteria);
  assert.equal(candidates.length, 1);
  const [candidate] = candidates;
  assert.deepEqual(candidate.hops.map(item => [item.txId, item.amount]), [[first.txid, 0.0005], [second.txid, 0.0003]]);
  const result = await send(app.paths.POST, { method: 'POST', body: {
    from: btc, to: end, key: app.casePathKey(candidate), baseVersion: view.version, criteria,
  } });
  assert.equal(result.status, 200);
  const reopened = loadApp(db);
  const saved = (await (await send(reopened.detail.GET)).json()).document;
  assert.deepEqual(saved.paths[0].hops, candidate.hops);
  assert.equal(saved.paths[0].criteria.minimumUnits, '30000');
  assert.ok(reopened.buildCaseGraph(saved).edges.some(edge => edge.source === `a:${btc}` && edge.target === `a:${middle}` && edge.asset === 'BTC' && edge.volume === 0.0005));
});

test('a period can select an older direct transfer without counting a repeated TRON event twice', () => {
  const app = loadApp(mockDatabase());
  const hit = {
    asset: 'USDT', txId: 'a'.repeat(64), amount: 9.000001, amountUnits: '9000001', eventIndex: 1,
    timestamp: Date.parse('2026-11-29T23:59:59.999Z'), from: [tron], to: [party], attribution: 'direct',
  };
  const secondEvent = { ...hit, amount: 1, amountUnits: '1000000', eventIndex: 2 };
  const latest = { ...hit, txId: 'b'.repeat(64), timestamp: Date.parse('2026-11-30T00:00:00Z') };
  const report = { id, chain: 'tron', address: tron, facts: {}, generatedAt: '2026-11-30T01:00:00Z',
    evidence: [hit, hit, secondEvent, latest] };
  const document = {
    addresses: [{ chain: 'tron', address: tron }, { chain: 'tron', address: party }],
    deepChecks: [report, { ...report, id: checkId, generatedAt: '2026-11-30T02:00:00Z',
      evidence: [hit, secondEvent].map(tx => ({ ...tx, timestamp: undefined })) }],
  };
  assert.equal(app.findCasePaths(document, tron, party)[0].hops[0].txId, latest.txId);
  const criteria = { asset: 'USDT', from: '2026-11-29', through: '2026-11-29', minimum: '10.000001' };
  const [path] = app.findCasePaths(document, tron, party, criteria);
  assert.deepEqual(path.hops.map(hop => [hop.txId, hop.amountUnits, hop.reportId]), [[hit.txId, '10000001', id]]);
  assert.deepEqual(app.findCasePaths(document, tron, party, { ...criteria, minimum: '10.000002' }), []);
});

function pdfText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(pdfText).join(' ');
  if (typeof node.type === 'function') return pdfText(node.type(node.props));
  return pdfText(node.props?.children);
}

for (const [chain, address] of [['tron', tron], ['bitcoin', btc]]) {
  test('stopped and continued dossier uses the pinned ' + chain + ' case version and owner', async () => {
    const db = mockDatabase();
    const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
    await send(app.collection.POST, { method: 'POST', body: { id, title: 'Export' } });
    const base = (await (await send(app.detail.GET)).json()).document;
    const resumeId = '09c5a541-e0ed-4b0c-806a-edbd63ddc893';
    const txId = 'e'.repeat(64);
    const tronRun = chain === 'tron';
    const asset = tronRun ? 'USDT' : 'BTC';
    const units = tronRun ? '9007199254740993' : '1';
    const rows = tronRun ? [0, 1].map(eventIndex => ({
      txId, direction: 'incoming', amountUnits: units, from: party, to: address, eventIndex,
    })) : [{ txId, direction: 'incoming', amountUnits: units }];
    db.jobs.push({ id: checkId, owner_id: 'alice', case_id: id, version: 2, state: 'stopped',
      address, chain, history_cutoff: stamp, resume_of: null, checkpoint_rows: rows });
    const stoppedChecks = [{ id: checkId, address, chain, stoppedAt: stamp, count: rows.length }];
    async function save(version, document) {
      await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: version, p_document: document });
    }
    await save(1, { ...base, stoppedChecks });
    const evidence = [...rows, { ...rows[0], txId: 'd'.repeat(64) }].map(row => ({
      ...row, asset, from: [party], to: [address], amount: Number(units) / (tronRun ? 1e6 : 1e8),
    }));
    await save(2, { ...base, stoppedChecks, deepChecks: [{ id: resumeId, address, chain, generatedAt: '2026-11-30T00:00:00Z',
      complete: true, score: 0, verdict: 'clean', flags: [], evidence, counterparties: [],
      continuedCollection: { stoppedRunId: checkId, historyCutoff: stamp } }] });
    const request = (v, format = 'json', owner = 'alice') => app.dossier.GET(
      new Request('https://wallet.example/api/cases/' + id + '/dossier?version=' + v + '&format=' + format,
        { headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
    assert.equal((await (await request(1)).json()).collections, undefined);
    const original = (await (await request(2)).json()).collections;
    assert.deepEqual(original[0].rows, rows);
    assert.equal(original[0].score, null);
    assert.equal(original.length, 1);
    const current = (await (await request(3)).json()).collections;
    assert.deepEqual(current[0], original[0]);
    assert.equal(current[1].parentId, checkId);
    assert.equal(current[1].recordCount, rows.length + 1);
    assert.equal(current[1].amountBasis, tronRun ? 'token_transfer' : 'net_address_change');
    const csv = app.csvCells(await (await request(3, 'csv')).text());
    const records = csv.filter(row => row[2] === 'collection_record' && row[5] === resumeId);
    assert.equal(records.length, rows.length + 1);
    assert.equal(records[0][10], tronRun ? '9007199254.740993' : '0.00000001');
    assert.equal(records.at(-1)[9], 'd'.repeat(64));
    if (tronRun) assert.deepEqual(records.slice(0, 2).map(row => JSON.parse(row[13]).eventIndex), [0, 1]);
    assert.equal((await request(3, 'json', 'bob')).status, 404);
    for (const changes of [{ owner_id: 'bob' }, { case_id: resumeId }, { version: 3 }, { checkpoint_rows: [] }]) {
      const originalJob = db.jobs[0];
      db.jobs[0] = { ...originalJob, ...changes };
      assert.equal((await request(2)).status, 503);
      db.jobs[0] = originalJob;
    }
    db.jobs[0].checkpoint_rows = [];
    await save(3, { ...base, stoppedChecks: [{ ...stoppedChecks[0], count: 0 }] });
    assert.deepEqual((await (await request(4)).json()).collections[0].rows, []);
  });
}

test('print and CSV preserve the event, exact units and analyst decision for the requested version', async () => {
  const db = mockDatabase(), documents = [];
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer'), onDossierDocument: doc => documents.push(doc) });
  await send(app.collection.POST, { method:'POST', body:{id,title:'Event dossier'} });
  const base = (await (await send(app.detail.GET)).json()).document;
  const txId = 'a'.repeat(64);
  const observations = ['9007199254740993','6000000'].map(amountUnits => ({source:'snapshot', from:tron, to:party, amountUnits, checkedAt:stamp}));
  const graph = {nodes:[],edges:[],width:500,height:400,tronTransferConflicts:[{txId,eventIndex:0,observations}]};
  const snapshot = { id:checkId,chain:'tron',address:tron,checkedAt:stamp,graph };
  const decision = { txId,eventIndex:0,mode:'follow_up',note:'Compare the two records.',version:3,savedAt:stamp };
  const commit = (v,doc) => db.storageClient().rpc('commit_wallet_case',{p_owner:'alice',p_case:id,p_base:v,p_document:doc});
  const evidence = {...base,snapshots:[snapshot]};
  await commit(1,evidence);
  await commit(2,{...evidence,transferDecisions:[decision]});
  await commit(3,{...evidence,transferDecisions:[{...decision,mode:'verify',note:'Exact log matched.',version:4,
    match:{observation:observations[0],block:12345,blockTime:Date.parse(stamp)}}]});
  const get = (v,format) => app.dossier.GET(new Request('https://wallet.example/dossier?version='+v+'&format='+format+'&lang=en',
    {headers:{authorization:'alice'}}),{params:Promise.resolve({id})});
  for(const [v,label] of [[2,'Awaiting analyst review'],[3,'Follow-up needed'],[4,'Receipt matched']]) {
    assert.equal((await get(v,'pdf')).status,200);
    const text=pdfText(documents.at(-1));
    assert.ok(text.includes(label));
    assert.match(text,/9007199254\.740993/);
    const rows=app.csvCells(await (await get(v,'csv')).text());
    const variants=rows.filter(row=>row[2]==='disputed_observation');
    assert.deepEqual(variants.map(row=>row[10]).sort(),['6','9007199254.740993']);
    const decisions=rows.filter(row=>row[2]==='transfer_decision');
    if(v===2) { assert.equal(decisions.length,0);continue; }
    const fields=JSON.parse(decisions[0][13]);
    assert.equal(fields.eventIndex,0);
    assert.equal(fields.decisionVersion,v);
    assert.ok(text.includes(fields.note));
    assert.equal(fields.status,v===3?'follow_up':'matched');
    assert.equal(decisions[0][10],v===3?'':'9007199254.740993');
  }
});

test('case ZIP is pinned, owner-only and stable across concurrent requests, retries and later case edits', async () => {
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  const { createHash } = require('node:crypto');
  const { unzipSync } = require('fflate');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const download = (v=1, lang='en', owner='alice', method='POST') => app.dossier[method](
    new Request('https://wallet.example/api/cases/'+id+'/dossier?version='+v+'&format=zip&lang='+lang,
      { method, headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Original' } });
  assert.equal((await download(1,'en','alice','GET')).status,405);
  assert.equal((await download(1,'en','bob')).status,404);
  const [first,racing] = await Promise.all([download(), download()]);
  assert.equal(db.packages.length,1);
  assert.equal(first.status,200);
  const bytes = Buffer.from(await first.arrayBuffer());
  assert.equal(first.headers.get('x-archive-sha256'),sha(bytes));
  assert.deepEqual(Buffer.from(await racing.arrayBuffer()),bytes);
  const files=unzipSync(bytes);
  const manifest=JSON.parse(Buffer.from(files['manifest.json']));
  assert.equal(manifest.version,1);
  assert.equal(manifest.caseId,id);
  assert.equal(first.headers.get('x-manifest-sha256'),sha(files['manifest.json']));
  for (const {name,size,sha256} of manifest.files) {
    assert.equal(files[name].length,size);
    assert.equal(sha(files[name]),sha256);
  }
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'Later', notes:'', addresses:[tron], positions:{} } })).status,200);
  assert.deepEqual(Buffer.from(await (await download()).arrayBuffer()),bytes);
  assert.equal((await download(2)).status,200);
  assert.equal((await download(1,'ru')).status,200);
  assert.equal(db.packages.length,3);
  db.packages[0].archive_base64=Buffer.from('damaged').toString('base64');
  assert.equal((await download()).status,503);
});

test('PDF, CSV and JSON export the same historical TRON/BTC case version and preserve clickable evidence', async () => {
  const renderer = await import('@react-pdf/renderer');
  const pdfDocuments = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: document => pdfDocuments.push(document) });
  const trcEnd = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const btcEnd = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const firstTx = 'e'.repeat(64);
  const secondTx = 'b'.repeat(64);
  const when = Date.parse(stamp);
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case' } });
  await send(app.detail.PUT, { method: 'PUT', body: {
    baseVersion: 1, title: '=Старое дело', notes: 'Старая заметка, "кавычки"\nВторая строка', addresses: [tron, trcEnd, btc, btcEnd],
    positions: { [`a:${btc}`]: { x: -160, y: 240 } },
  } });
  const started = (await (await send(app.detail.GET)).json()).document;
  const makePath = (chain, from, to, txId, amount, offset) => ({
    id: txId.slice(0, 12), chain, savedAt: stamp,
    hops: [{ from, to, txId, amount, timestamp: when + offset, reportId: checkId, checkedAt: stamp }],
  });
  const paths = [makePath('tron', tron, trcEnd, firstTx, 17.25, -2000), makePath('bitcoin', btc, btcEnd, secondTx, 0.0003, -1000)];
  paths[0].criteria = { asset: 'USDT', from: '2026-11-28', through: '2026-11-28', minimumUnits: '17250000' };
  // Seed the immutable version as previous tracing tests already exercise the save flow.
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 2, p_document: { ...started, paths } });
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 3, p_document: { ...started, title: 'New title', notes: 'Updated', paths: [] } });

  const request = (format, version, owner = 'alice') => {
    const query = new URLSearchParams({ format, lang: 'ru' });
    if (version !== undefined) query.set('version', version);
    return app.dossier.GET(new Request(`https://wallet.example/api/cases/${id}/dossier?${query}`, {
      headers: owner ? { authorization: owner } : {},
    }), { params: Promise.resolve({ id }) });
  };
  assert.equal((await request('pdf', 3, null)).status, 401);
  assert.equal((await request('json', 3, 'bob')).status, 404);
  assert.equal((await request('xlsx', 3, 'bob')).status, 404);
  assert.equal((await request('csv', undefined)).status, 400);
  assert.equal((await request('pdf', 99)).status, 404);
  assert.equal((await request('html', 3)).status, 400);
  assert.equal((await request('json', ' 3')).status, 400);
  const [pdf, csv, json] = await Promise.all(['pdf', 'csv', 'json'].map(format => request(format, 3)));
  for (const [index, response] of [pdf, csv, json].entries()) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="wallet-case-${id}-v3.${['pdf', 'csv', 'json'][index]}"`);
  }
  const record = await json.json();
  assert.equal(record.version, 3);
  assert.equal(record.versionCreatedAt, stamp);
  assert.equal(record.title, started.title);
  assert.equal(record.notes, started.notes);
  assert.deepEqual(record.paths, paths);
  assert.deepEqual(record.graph.nodes.find(node => node.address === btc), app.buildCaseGraph({ ...started, paths }).nodes.find(node => node.address === btc));
  assert.deepEqual(record.chronology.filter(item => item.type === 'path_transfer').map(item => item.txId), [firstTx, secondTx]);
  const refs = record.evidence.filter(item => item.type === 'path_saved');
  assert.deepEqual(refs.map(item => [item.id, item.chain]), paths.map(item => [item.id, item.chain]));
  assert.equal(new Set(record.evidence.map(item => item.reference)).size, record.evidence.length);
  assert.deepEqual(record.chronology.filter(item => item.type === 'path_saved').map(item => item.evidenceRef), refs.map(item => item.reference));
  const [, ...rows] = app.csvCells(await csv.text());
  assert.ok(rows.filter(row => row.length > 1).every(row => row[0] === id && row[1] === '3' && row.length === 14));
  assert.equal(rows[0][12], "'=Старое дело");
  assert.equal(rows[0][13], started.notes);
  assert.deepEqual(rows.filter(row => row[2] === 'evidence_reference').map(row => [row[5], row[12], row[13]]),
    record.evidence.map(item => [item.reference, item.type, item.id]));
  assert.deepEqual(rows.filter(row => row[2] === 'path_hop').map(row => [row[4], row[9], Number(row[10]), row[13]]),
    paths.map(path => [path.chain, path.hops[0].txId, path.hops[0].amount, checkId]));
  const [criteriaRow] = rows.filter(row => row[2] === 'path_search');
  assert.equal(criteriaRow[5], paths[0].id);
  assert.deepEqual(JSON.parse(criteriaRow[13]), paths[0].criteria);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const printed = pdfText(pdfDocuments[0]).replace(/\s+/g, " ");
  for (const value of ['Версия 3', started.title, 'Старая заметка', 'Граф кейса', 'Хронология', 'Сохранённые пути', tron, btc, firstTx, secondTx, '17.25 USDT', '0.0003 BTC',
    'с 2026-11-28 UTC', 'на каждом переходе ≥ 17,25 USDT']) {
    assert.ok(printed.includes(value), value);
  }
  assert.ok(!printed.includes('New title'));
  for (const item of refs) assert.ok(printed.includes(`${item.reference} ·`));
  assert.ok(bytes.includes(`https://tronscan.org/#/transaction/${firstTx}`));
  assert.ok(bytes.includes(`https://blockstream.info/tx/${secondTx}`));
  assert.deepEqual((await (await request('json', 4)).json()).paths, []);
  const excel = await request('xlsx', 3);
  assert.equal(excel.status, 200);
  assert.match(excel.headers.get('content-type'), /spreadsheetml/);
  assert.equal(excel.headers.get('content-disposition'), `attachment; filename="wallet-case-${id}-v3.xlsx"`);
  const { unzipSync } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const archive = unzipSync(new Uint8Array(await excel.arrayBuffer()));
  const worksheets = Object.entries(archive).filter(([name]) => name.endsWith('.xml')).map(([, xml]) => Buffer.from(xml).toString()).join('');
  for (const value of [firstTx, secondTx, '17.25', '0.0003', 'Транзакции', 'Условия поиска', 'на каждом переходе ≥ 17,25 USDT',
    'Доказательства', ...refs.map(item => item.reference)]) assert.ok(worksheets.includes(value), value);
  if (process.env.WALLET_DOSSIER_SAMPLE) fs.writeFileSync(process.env.WALLET_DOSSIER_SAMPLE, bytes);
});

test('analyst conclusion pins both networks to the cited version, handles retries and follows all exports', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [], historyCalls = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value), historyCalls });
  const addresses = [{ chain: 'tron', address: tron }, { chain: 'bitcoin', address: btc }];
  const snapshots = addresses.map((item, index) => ({ ...item, id: index ? checkId : id, checkedAt: stamp,
    graph: { nodes: [], edges: [], width: 1000, height: 620 } }));
  const initial = { title: 'Reviewed case', notes: 'Original notes', positions: {}, addresses, snapshots };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: initial });
  const body = { id: checkId, baseVersion: 1, text: '=Вывод по TRON и BTC', references: ['E2', 'E1'] };
  const put = (input, owner = 'alice') => send(app.conclusion.PUT, { body: input, method: 'PUT', owner });
  assert.equal((await put(body, 'bob')).status, 404);
  assert.equal((await put({ ...body, references: ['E99'] })).status, 400);
  assert.equal((await put({ ...body, references: ['E1', 'E1'] })).status, 400);
  const replies = await Promise.all([put(body), put(body)]);
  assert.deepEqual(replies.map(reply => reply.status), [200, 200]);
  const [saved, replay] = await Promise.all(replies.map(reply => reply.json()));
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.document.conclusion, replay.document.conclusion);
  assert.deepEqual(saved.document.conclusion.citations.map(ref => [ref.reference, ref.chain]), [['E1', 'tron'], ['E2', 'bitcoin']]);
  assert.equal(saved.document.conclusion.evidenceVersion, 1);
  assert.equal((await put({ ...body, text: 'Different' })).status, 409);
  assert.equal((await (await send(app.detail.GET, { version: 1 })).json()).document.conclusion, undefined);

  const edited = await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 2, title: initial.title, notes: 'New notes', addresses: [btc], positions: {} } });
  assert.equal(edited.status, 200);
  const current = await edited.json();
  assert.equal(current.version, 3);
  assert.deepEqual(current.document.conclusion, saved.document.conclusion);
  assert.deepEqual(current.document.snapshots.map(item => item.id), [checkId]);
  assert.equal((await (await put(body)).json()).version, 2);
  assert.equal(db.versions.length, 3);

  const dossier = format => app.dossier.GET(new Request(`https://wallet.example/api/cases/${id}/dossier?version=3&lang=ru&format=${format}`, {
    headers: { authorization: 'alice' },
  }), { params: Promise.resolve({ id }) });
  const [json, csv, pdf, excel] = await Promise.all(['json', 'csv', 'pdf', 'xlsx'].map(dossier));
  for (const response of [json, csv, pdf, excel]) assert.equal(response.status, 200);
  const snapshot = await json.json();
  assert.deepEqual(snapshot.conclusion, saved.document.conclusion);
  assert.equal(snapshot.evidence[0].reference, 'E1');
  assert.equal(snapshot.evidence[0].chain, 'bitcoin');
  const csvRows = app.csvCells(await csv.text());
  const [conclusion] = csvRows.filter(row => row[2] === 'analyst_conclusion');
  assert.equal(conclusion[13], "'=Вывод по TRON и BTC");
  const sourceLinks = csvRows.filter(row => row[2] === 'conclusion_citation');
  assert.deepEqual(sourceLinks.map(row => new URL(row[12]).href.slice(new URL(row[12]).origin.length)),
    ['E1', 'E2'].map(ref => `/ru/cases/${id}?version=1#case-evidence-${ref}`));
  assert.ok(pdfText(documents[0]).includes('Вывод аналитика'));
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  for (const ref of ['E1', 'E2']) assert.ok(pdfBytes.includes(`/ru/cases/${id}?version=1#case-evidence-${ref}`));
  const { unzipSync } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const worksheets = Object.values(unzipSync(new Uint8Array(await excel.arrayBuffer()))).map(xml => Buffer.from(xml).toString()).join('');
  for (const value of [body.text, 'Вывод аналитика', 'case-evidence-E1', 'case-evidence-E2']) assert.ok(worksheets.includes(value));
  assert.deepEqual(historyCalls, []);
});

test('review inbox uses authenticated identity, validates filters and bounds each page', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({
    id: String(i), title: 'Pinned title', case_version: 2, status: 'pending',
    chains: ['bitcoin', 'tron'], created_at: stamp, decided_at: null,
  }));
  const db = mockDatabase({ reviewInboxRows: rows });
  const { reviewInbox } = loadApp(db, { reviewUsers: {
    reviewer: { id: 'reviewer', email: 'Reviewer@Example.Test', email_confirmed_at: stamp },
    unverified: { id: 'unverified', email: 'Reviewer@Example.Test' },
  } });
  const list = (actor, query = '') => reviewInbox.GET(new Request(`https://wallet.example/api/case-review/inbox?${query}`, {
    headers: actor ? { authorization: actor } : {},
  }));
  assert.equal((await list()).status, 401);
  assert.equal((await list('reviewer', 'page=-1')).status, 400);
  assert.equal((await list('reviewer', 'status=revoked')).status, 400);
  assert.equal(db.reviewInboxQueries.length, 0);
  const response = await list('reviewer', 'status=all&q=%20Pinned%20&page=2&actor=other&email=other');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await response.json(), { entries: rows.slice(0, 20), more: true });
  assert.deepEqual(db.reviewInboxQueries[0], {
    p_actor: 'reviewer', p_email: 'reviewer@example.test', p_status: null, p_query: 'Pinned', p_offset: 40,
  });
  await list('unverified', 'email=reviewer%40example.test');
  assert.deepEqual(db.reviewInboxQueries[1], {
    p_actor: 'unverified', p_email: null, p_status: 'pending', p_query: null, p_offset: 0,
  });
  assert.equal((await (await list('reviewer', 'page=1000')).json()).more, false);
});

test('assigned graphs keep status, title search and page while reusing the review inbox filters', () => {
  const { reviewInboxLinks: { reviewInboxPath, reviewInboxQuery, reviewGraphFilter } } = loadApp(mockDatabase());
  const defaults = reviewGraphFilter({});
  assert.equal(reviewInboxPath(defaults, true), '/graphs?scope=review');
  assert.equal(reviewInboxQuery(defaults), 'status=all');
  const filtered = reviewGraphFilter({ status: 'pending', q: ' Audit ', page: '3' });
  const url = new URL(reviewInboxPath(filtered, true), 'https://wallet.example');
  assert.equal(url.pathname, '/graphs');
  assert.deepEqual(Object.fromEntries(url.searchParams), { scope: 'review', status: 'pending', q: 'Audit', page: '3' });
  assert.deepEqual(reviewGraphFilter(Object.fromEntries(url.searchParams)), filtered);
});

test('review graph combines cited TRON and BTC transfers without counting repeated evidence twice', () => {
  const { buildReviewGraph } = loadApp(mockDatabase());
  const hash = 'a'.repeat(64);
  const btcPeer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const events = [
    { reference: 'E1', chain: 'tron', address: tron, from: tron, to: party, asset: 'USDT', amount: 12 },
    { reference: 'E2', chain: 'tron', address: party, from: tron, to: party, asset: 'USDT', amount: 12 },
    { reference: 'E3', chain: 'bitcoin', address: btc, from: btc, to: btcPeer, asset: 'BTC', amount: 0.003 },
  ];
  const sources = events.map(({ reference, chain, address, ...transfer }) => ({
    reference, chain, address, id: reference, at: stamp, transferCount: 1, transfers: [{ ...transfer, edgeId: 'edge', txId: hash }],
  }));
  const { graph, references } = buildReviewGraph(sources);
  assert.equal(graph.nodes.length, 4);
  assert.deepEqual(graph.edges.map(({ asset, volume, transactions }) => [asset, volume, transactions.map(tx => tx.txId)]),
    [['USDT', 12, [hash]], ['BTC', 0.003, [hash]]]);
  assert.deepEqual(references.get(graph.edges[0].id), [
    { label: 'E1', href: '#review-evidence-E1' }, { label: 'E2', href: '#review-evidence-E2' },
  ]);
  assert.deepEqual(references.get(graph.edges[1].id), [{ label: 'E3', href: '#review-evidence-E3' }]);
});

test('case review packet exposes cited history only and binds a recorded decision to its reviewer', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const base = { title: 'Prior title', notes: 'Private notes', addresses: [], positions: {}, snapshots: [],
    paths: [tron, btc].map((address, index) => ({ id: index ? id : checkId, chain: index ? 'bitcoin' : 'tron', savedAt: stamp,
      hops: [{ from: address, to: party, txId: 'f'.repeat(64), amount: 58, reportId: checkId, checkedAt: stamp }] })) };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: base });
  const input = { id: checkId, baseVersion: 1, text: 'Review this transfer', references: ['E2'] };
  assert.equal((await send(app.conclusion.PUT, { method: 'PUT', body: input })).status, 200);
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 2, p_document: { ...base, title: 'Latest', paths: [] } });
  const row = { id, owner_id: 'alice', case_id: id, case_version: 2, reviewer_id: null, reviewer_email: 'reviewer@example.test',
    status: 'pending', decision_note: null, created_at: stamp, decided_at: null, revoked_at: null };
  const packet = await app.caseReview.readReviewPacket(row);
  assert.equal(packet.title, 'Prior title');
  assert.equal(packet.conclusion, input.text);
  assert.equal(packet.evidence[0].transfers[0].asset, 'BTC');
  assert.equal(packet.evidence.length, 1);
  const { graph, references } = app.buildReviewGraph(packet.evidence);
  assert.deepEqual(graph.edges.map(edge => edge.asset), ['BTC']);
  assert.deepEqual(references.get(graph.edges[0].id)?.map(link => link.label), ['E2']);
  assert.ok(!graph.nodes.some(node => node.address === tron));
  assert.ok(!JSON.stringify(packet).includes('Private notes'));
  assert.ok(!JSON.stringify(packet).includes(row.reviewer_email));
  for (const [actor, email, expected] of [['alice', null, true], ['bob', null, false], ['bob', 'reviewer@example.test', true], ['eve', 'other@example.test', false]]) {
    assert.equal(app.caseReview.reviewCanRead(row, actor, email), expected);
  }
  const decided = { ...row, status: 'approved', decided_at: stamp, reviewer_id: 'bob' };
  assert.equal(app.caseReview.reviewCanRead(decided, 'eve', row.reviewer_email), false);
  assert.equal(app.caseReview.reviewCanRead(decided, 'bob', null), true);
  assert.equal(app.caseReview.reviewCanRead({ ...decided, revoked_at: stamp }, 'bob', row.reviewer_email), false);
});

test('assigned graph reopens cited positions and exact transfer amounts from the evidence version', async () => {
  const db = mockDatabase();
  const app = loadApp(db, { reviewUsers: {
    bob: { id: 'bob', email: 'bob@example.test', email_confirmed_at: stamp },
  } });
  const btcPeer = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
  const positions = { ['a:' + tron]: { x: -125, y: 420 }, ['a:' + btcPeer]: { x: 832, y: -70 } };
  const paths = [
    { id: checkId, chain: 'tron', savedAt: stamp, hops: [{ from: tron, to: party, txId: 'a'.repeat(64),
      amount: 10000000000, amountUnits: '10000000000000001', reportId: checkId, checkedAt: stamp }] },
    { id, chain: 'bitcoin', savedAt: stamp, hops: [{ from: btc, to: btcPeer, txId: 'b'.repeat(64),
      amount: 0.00000001, reportId: checkId, checkedAt: stamp }] },
  ];
  const base = { title: 'Layout', notes: '', addresses: [], snapshots: [], paths,
    positions: { ...positions, 'a:private-node': { x: 599, y: 144 } } };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: base });
  const submitted = await send(app.conclusion.PUT, { method: 'PUT', body: {
    id: checkId, baseVersion: 1, text: 'Inspect the two paths', references: ['E1', 'E2'],
  } });
  assert.equal(submitted.status, 200);
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 2,
    p_document: { ...base, positions: {}, paths: [] } });
  db.reviews.push({ id, owner_id: 'alice', case_id: id, case_version: 2, reviewer_email: 'bob@example.test', status: 'pending' });
  const response = await send(app.reviewMaterials.GET, { owner: 'bob' });
  assert.equal(response.status, 200);
  const { packet } = await response.json();
  assert.deepEqual(packet.positions, positions);
  assert.equal(packet.evidenceVersion, 1);
  assert.ok(!JSON.stringify(packet).includes('private-node'));
  const { graph } = app.buildReviewGraph(packet.evidence, packet.positions);
  for (const [id, point] of Object.entries(positions)) {
    const node = graph.nodes.find(node => node.id === id);
    assert.deepEqual({ x: node.x, y: node.y }, point);
  }
  assert.deepEqual(packet.evidence.map(item => app.formatEvidenceAmount(item.transfers[0], 'en')),
    ['10,000,000,000.000001 USDT', '0.00000001 BTC']);
  assert.equal(graph.edges.find(edge => edge.asset === 'USDT').volumeUnits, '10000000000000001');
});

test('review revisions show changes between pinned evidence and honor revocation of the previous review', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls, reviewUsers: {
    bob: { id: 'bob', email: 'changed@example.test', email_confirmed_at: stamp },
    eve: { id: 'eve', email: 'reviewer@example.test', email_confirmed_at: stamp },
  } });
  const base = { title: 'Revision case', notes: 'Private notes', addresses: [], positions: {}, snapshots: [],
    paths: [tron, btc].map((address, index) => ({ id: index ? id : checkId, chain: index ? 'bitcoin' : 'tron', savedAt: stamp,
      hops: [{ from: address, to: party, txId: 'f'.repeat(64), amount: 58, reportId: checkId, checkedAt: stamp }] })) };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: base });
  for (const [version, text, reference] of [[1, 'Original finding', 'E1'], [2, 'Revised finding', 'E2']]) {
    assert.equal((await send(app.conclusion.PUT, { method: 'PUT', body: {
      id: checkId, baseVersion: version, text, references: [reference],
    } })).status, 200);
  }
  const previous = { id: checkId, owner_id: 'alice', case_id: id, case_version: 2, reviewer_id: 'bob', reviewer_email: 'reviewer@example.test',
    status: 'changes_requested', decision_note: 'Add BTC evidence', created_at: stamp, decided_at: stamp, revoked_at: null };
  const next = { ...previous, id, case_version: 3, status: 'pending', decision_note: null, decided_at: null,
    prior_review_id: previous.id, revision_note: 'Updated the cited funding source' };
  db.reviews.push(previous, next);
  assert.equal((await send(app.reviewMaterials.GET, { owner: 'eve' })).status, 404);
  const response = await send(app.reviewMaterials.GET, { owner: 'bob' });
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  const view = await response.json();
  assert.equal(view.canDecide, true);
  assert.equal(view.packet.conclusion, 'Revised finding');
  assert.deepEqual(view.revision, { note: next.revision_note, previous: {
    id: previous.id, version: 2, conclusion: 'Original finding', decisionNote: 'Add BTC evidence',
    addedReferences: ['E2'], removed: [{ reference: 'E1', chain: 'tron' }],
  } });
  assert.ok(!JSON.stringify(view).includes(previous.reviewer_email));
  assert.ok(!JSON.stringify(view).includes('Private notes'));
  previous.revoked_at = stamp;
  assert.deepEqual((await (await send(app.reviewMaterials.GET, { owner: 'bob' })).json()).revision, { note: next.revision_note });
  assert.equal((await (await send(app.reviewMaterials.GET)).json()).revision.previous.version, 2);
  next.reviewer_id = null;
  assert.equal((await send(app.reviewMaterials.GET, { owner: 'eve' })).status, 404);
  assert.deepEqual(historyCalls, []);
});

test('internal handoff gates every download by owner and approval and keeps historical TRON and BTC citations', async () => {
  const db = mockDatabase();
  const renderer = await import('@react-pdf/renderer');
  const pdfDocuments = [], historyCalls = [];
  const app = loadApp(db, { renderer, onDossierDocument: value => pdfDocuments.push(value), historyCalls });
  const paths = [tron, btc].map((address, index) => ({ id: index ? id : checkId, chain: index ? 'bitcoin' : 'tron', savedAt: stamp,
    hops: [{ from: address, to: party, txId: (index ? 'a' : 'f').repeat(64), amount: index ? 0.0025 : 80,
      reportId: checkId, checkedAt: stamp, timestamp: Date.parse(stamp) }] }));
  const base = { title: 'Approved <case>', notes: 'Unshared owner note', addresses: [], positions: {}, snapshots: [], paths };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: base });
  const conclusion = 'Finding from two networks\n# A hypothesis flagged by the analyst';
  assert.equal((await send(app.conclusion.PUT, { method: 'PUT', body: {
    id: checkId, baseVersion: 1, text: conclusion, references: ['E1', 'E2'],
  } })).status, 200);
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 2, p_document: { ...base, title: 'Later draft', paths: [] } });
  const review = { id: checkId, owner_id: 'alice', case_id: id, case_version: 2, reviewer_id: 'bob', reviewer_email: 'reviewer@example.test',
    status: 'pending', decision_note: null, created_at: stamp, decided_at: null, revoked_at: null };
  db.reviews.push(review);
  const get = (format, owner = 'alice') => app.handoff.GET(new Request(
    `https://wallet.example/api/case-review/${checkId}/handoff?format=${format}&lang=ru`, { headers: owner ? { authorization: owner } : {} },
  ), { params: Promise.resolve({ id: checkId }) });
  const formats = ['json', 'md', 'pdf'];
  assert.equal((await get('json', '')).status, 401);
  for (const format of formats) assert.equal((await get(format)).status, 409);
  Object.assign(review, { status: 'changes_requested', decision_note: 'Needs work', decided_at: stamp });
  for (const format of formats) assert.equal((await get(format)).status, 409);
  Object.assign(review, { status: 'approved', decision_note: 'Reviewed the cited data', decided_at: stamp });
  for (const format of formats) assert.equal((await get(format, 'bob')).status, 404);
  assert.equal((await get('json', 'eve')).status, 404);
  assert.equal((await get('html')).status, 400);
  const [json, md, pdf] = await Promise.all(formats.map(format => get(format)));
  for (const [index, response] of [json, md, pdf].entries()) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="wallet-case-${id}-v2-handoff.${formats[index]}"`);
  }
  const draft = await json.json();
  assert.equal(draft.kind, 'internal_case_handoff_draft');
  assert.equal(draft.title, base.title);
  assert.equal(draft.conclusion, conclusion);
  assert.equal(draft.approval.note, review.decision_note);
  assert.equal(draft.evidenceVersion, 1);
  assert.deepEqual(draft.evidence.map(item => [item.reference, item.transfers[0].asset]), [['E1', 'USDT'], ['E2', 'BTC']]);
  assert.ok(!JSON.stringify(draft).includes(review.reviewer_email));
  assert.ok(!JSON.stringify(draft).includes(base.notes));
  const markdown = await md.text();
  assert.ok(markdown.includes('> Approved \\<case\\>'));
  assert.ok(markdown.includes('> \\# A hypothesis'));
  const printed = pdfText(pdfDocuments[0]).replace(/\s+/g, ' ');
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(printed.includes(review.decision_note));
  assert.ok(!printed.includes('Later draft'));
  for (const reference of ['E1', 'E2']) {
    assert.ok(markdown.includes(`?version=1#case-evidence-${reference}`));
    assert.ok(pdfBytes.includes(`?version=1#case-evidence-${reference}`));
  }
  review.revoked_at = stamp;
  assert.equal((await (await get('json')).json()).approval.accessRevokedAt, stamp);
  assert.deepEqual(historyCalls, []);
});

test('monitor queue records private TRON and BTC status history and opens one case per alert', async () => {
  const ids = [id, checkId];
  const reports = [tron, btc].map((address, index) => ({
    id: ids[index], owner_id: 'alice',
    report: { address, chain: index ? 'bitcoin' : 'tron', counterparties: [], generatedAt: stamp, flags: [], level: 'low' },
  }));
  const events = reports.map((row, index) => ({
    id: row.id, owner_id: row.owner_id, monitor_id: row.id, report_id: row.id, status: 'new', created_at: stamp, case_id: null,
    status_revision: 0, close_reason: null,
    changes: { transactions: [(index ? 'c' : 'd').repeat(64)] },
    monitor: { owner_id: row.owner_id, address: row.report.address, chain: row.report.chain },
  }));
  const cases = mockDatabase();
  const history = [];
  function applyStatus(event, next, reason = null) {
    if (event.status === next) return;
    history.unshift({ alert_id: event.id, owner_id: event.owner_id, revision: ++event.status_revision,
      previous_status: event.status, status: next, reason, changed_at: stamp });
    event.status = next;
    event.close_reason = reason;
  }
  const db = {
    storageClient: () => ({
      from(table) {
        const tableRows = { wallet_monitor_events: events, wallet_reports: reports, wallet_monitor_alert_history: history }[table];
        if (!tableRows) return cases.storageClient().from(table);
        let rows = tableRows.slice();
        const ordering = [];
        return {
          eq(key, value) {
            rows = rows.filter(row => key === 'monitor.owner_id' ? row.monitor.owner_id === value : row[key] === value);
            return this;
          },
          select() { return this; },
          order(key, { ascending }) { ordering.push({ key, ascending }); return this; },
          or(expression) {
            const match = /^created_at\.lt\.(.+),and\(created_at\.eq\.(.+),id\.lt\.([\da-f-]+)\)$/.exec(expression);
            assert.ok(match);
            assert.equal(match[1], match[2]);
            rows = rows.filter(row => row.created_at < match[1] || row.created_at === match[1] && row.id < match[3]);
            return this;
          },
          async range(start, end) {
            for (const {key, ascending} of ordering.reverse()) rows.sort((a,b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * (ascending ? 1 : -1));
            return { data: structuredClone(rows.slice(start, end + 1)) };
          },
          async maybeSingle() { return { data: rows[0] ?? null }; },
        };
      },
      async rpc(name, args) {
        if (name === 'set_wallet_monitor_alert_status') {
          const event = events.find(row => row.owner_id === args.p_owner && row.id === args.p_alert);
          if (!event) return { data: 'not_found' };
          if (event.status === args.p_status && event.close_reason === args.p_reason
            && [0, 1].includes(event.status_revision - args.p_revision)) return { data: 'ok' };
          if (event.status_revision !== args.p_revision || event.status === args.p_status) return { data: 'conflict' };
          applyStatus(event, args.p_status, args.p_reason);
          return { data: 'ok' };
        }
        assert.equal(name, 'open_wallet_monitor_case');
        const event = events.find(row => row.owner_id === args.p_owner && row.id === args.p_event);
        if (event.case_id) return { data: event.case_id };
        event.case_id = crypto.randomUUID();
        if (event.status === 'new') applyStatus(event, 'in_progress');
        await cases.storageClient().rpc('commit_wallet_case', {
          p_owner: args.p_owner, p_case: event.case_id, p_base: 0, p_document: args.p_document,
        });
        return { data: event.case_id };
      },
    }),
  };
  const app = loadApp(db, { monitorAlerts: true });
  const request = (query, owner = 'alice', body) => new Request(`https://wallet.example/api/monitor-alerts?${query}`, {
    method: body ? 'POST' : 'GET', headers: owner ? { authorization: owner } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal((await app.alerts.GET(request('status=bad'))).status, 400);
  assert.equal((await app.alerts.GET(request('status=new', null))).status, 401);
  assert.deepEqual((await (await app.alerts.GET(request('status=new', 'bob'))).json()).alerts, []);
  assert.equal((await (await app.alerts.GET(request('status=new'))).json()).alerts.length, 2);
  const filtered = await (await app.alerts.GET(request(`status=new&monitor=${checkId}`))).json();
  assert.deepEqual(filtered.alerts.map(alert => alert.monitor.chain), ['bitcoin']);
  assert.deepEqual((await (await app.alerts.GET(request(`status=new&monitor=${checkId}`, 'bob'))).json()).alerts, []);
  for (const [index, event] of events.entries()) {
    const open = { action: 'case', id: event.id, lang: 'ru' };
    assert.equal((await app.alerts.POST(request('', 'bob', open))).status, 404);
    const responses = await Promise.all([1, 2].map(() => app.alerts.POST(request('', 'alice', open))));
    const [first, second] = await Promise.all(responses.map(response => response.json()));
    assert.ok(first.id);
    assert.deepEqual(first, second);
    assert.equal(event.status, 'in_progress');
    const caseView = await (await app.detail.GET(request(''), { params: Promise.resolve({ id: first.id }) })).json();
    assert.equal(caseView.document.snapshots[0].id, reports[index].id);
    assert.equal(caseView.document.addresses[0].chain, reports[index].report.chain);
    assert.equal(caseView.document.monitorAlert.id, event.id);
    const close = { action: 'status', id: event.id, status: 'closed', revision: event.status_revision };
    assert.equal((await app.alerts.POST(request('', 'alice', close))).status, 400);
    assert.equal((await app.alerts.POST(request('', 'alice', { ...close, reason: ' '.repeat(10) }))).status, 400);
    assert.equal((await app.alerts.POST(request('', 'alice', { ...close, reason: 'x'.repeat(501) }))).status, 400);
    const reason = index ? 'Reviewed BTC evidence' : 'Reviewed TRON evidence';
    const action = { ...close, reason: `  ${reason}  ` };
    assert.equal((await app.alerts.POST(request('', 'bob', action))).status, 404);
    assert.equal((await app.alerts.POST(request('', 'alice', action))).status, 200);
    assert.equal((await app.alerts.POST(request('', 'alice', action))).status, 200);
    assert.equal((await app.alerts.POST(request('', 'alice', { ...action, reason: 'Stale overwrite' }))).status, 409);
    assert.equal((await app.alerts.GET(request(`history=${event.id}`, 'bob'))).status, 404);
    assert.equal((await app.alerts.GET(request(`history=${event.id}`, null))).status, 401);
    const audit = await (await app.alerts.GET(request(`history=${event.id}`))).json();
    assert.deepEqual(audit.history.map(item => [item.revision, item.previous_status, item.status, item.reason]),
      [[2, 'in_progress', 'closed', reason], [1, 'new', 'in_progress', null]]);
    assert.equal(audit.more, false);
    const reopened = { action: 'status', id: event.id, status: 'in_progress', revision: 2 };
    assert.equal((await app.alerts.POST(request('', 'alice', reopened))).status, 200);
    assert.equal(event.close_reason, null);
    assert.equal((await app.alerts.POST(request('', 'alice', { ...action, revision: 3 }))).status, 200);
    assert.deepEqual(await (await app.alerts.POST(request('', 'alice', open))).json(), first);
    assert.equal(event.status, 'closed');
  }
  assert.deepEqual((await (await app.alerts.GET(request('status=new'))).json()).alerts, []);
  assert.equal((await (await app.alerts.GET(request('status=closed'))).json()).alerts.length, 2);
  assert.equal((await app.alerts.GET(request('status=all'))).status, 400);
  for (const original of events.slice()) {
    const additions = Array.from({ length: 30 }, (_, index) => ({
      ...original, id: crypto.randomUUID(), status: index % 2 ? 'in_progress' : 'new',
    }));
    events.push(...additions);
    const query = 'status=all&monitor=' + original.monitor_id;
    const first = await (await app.alerts.GET(request(query))).json();
    assert.equal(first.more, true);
    assert.equal(first.alerts.length, 30);
    assert.ok(first.alerts.every(row => row.monitor.address === original.monitor.address));
    const second = await (await app.alerts.GET(request(query + '&page=1'))).json();
    assert.equal(second.more, false);
    assert.equal(second.alerts.length, 1);
    const ordered = [...first.alerts, ...second.alerts];
    assert.equal(new Set(ordered.map(row => row.id)).size, 31);
    assert.deepEqual(new Set(ordered.map(row => row.status)), new Set(['new', 'in_progress', 'closed']));
    const last = first.alerts.at(-1);
    const cursor = new URLSearchParams({ before: last.created_at, beforeId: last.id });
    events.push({ ...original, id: crypto.randomUUID(), created_at: '2099-01-01T00:00:00Z' });
    const next = await (await app.alerts.GET(request(query + '&' + cursor))).json();
    assert.deepEqual(next, second);
    assert.equal((await app.alerts.GET(request(query + '&beforeId=' + last.id))).status, 400);
    assert.equal((await app.alerts.GET(request(query + '&page=1&' + cursor))).status, 400);
    assert.equal((await app.alerts.GET(request(query + '&before=bad&beforeId=' + last.id))).status, 400);
    assert.deepEqual((await (await app.alerts.GET(request(query, 'bob'))).json()).alerts, []);
    assert.equal((await app.alerts.GET(request(query, null))).status, 401);
  }

  assert.equal(cases.versions.length, 2);
});

test('wallet monitoring enforces limit, ownership, validation and archives without deleting related rows', async () => {
  const tracked = [
    { id, owner_id: 'alice', chain: 'tron', address: tron, active: true, current_report_id: checkId, next_check_at: stamp },
    { id: checkId, owner_id: 'alice', chain: 'bitcoin', address: btc, active: false, current_report_id: id, next_check_at: stamp },
    ...Array.from({ length: 4 }, (_, index) => ({ id: String(index), owner_id: 'alice', address: `other-${index}`, active: true, next_check_at: stamp })),
  ];
  const history = { alerts: [{ monitor_id: id, status: 'closed', case_id: checkId }], cases: [{ id: checkId }], reports: [{ id: checkId, chain: 'tron' }] };
  const before = structuredClone(history);
  const limitError = { message: 'Maximum 5 active monitors per user' };
  const db = { storageClient: () => ({
    from(table) {
      assert.equal(table, 'wallet_monitors');
      let rows = tracked.slice();
      let patch;
      return {
        eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
        neq(key, value) { rows = rows.filter(row => row[key] !== value); return this; },
        select() { return this; },
        update(value) { patch = value; return this; },
        async maybeSingle() {
          const row = rows[0];
          if (row && patch?.active && !row.active && tracked.filter(item => item.owner_id === row.owner_id && item.active).length >= 5) return { error: limitError };
          if (row && patch) Object.assign(row, patch);
          return { data: row ?? null };
        },
        then(resolve) { return Promise.resolve({ count: rows.length }).then(resolve); },
      };
    },
    async rpc(name, args) {
      if (name === 'list_monitored_wallets') return { data: tracked.filter(row => row.owner_id === args.p_owner && row.next_check_at !== 'infinity') };
      assert.equal(name, 'start_wallet_monitor');
      const row = tracked.find(row => row.address === args.p_report.address);
      const next = { owner_id: args.p_owner, address: args.p_report.address, chain: args.p_report.chain, active: true, label: args.p_label, next_check_at: stamp };
      if (row) Object.assign(row, next);
      else tracked.push({ id: crypto.randomUUID(), ...next });
      return { data: checkId };
    },
  }) };
  const app = loadApp(db, { monitoredWallets: true, bitcoinOutage: true });
  const request = (body, owner = 'alice') => new Request('https://wallet.example/api/monitoring', {
    method: body ? 'POST' : 'GET', headers: owner ? { authorization: owner } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const status = (address, owner) => app.monitoring.GET(new Request('https://wallet.example/api/monitoring?' + new URLSearchParams({address}),
    {headers:owner?{authorization:owner}:{}}));
  assert.equal((await status(tron)).status,401);
  assert.deepEqual(await (await status(tron,'bob')).json(),{monitor:null});
  assert.deepEqual(await (await status(tron,'alice')).json(),{monitor:{id,active:true}});
  assert.deepEqual(await (await status(btc,'alice')).json(),{monitor:{id:checkId,active:false}});
  assert.equal((await status('not-a-wallet','alice')).status,400);
  const act = (body, owner) => app.monitoring.POST(request(body, owner));
  assert.equal((await act({ action: 'rename', id, label: ' чужое ' }, 'bob')).status, 404);
  assert.equal((await act({ action: 'archive', id }, 'bob')).status, 404);
  assert.deepEqual((await (await app.monitoring.GET(request(null, 'bob'))).json()).wallets, []);
  assert.equal((await act({ action: 'add', address: 'invalid' })).status, 400);
  assert.equal((await act({ action: 'add', address: party })).status, 409);
  assert.equal((await act({ action: 'resume', id: checkId })).status, 409);
  assert.equal((await act({ action: 'pause', id })).status, 200);
  assert.equal(tracked[0].active, false);
  assert.equal(tracked[0].next_check_at, stamp);
  assert.equal((await act({ action: 'resume', id: checkId })).status, 200);
  assert.equal(tracked[1].active, true);
  assert.equal((await act({ action: 'pause', id: checkId })).status, 200);
  assert.equal((await act({ action: 'rename', id, label: ' TRON spare ' })).status, 200);
  assert.equal(tracked[0].label, 'TRON spare');
  assert.equal((await act({ action: 'archive', id })).status, 200);
  assert.equal((await act({ action: 'resume', id })).status, 404);
  assert.deepEqual(await (await status(tron,'alice')).json(),{monitor:null});
  assert.equal(tracked[0].next_check_at, 'infinity');
  assert.ok(!(await (await app.monitoring.GET(request())).json()).wallets.some(row => row.id === id));
  assert.deepEqual(history, before);
  assert.equal((await act({ action: 'add', address: btc })).status, 503);
  assert.equal((await act({ action: 'add', address: tron })).status, 200);
  assert.equal(tracked[0].active, true);
  assert.deepEqual(history, before);
});

test('graph library searches only owned cases and counts nodes from the current saved version', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const graphRequest = (query, owner = 'alice') => app.graphLibrary.GET(new Request(`https://wallet.example/api/graphs?${query}`, {
    headers: { authorization: owner },
  }));
  assert.equal((await send(app.collection.POST, { method: 'POST', body: { id, title: 'Follow funds' } })).status, 201);
  const saved = await send(app.detail.PUT, { method: 'PUT', body: {
    baseVersion: 1, title: 'Follow funds', notes: '', addresses: [tron, btc], positions: {}, snapshotId: checkId,
  } });
  assert.equal(saved.status, 200);
  const response = await graphRequest('title=FUNDS');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  const { graphs, more } = await response.json();
  assert.equal(more, false);
  assert.deepEqual(graphs.map(({ id, current_version, nodes, edges }) => [id, current_version, nodes, edges]), [[id, 2, 3, 1]]);
  assert.equal(graphs[0].preview.points.length, 3);
  assert.equal(graphs[0].preview.lines.length, 1);
  assert.equal(graphs[0].preview.partial, false);
  assert.deepEqual((await (await graphRequest('title=funds', 'bob')).json()).graphs, []);
  assert.deepEqual((await (await graphRequest('title=other')).json()).graphs, []);
});

test('graph library normalizes addresses and hashes and describes the saved version that contains the match', async () => {
  const hash = 'b'.repeat(64);
  const db = mockDatabase({ graphVersionMatches: [{
    id, title: 'Earlier graph', current_version: 4, updated_at: stamp, matched_version: 2, matched_chains: ['tron'],
    document: { title: 'Earlier graph', notes: '', addresses: [{ chain: 'tron', address: tron }],
      snapshots: [], positions: {}, paths: [{ chain: 'tron', hops: [{ from: tron, to: party, amount: 14, txId: hash }] }] },
  }] });
  const { graphLibrary } = loadApp(db);
  const search = (q, mode = 'auto', owner = 'alice', page = '0') => graphLibrary.GET(new Request(
    `https://wallet.example/api/graphs?${new URLSearchParams({ q, mode, page, owner: 'another' })}`,
    { headers: owner ? { authorization: owner } : {} },
  ));
  assert.equal((await search(tron, 'auto', '')).status, 401);
  assert.equal((await search('short', 'address')).status, 400);
  assert.equal((await search('invalid', 'transaction')).status, 400);
  assert.equal((await search(btc, 'address', 'alice', '-1')).status, 400);

  const addressResult = await (await search(`tron:${tron}`)).json();
  assert.deepEqual(addressResult.graphs[0].match, { version: 2, kind: 'address', chains: ['tron'], section: 'graph', value: tron });
  assert.equal(addressResult.graphs[0].current_version, 4);
  assert.equal(addressResult.graphs[0].preview.points.length, 2);
  assert.equal(addressResult.graphs[0].preview.lines.length, 1);
  assert.equal(addressResult.graphs[0].document, undefined);
  const txResult = await (await search(`0x${hash.toUpperCase()}`, 'transaction', 'alice', '2')).json();
  assert.deepEqual(txResult.graphs[0].match, { version: 2, kind: 'transaction', chains: ['tron'], section: 'graph', value: hash });
  assert.deepEqual(db.searches.at(-1), { p_owner: 'alice', p_kind: 'transaction', p_query: hash, p_offset: 40, p_chain: null });
  const materialResult = await (await search(btc, 'address')).json();
  assert.equal(materialResult.graphs[0].match.section, 'evidence');
  assert.deepEqual(db.searches.at(-1), { p_owner: 'alice', p_kind: 'address', p_query: btc, p_offset: 0, p_chain: 'bitcoin' });
  assert.deepEqual((await (await search(hash, 'auto', 'bob')).json()).graphs, []);
});

test('graph library opens a saved label or entity at the exact node and preserves access checks', async () => {
  const entityId = 'e:fixture-organisation';
  const nodeId = `a:${tron}`;
  const document = { title: 'Earlier title', notes: '', addresses: [{ chain: 'tron', address: tron }],
    snapshots: [{ graph: { nodes: [{ id: entityId, type: 'entity', label: 'Synthetic Association', risk: 'none' }], edges: [] } }],
    positions: {}, nodeViews: { [nodeId]: { label: 'Review 50%', hidden: true } },
  };
  const version = { id, title: document.title, current_version: 3, updated_at: stamp, matched_version: 2, document };
  const db = mockDatabase({ graphNameMatches: [
    { ...version, match_kind: 'label', match_node: nodeId, match_name: 'Review 50%' },
    { ...version, match_kind: 'entity', match_node: entityId, match_name: 'Synthetic Association' },
  ] });
  const app = loadApp(db);
  const search = (q, mode = 'auto', owner = 'alice') => app.graphLibrary.GET(new Request(
    `https://wallet.example/api/graphs?${new URLSearchParams({ q, mode, owner: 'bob' })}`,
    { headers: owner ? { authorization: owner } : {} },
  ));
  assert.equal((await search('Review', 'label', '')).status, 401);
  assert.deepEqual((await (await search('Review', 'label', 'bob')).json()).graphs, []);
  const response = await search('  50% ', 'label');
  assert.equal(response.status, 200);
  const { graphs } = await response.json();
  assert.deepEqual(db.searches.at(-1), { p_owner: 'alice', p_kind: 'label', p_query: '50%', p_offset: 0 });
  const entityResult = (await (await search('Association', 'entity')).json()).graphs[0];
  for (const [result, node, nameKind] of [[graphs[0], nodeId, 'label'], [entityResult, entityId, 'entity']]) {
    assert.equal(result.document, undefined);
    assert.equal(result.match.version, 2);
    assert.equal(result.current_version, 3);
    assert.equal(result.match.nameKind, nameKind);
    const params = app.graphFocus.graphLibraryFocusQuery(result.match);
    const focus = await app.parseGraphLibraryFocus(undefined, undefined, params.get('node'));
    assert.deepEqual(app.graphFocus.graphFocusMatches(app.buildCaseGraph(document), focus), [{ id: node, nodes: [node] }]);
  }
  assert.equal(await app.parseGraphLibraryFocus(tron, undefined, nodeId), undefined);
  assert.equal(await app.parseGraphLibraryFocus(undefined, undefined, 'a:":#case-graph'), undefined);
});

test('saved TRON and BTC transfer notes open on the graph even when the edge is gone', async () => {
  for (const [chain, asset, address] of [['tron', 'USDT', tron], ['bitcoin', 'BTC', btc]]) {
    const txId = 'ab'.repeat(32);
    const document = { title: 'Notes', notes: '', addresses: [], snapshots: [], positions: {},
      annotations: [{ id: checkId, text: 'Review transfer', x: 40, y: 80, transfer: { asset, from: address, to: address, txId } }] };
    const app = loadApp(mockDatabase({ graphVersionMatches: [{ id, title: 'Notes', current_version: 5,
      updated_at: stamp, matched_version: 3, matched_chains: [chain], document }] }));
    for (const q of [address, txId]) {
      const response = await app.graphLibrary.GET(new Request('https://wallet.example/api/graphs?q=' + q, { headers: { authorization: 'alice' } }));
      const { graphs } = await response.json();
      const match = graphs[0].match;
      assert.deepEqual(match, { kind: 'node', value: 'annotation:' + checkId, version: 3, chains: [chain], section: 'graph' });
      const params = app.graphFocus.graphLibraryFocusQuery(match);
      const focus = await app.parseGraphLibraryFocus(undefined, undefined, params.get('node'));
      assert.deepEqual(app.graphFocus.graphFocusMatches(app.buildCaseGraph(document), focus, document.annotations), [{ id: match.value, nodes: [] }]);
      assert.deepEqual(app.graphFocus.graphFocusMatches(app.buildCaseGraph(document), focus, []), []);
    }
    assert.equal(await app.parseGraphLibraryFocus(undefined, undefined, 'annotation:bad-id'), undefined);
  }
});

test('workspace search validates TRON and BTC, classifies transaction hashes and always uses the signed-in owner', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const { workspaceSearch, workspaceLinks } = loadApp(db, { historyCalls });
  const hash = 'af'.repeat(32);
  const search = (q, mode = 'auto', owner = 'alice', page = '0') => workspaceSearch.GET(new Request(
    `http://fixture.test/api/workspace-search?${new URLSearchParams({ q, mode, page, owner: 'bob' })}`,
    { headers: owner ? { Authorization: owner } : {} },
  ));
  assert.equal((await search(tron, 'auto', '')).status, 401);
  assert.equal((await search('bad', 'address')).status, 400);
  assert.equal((await search('bad', 'transaction')).status, 400);
  assert.equal((await search(tron, 'auto', 'alice', '-1')).status, 400);
  for (const [query, kind, chain, key] of [
    [`tron:${tron}`, 'address', 'tron', tron],
    [btc, 'address', 'bitcoin', btc],
    [`0x${hash.toUpperCase()}`, 'transaction', null, hash],
    ['  Audit  ', 'case', null, 'Audit'],
  ]) {
    const response = await search(query, 'auto', 'alice', '2');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control'), /private.*no-store/);
    assert.deepEqual(await response.json(), { kind, query: key, chain, results: [], more: false });
    assert.deepEqual(db.searches.at(-1), { p_owner: 'alice', p_kind: kind, p_query: key, p_chain: chain, p_offset: 40 });
  }
  await search(hash, 'case', 'bob');
  assert.equal(db.searches.at(-1).p_kind, 'case');
  assert.equal(db.searches.at(-1).p_owner, 'bob');
  assert.equal(db.searches.length, 5);
  assert.deepEqual(historyCalls, []);
  assert.equal(workspaceLinks.workspaceResultPath({ kind: 'case', id, version: 2, deep_check_id: checkId }, { kind: 'transaction' }),
    `/cases/${id}?version=2#deep-check-${checkId}`);
  assert.equal(workspaceLinks.workspaceResultPath({ kind: 'report', id, chain: 'bitcoin' }, { kind: 'transaction', query: hash }),
    `/risk-reports?report=${id}&chain=bitcoin&tx=${hash}`);
});

test('address history validates TRON and BTC, returns owned matches and does not repeat checks', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  const find = (address, owner = 'alice', page = 0) => app.addressHistory.GET(new Request(
    `https://wallet.example/api/address-history?${new URLSearchParams({ address, page })}`,
    { headers: owner ? { authorization: owner } : {} },
  ));
  for (const [chain, address] of [['tron', tron], ['bitcoin', btc]]) {
    db.mentions.push({ owner_id: 'alice', chain, address, source_type: 'case', source_id: id, version: 2, role: 'path_node', tx_id: 'd'.repeat(64), seen_at: stamp });
    db.mentions.push({ ...db.mentions.at(-1), owner_id: 'bob', version: 1, tx_id: 'e'.repeat(64) });
    const response = await find(address);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    const { mentions, chain: returnedChain } = await response.json();
    assert.equal(returnedChain, chain);
    assert.deepEqual(mentions.map(hit => [hit.version, hit.tx_id]), [[2, 'd'.repeat(64)]]);
    assert.deepEqual((await (await find(address, 'nobody')).json()).mentions, []);
  }
  assert.equal((await find('bad_address')).status, 400);
  assert.equal((await find(btc, '')).status, 401);
  assert.equal((await find(btc, 'alice', '-1')).status, 400);
  assert.deepEqual(historyCalls, []);
});


test('Entities shows OFAC and owned personal evidence for both chains, including when the same address has both labels', async () => {
  const db = mockDatabase();
  const cases = [['tron', tron, 321], ['bitcoin', btc, 654]];
  const ofacByChain = Object.fromEntries(cases.map(([chain, address, uid]) => [chain, {
    [address]: { uid, name: 'Synthetic OFAC example', aliases:['Historical Name'], programs: ['FIXTURE'] },
  }]));
  const app = loadApp(db, {ofacByChain});
  const get = (params, owner = 'alice') => app.entities.GET(new Request(
    `https://wallet.example/api/entities?${new URLSearchParams(params)}`,
    { headers: owner ? { authorization: owner } : {} },
  ));
  for (const [chain, address, uid] of cases) {
    db.personalLabels.push({id, owner_id:'alice', chain, address, active:true, category:'trusted',
      label:'Internal note', reason:'Synthetic evidence', source:'https://example.test/evidence', updated_at:stamp});
    db.personalLabels.push({...db.personalLabels.at(-1), owner_id:'bob', active:false, label:'Inactive entry'});

    db.personalLabels.push({...db.personalLabels.at(-1), owner_id:'expired', active:true, valid_until:'2001-01-01'});
    assert.equal((await (await get({ address }, 'expired')).json()).rows[0].personal, undefined);
    const result = await get({ address });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
    const [card] = (await result.json()).rows;
    assert.equal(card.chain, chain);
    assert.equal(card.ofac.uid, uid);
    assert.equal(card.ofac.publishDate, '2026-11-29');
    assert.deepEqual(card.ofac.aliases,['Historical Name']);
    for (const name of ['synthetic ofac','HISTORICAL n']) {
      assert.deepEqual((await (await get({chain,name})).json()).rows.map(row=>row.address),[address]);
    }
    assert.deepEqual((await (await get({chain,name:'unrelated'})).json()).rows,[]);
    assert.deepEqual((await (await get({chain,source:'personal',name:'NAL NO'})).json()).rows.map(row=>row.address),[address]);
    assert.deepEqual((await (await get({chain,source:'personal',name:'internal'},'bob')).json()).rows,[]);

    assert.equal(card.personal.updated_at, stamp);
    assert.equal(card.personal.id, id);
    assert.equal(app.entityLinks.ofacRecordUrl(uid), `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${uid}`);
    assert.equal(app.entityLinks.personalSourceUrl(card.personal.source), 'https://example.test/evidence');
    assert.equal((await (await get({ address }, 'bob')).json()).rows[0].personal, undefined);
    assert.equal((await (await get({ chain, source:'personal' }, 'bob')).json()).rows.length, 0);
    assert.equal((await (await get({ chain, source:'personal' })).json()).rows[0].address, address);
    assert.equal((await (await get({ chain, source:'ofac' })).json()).rows[0].ofac.uid, uid);
  }
  assert.equal((await get({ address:'invalid' })).status, 400);
  assert.equal((await get({ address:tron }, '')).status, 401);
  assert.equal(app.entityLinks.personalSourceUrl('javascript:alert(1)'), undefined);
  assert.equal(app.entityLinks.personalSourceUrl('https://user:pass@example.test/'), undefined);
});


test('service disclosures retain network, provenance and historical role in both search and exact address lookup', async () => {
  const app = loadApp(mockDatabase());
  const get = params => app.entities.GET(new Request('https://wallet.example/api/entities?' + new URLSearchParams(params), {headers:{authorization:'alice'}}));
  for (const [chain, size] of [['tron',2],['bitcoin',3]]) {
    const {rows,more} = await (await get({chain,source:'services',name:'FiNeX'})).json();
    assert.equal(rows.length,size);
    assert.equal(more,false);
    for (const item of rows) {
      assert.equal(item.chain,chain);
      assert.equal(item.disclosure.sourceDate,'2022-12-12');
      assert.match(item.disclosure.sourceUrl,/wallets\.txt#L[0-9]+$/);
      assert.ok(['hot','cold'].includes(item.disclosure.role));
      const [detail] = (await (await get({address:item.address})).json()).rows;
      assert.deepEqual(detail.disclosure,item.disclosure);
      assert.equal(detail.ofac,undefined);
      assert.equal(detail.personal,undefined);
    }
    assert.deepEqual((await (await get({chain,source:'services',name:'binance'})).json()).rows,[]);
  }
});

test('case risk preview uses saved OFAC evidence on TRON and BTC without changing the report', () => {
  const { caseRiskExposure, previewCaseRisk, DEFAULT_RISK_PROFILE } = loadApp(mockDatabase());
  for (const chain of ['tron', 'bitcoin']) {
    const asset = chain === 'tron' ? 'USDT' : 'BTC';
    const flag = (code, address, uid) => ({ code, severity: 'high', evidence: [{kind: 'ofac', address, uid}] });
    const makeReport = (address, flags) => ({ chain, address, score: 90, flags, facts: { historyStatus: 'checked' } });
    const direct = makeReport('root', [flag('OFAC_COUNTERPARTY', 'listed', 10), {code:'SERVICE_MATCH',severity:'info'}]);
    direct.evidence = [{txId:'direct-hash', asset, amount:2, from:['listed'], to:['root'],
      attribution:chain === 'tron' ? 'direct' : 'utxo',
      transfers:chain === 'bitcoin' ? [{from:'listed',to:'root',amount:2}] : undefined}];
    const indirect = makeReport('root', [{code:'SERVICE_MATCH',severity:'info'}]);
    indirect.score = 0;
    const listed = makeReport('listed', [flag('OFAC_SDN_MATCH', 'listed', 20)]);
    const document = {
      addresses: ['root','listed'].map(address => ({address, chain})),
      deepChecks: [direct, indirect, listed],
      paths: [{chain, hops:[{from:'root',to:'middle',timestamp:100,txId:'first'},
        {from:'middle',to:'listed',timestamp:200,txId:'second'}]}],
    };
    const initial = JSON.stringify(document);
    const directExposure = caseRiskExposure(document, direct);
    assert.deepEqual(directExposure.map(({kind,txIds}) => [kind, txIds]), [['direct', ['direct-hash']]]);
    const custom = {...DEFAULT_RISK_PROFILE, ofacWeight: 80, direct: 0.75, intermediary: 0.25};
    assert.equal(previewCaseRisk(direct, directExposure, custom).score, 60);
    const exposure = caseRiskExposure(document, indirect);
    assert.deepEqual(exposure.map(({kind,txIds}) => [kind, txIds]), [['intermediary', ['first','second']]]);
    const result = previewCaseRisk(indirect, exposure, custom);
    assert.equal(result.score, 20);
    assert.equal(result.level, 'low');
    assert.equal(previewCaseRisk(indirect, exposure, {...custom, medium: 20, high: 50}).level, 'medium');
    assert.equal(previewCaseRisk(indirect, exposure, {...custom, direct: 0.1}), null);
    assert.equal(previewCaseRisk(indirect, exposure, {...custom, high: NaN}), null);
    assert.equal(previewCaseRisk(direct, [], custom).score, 90);
    assert.deepEqual(caseRiskExposure({...document,paths:[{...document.paths[0],chain:chain === 'tron' ? 'bitcoin' : 'tron'}]}, indirect), []);
    assert.deepEqual(caseRiskExposure({...document,deepChecks:[...document.deepChecks, makeReport('listed', [])]}, indirect), []);
    assert.equal(JSON.stringify(document), initial);
  }
});

test('Travel Rule demo preserves status history for both chains across reopening', () => {
  const { travelDemo: demo } = loadApp(mockDatabase());
  const legacy = demo.initialDemoState();
  legacy.history = Object.fromEntries(demo.demoTransferIds.map(id => [id, [{ status: 'mismatch', at: '2026-12-04T09:00:00.000Z' }]]));
  let state = demo.readDemoState(JSON.stringify(legacy));
  for (const id of demo.demoTransferIds) {
    const oldDeadline = demo.demoTransferProgress(state, id).dueAt;
    state = demo.applyDemoReply(state, id, 'self_hosted');
    assert.equal(demo.demoTransferProgress(state, id).status, 'wallet_review');
    assert.equal(demo.demoTransferProgress(state, id).dueAt, oldDeadline);
    state = demo.applyDemoReply(state, id, 'matching');
    assert.equal(demo.applyDemoReply(state, id, 'matching'), state);
  }
  const restored = demo.readDemoState(JSON.stringify(state));
  for (const id of demo.demoTransferIds) {
    assert.deepEqual(demo.transferHistory(restored, id).map(event => event.status), ['pending', 'mismatch', 'wallet_review', 'matched']);
  }
  assert.equal(restored.wallets.length, 2);
  assert.deepEqual(demo.readDemoState('{broken'), demo.initialDemoState());
});

test('Travel Rule TRON and BTC compare exact quantities and isolate expiry and simulated wallet verification', () => {
  const { travelDemo: demo } = loadApp(mockDatabase());
  for (const id of demo.demoTransferIds) {
    const transfer = demo.demoTransfers[id];
    const expected = demo.demoRequisites(id);
    assert.ok(demo.compareDemoRequisites(expected, demo.demoReply(id, 'matching')).every(row => row.matches));
    const differences = demo.compareDemoRequisites(expected, demo.demoReply(id, 'mismatch')).filter(row => !row.matches);
    assert.deepEqual(differences.map(row => row.field), ['amount', 'recipientReference']);
    assert.equal(differences[0].received, transfer.chain === 'tron' ? '250.000001' : '0.01500001');
    let state = demo.initialDemoState();
    state = demo.advanceDemoClock(state, id, 'hour');
    assert.equal(demo.demoTransferProgress(state, id).at, Date.parse(transfer.createdAt) + 3_600_000);
    state = demo.applyDemoReply(state, id, 'mismatch');
    assert.equal(demo.demoTransferProgress(state, id).status, 'mismatch');
    assert.equal(demo.applyDemoReply(state, id, 'mismatch'), state);
    state = demo.advanceDemoClock(state, id, 'deadline');
    assert.equal(demo.transferHistory(state, id).at(-1).at, transfer.dueAt);
    assert.equal(demo.advanceDemoClock(state, id, 'deadline'), state);
    assert.equal(demo.applyDemoReply(state, id, 'matching'), state);
    state = demo.restartDemoTransfer(state, id);
    assert.equal(demo.demoTransferProgress(state, id).replyMode, undefined);
    state = demo.applyDemoReply(state, id, 'self_hosted');
    assert.equal(demo.demoTransferProgress(state, id).status, 'wallet_review');
    state = demo.setDemoWalletVerification(state, transfer.sender.reference, true, transfer.dueAt);
    assert.equal(demo.demoTransferProgress(state, id).status, 'wallet_review');
    state.wallets.push({ reference: transfer.recipient.reference, at: transfer.dueAt, confirmed: false });
    state = demo.setDemoWalletVerification(state, transfer.recipient.reference, true, transfer.dueAt);
    assert.equal(demo.demoTransferProgress(state, id).status, 'matched');
    assert.equal(demo.advanceDemoClock(state, id, 'deadline'), state);
    const restored = demo.readDemoState(JSON.stringify(state));
    assert.deepEqual(demo.transferHistory(restored, id).map(event => event.status), ['pending', 'mismatch', 'expired', 'pending', 'wallet_review', 'matched']);
    const other = demo.demoTransferIds.find(candidate => candidate !== id);
    assert.equal(demo.demoTransferProgress(restored, other).status, 'pending');
  }
});

test('Travel Rule makes exactly one owned demo case per transfer on TRON and BTC', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const open = (transferId, owner = 'alice', extra = {}) => app.travelCase.POST(new Request('https://wallet.example/api/travel-rule/case', {
    method: 'POST',
    headers: owner ? { authorization: owner } : {},
    body: JSON.stringify({ transferId, lang: 'ru', ...extra }),
  }));
  for (const id of app.travelDemo.demoTransferIds) {
    const fixture = app.travelDemo.demoTransfers[id];
    const first = await open(id);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('Cache-Control'), 'private, no-store');
    const {id: caseId} = await first.json();
    assert.equal((await (await open(id)).json()).id, caseId);
    const [saved] = db.versions.filter(version => version.case_id === caseId);
    assert.equal(saved.document.travelRuleDemo.transferId, id);
    assert.match(saved.document.notes, /Все сведения синтетические/);
    assert.equal(saved.document.addresses.length, 2);
    assert.equal(saved.document.snapshots.length, 0);
    for (const wallet of saved.document.addresses) {
      assert.deepEqual(await app.validateAddress(wallet.address), {ok:true, chain:fixture.chain, address:wallet.address});
    }
    const edits = { baseVersion: 1, title: 'Reviewed demo', notes: 'Analyst note',
      addresses: saved.document.addresses.map(wallet => wallet.address), positions: {} };
    assert.equal((await send(app.detail.PUT, { caseId, method: 'PUT', body: edits })).status, 200);
    assert.equal((await (await open(id, 'alice', { lang: 'en' })).json()).id, caseId);
    const latest = await (await send(app.detail.GET, { caseId })).json();
    assert.equal(latest.version, 2);
    assert.equal(latest.document.notes, edits.notes);
    assert.equal(latest.document.travelRuleDemo.transferId, id);
    assert.equal((await send(app.detail.GET, { caseId, owner: 'bob' })).status, 404);
    const other = await (await open(id, 'bob')).json();
    assert.notEqual(other.id, caseId);
  }
  assert.equal(db.versions.length, 6);
  assert.equal((await open('unknown')).status, 400);
  assert.equal((await open('DEMO-BTC-01', 'alice', { address: btc })).status, 400);
  assert.equal((await open('DEMO-TRON-01', '')).status, 401);
});


test('saved risk reports find both networks, match direction on the same hash and return the unchanged owner snapshot', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  const lookup = (params, owner = 'alice') => app.riskReports.GET(new Request(
    `https://wallet.example/api/risk-reports?${new URLSearchParams(params)}`,
    { headers: owner ? { authorization: owner } : {} },
  ));
  for (const [chain, address, reportId] of [['tron', tron, id], ['bitcoin', btc, checkId]]) {
    const evidence = [
      { txId:'a'.repeat(64), direction:'incoming' },
      { txId:'b'.repeat(64), direction:'outgoing' },
      { txId:'c'.repeat(64), direction:'self' },
    ];
    const report = { address, chain, evidence, score: 43, generatedAt: stamp };
    db.reports.push({ id:reportId, owner_id:'alice', chain, address, generated_at:stamp, digest:'stored', report });
    const response = await lookup({ kind:'address', chain, q:address, direction:'incoming' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual((await response.json()).reports.map(row => row.id), [reportId]);
    const search = { kind:'transaction', chain, q:'A'.repeat(64), direction:'incoming' };
    assert.equal((await (await lookup(search)).json()).reports.length, 1);
    assert.equal((await (await lookup({...search, direction:'outgoing'})).json()).reports.length, 0);
    assert.equal((await (await lookup({...search, q:'C'.repeat(64), direction:'all'})).json()).reports.length, 1);
    assert.equal((await (await lookup(search,'bob')).json()).reports.length, 0);
    const opened = await (await lookup({id:reportId})).json();
    assert.deepEqual(opened.snapshot.report, report);
    assert.equal(opened.snapshot.digest, 'stored');
    assert.deepEqual(app.savedRisk.savedTransactions(opened.snapshot.report, 'incoming', 'A'.repeat(64)), [evidence[0]]);
    assert.equal((await lookup({id:reportId}, 'bob')).status, 404);
    assert.equal((await lookup({id:reportId}, '')).status, 401);
  }
  assert.equal((await lookup({kind:'address',chain:'bitcoin',q:tron})).status, 400);
  assert.deepEqual(historyCalls, []);
});


test('sources of funds use only saved incoming evidence and keep ambiguous BTC separate', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  const hash = 'd'.repeat(64);
  const peer = 'saved-sender';
  const time = Date.parse(stamp);
  const fetchFunds = async (reportId, report) => {
    db.reports.push({ id: reportId, owner_id: 'alice', chain: report.chain, address: report.address, digest: 'stored', report });
    const response = await app.riskReports.GET(new Request(
      `https://wallet.example/api/risk-reports?id=${reportId}`,
      { headers: { authorization: 'alice' } },
    ));
    assert.equal(response.status, 200);
    const { snapshot } = await response.json();
    assert.deepEqual(snapshot.report, report);
    assert.equal(snapshot.digest, 'stored');
    return app.fundSources.savedFundSources(snapshot.report);
  };
  const usdt = { txId: hash, timestamp: time, direction: 'incoming', asset: 'USDT', from: [peer], to: [tron],
    attribution: 'direct', eventIndex: 0, amount: 12, amountUnits: '12000001' };
  const tr = await fetchFunds(id, { chain: 'tron', address: tron, score: 43,
    flags: [{ code: 'OFAC_COUNTERPARTY', evidence: [{ kind: 'ofac', address: peer, uid: 1 }] }],
    counterparties: [{ address: peer, serviceLabels: ['Example service'] }],
    evidence: [usdt, usdt, { ...usdt, eventIndex: 1, amount: 1, amountUnits: '1000000' },
      { txId: 'c'.repeat(64), timestamp: time, direction: 'incoming', asset: 'USDT', from: ['unlabelled'], to: [tron], amount: 7, attribution: 'direct' },
      { ...usdt, txId: 'e'.repeat(64), direction: 'outgoing' }, { ...usdt, from: [tron], direction: 'self' },
    ],
  });
  assert.equal(tr.total, 20000001n);
  assert.deepEqual(tr.groups.map(({ kind, units }) => [kind, units]), [['ofac', 13000001n], ['unlabelled', 7000000n]]);
  assert.deepEqual([...tr.groups[0].rows[0].transactions], [[hash, { units: 13000001n, timestamp: time }]]);

  const incoming = { txId: hash, direction: 'incoming', asset: 'BTC', amount: 0.001,
    from: [peer], to: [btc, 'change'], attribution: 'utxo', transfers: [{ from: peer, to: btc, amount: 0.001 }] };
  const bt = await fetchFunds(checkId, { chain: 'bitcoin', address: btc,
    flags: [], counterparties: [{ address: peer, serviceLabels: ['Example service'] }],
    evidence: [incoming, incoming, { ...incoming, txId: 'e'.repeat(64), from: [peer, 'other-input'] },
      { ...incoming, txId: 'f'.repeat(64), transfers: [] }, { ...incoming, txId: 'a'.repeat(64), direction: 'outgoing' }],
  });
  assert.equal(bt.total, 300000n);
  assert.deepEqual(bt.groups.map(({ kind, units }) => [kind, units]), [['unattributed', 200000n], ['service', 100000n]]);
  assert.equal(bt.groups[0].rows[0].address, null);
  assert.equal(bt.groups[1].rows[0].address, peer);
  assert.deepEqual(app.fundSources.savedFundSources({ chain: 'bitcoin', address: btc }).groups, []);
  assert.deepEqual(historyCalls, []);
});

test('case workspace lays out incoming and outgoing transfers around the root and keeps saved node positions', () => {
  const app = loadApp(mockDatabase());
  const root = 'root';
  const inbound = 'inbound';
  const sinks = Array.from({ length: 20 }, (_, index) => `sink-${index}`);
  const graph = {
    nodes: [root, inbound, ...sinks].map(id => ({ id, type: id === root ? 'address' : 'wallet', x: 0, y: 0 })),
    edges: [
      { source: inbound, target: root, kind: 'transfer' },
      ...sinks.map(target => ({ source: root, target, kind: 'transfer' })),
      { source: sinks[0], target: root, kind: 'transfer' },
    ],
    width: 1000, height: 620,
  };
  const custom = { x: 425, y: 275 };
  const layout = app.layoutCaseGraph(graph, { [root]: custom });
  const map = Object.fromEntries(layout.nodes.map(node => [node.id, node]));
  assert.deepEqual({ x: map[root].x, y: map[root].y }, custom);
  assert.ok(map[inbound].x < map[root].x && sinks.every(id => map[id].x > map[root].x));
  assert.ok(new Set(sinks.map(id => map[id].x)).size > 1);
  assert.equal(new Set(layout.nodes.map(({x,y}) => `${x}:${y}`)).size, layout.nodes.length);
  assert.equal(layout.edges, graph.edges);
});

test('first graph version saves draft wallet positions and attaches the saved report without fetching history', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  const positions = { [`a:${tron}`]: { x: 410, y: 272 }, [`a:${btc}`]: { x: 760, y: 190 }, 'a:absent': { x: 11, y: 22 } };
  const body = { id, title: 'Draft graph', addresses: [tron, btc], graph: { positions, snapshotIds: [checkId] } };
  const create = (body, owner) => send(app.collection.POST, { method: 'POST', body, owner });
  assert.equal((await create({ ...body, title: '' })).status, 400);
  assert.equal((await create({ ...body, addresses: [btc] })).status, 400);
  assert.equal((await create({ ...body, graph: { positions, snapshotIds: [id] } })).status, 404);
  assert.equal(db.versions.length, 0);
  assert.equal((await create(body)).status, 201);
  assert.equal((await create(body)).status, 201);
  assert.equal(db.versions.length, 1);

  const { document, version } = await (await send(app.detail.GET)).json();
  assert.equal(version, 1);
  assert.deepEqual(document.positions, { [`a:${tron}`]: positions[`a:${tron}`], [`a:${btc}`]: positions[`a:${btc}`] });
  assert.deepEqual(document.addresses.map(({ address }) => address), [tron, btc]);
  assert.equal(document.snapshots[0].id, checkId);
  assert.ok(app.buildCaseGraph(document).edges.length > 0);
  assert.deepEqual(historyCalls, []);
});

test('an existing case can save newly loaded graph evidence without rechecking or changing its earlier version', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  assert.equal((await send(app.collection.POST, { method: 'POST', body: { id, title: 'Existing' } })).status, 201);
  const edit = { baseVersion: 1, title: 'Existing', notes: '', addresses: [tron, btc],
    positions: { [`a:${btc}`]: { x: 420, y: 200 } }, snapshotIds: [checkId] };
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...edit, addresses: [btc] } })).status, 400);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: edit, owner: 'bob' })).status, 404);
  const response = await send(app.detail.PUT, { method: 'PUT', body: edit });
  assert.equal(response.status, 200);
  const view = await response.json();
  assert.equal(view.version, 2);
  assert.equal(view.document.snapshots[0].id, checkId);
  assert.deepEqual(view.document.positions, edit.positions);
  const previous = await (await send(app.detail.GET, { version: 1 })).json();
  assert.deepEqual(previous.document.snapshots, []);
  assert.deepEqual(historyCalls, []);
});

test('case connection colors belong to a directed transfer and reopen, merge and clear without changing the snapshot', async () => {
  for (const [chain, address, peer, asset] of [['tron', tron, party, 'USDT'], ['bitcoin', btc, '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 'BTC']]) {
    const key = [asset, 'a:' + address, 'a:' + peer].join('|');
    const reverse = [asset, 'a:' + peer, 'a:' + address].join('|');
    const missing = [asset, 'a:' + peer, 'a:' + peer].join('|');
    const evidence = [[address,peer], [peer,address]].map(([from,to],i) => ({txId: String(i).repeat(64), asset, amount: 1,
      timestamp: Date.parse(stamp), from: [from], to: [to], attribution: asset === 'BTC' ? 'utxo' : 'direct', transfers: [{from,to,amount:1}]}));
    const report = { id:checkId, address, chain, generatedAt:stamp, level:'low', flags:[], evidence,
      counterparties:[{address:peer, inUsdt:1, outUsdt:1, btcIn:1, btcOut:1, flags:[]}] };
    const calls = [];
    const app = loadApp(mockDatabase(), {historyCalls:calls, checkReports:{[checkId]:report}});
    const base = {title:'Connection marks', notes:'', addresses:[address], positions:{}};
    const create = await send(app.collection.POST, {method:'POST', body:{...base,id,graph:{positions:{},snapshotIds:[checkId]}}});
    assert.equal(create.status,201);
    const change = (baseVersion, connectionColors, owner) => send(app.detail.PUT,{method:'PUT',owner,body:{...base,baseVersion,connectionColors}});
    assert.equal((await change(1,{[key]:'red'})).status,400);
    assert.equal((await change(1,{[key]:'#AD94FF'},'bob')).status,404);
    const edited = await (await change(1,{[key]:'#AD94FF',[missing]:'#ffffff'})).json();
    const first = (await (await send(app.detail.GET,{version:1})).json()).document;
    assert.deepEqual(edited.document.connectionColors,{[key]:'#ad94ff'});
    assert.deepEqual(edited.document.snapshots,first.snapshots);
    assert.equal(first.connectionColors,undefined);
    const merge = app.draftMerge.mergeCaseDraft(first, edited.document, {...first,connectionColors:{[reverse]:'#86db84'}}, {});
    assert.equal(merge.conflicts.length,0);
    assert.deepEqual(merge.document.connectionColors,{[key]:'#ad94ff',[reverse]:'#86db84'});
    const conflicts = app.draftMerge.mergeCaseDraft(first,edited.document,{...first,connectionColors:{[key]:'#62d6c2'}}, {});
    assert.equal(conflicts.conflicts[0].field,'connectionColor');
    const removed = app.draftMerge.mergeCaseDraft(first,edited.document,{...first,snapshots:[]}, {});
    assert.equal(removed.conflicts[0].field,'missingConnection');
    const changes = app.versionChanges.compareCaseVersions(first,edited.document,'en');
    assert.deepEqual(changes.map(change=>change.group),['connectionColor']);
    const cleared = app.draftMerge.mergeCaseDraft(edited.document, {...edited.document,connectionColors:{}}, {...edited.document,notes:'remote note'}, {});
    assert.deepEqual(cleared.document.connectionColors,{});
    assert.equal(cleared.document.notes,'remote note');
    assert.deepEqual((await (await change(2,undefined)).json()).document.connectionColors,edited.document.connectionColors);
    assert.equal((await (await change(3,{})).json()).document.connectionColors,undefined);
    assert.deepEqual((await (await send(app.detail.GET,{version:2})).json()).document.connectionColors,{[key]:'#ad94ff'});
    assert.deepEqual(calls,[]);
  }
});

test('case node labels, notes, pins and hidden state reopen for both networks without removing evidence', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  const tronNode = `a:${tron}`;
  const btcNode = `a:${btc}`;
  const note = 'Review supporting transfers';
  const base = { title: 'Annotated case', notes: '', addresses: [tron, btc], positions: { [tronNode]: { x: 125, y: 170 } } };
  const graph = { positions: base.positions, snapshotIds: [checkId],
    nodeViews: { [tronNode]: { label: ' TRON treasury ', note, pinned: true }, [btcNode]: { label: 'BTC custody', hidden: true, note: 'BTC source' }, 'a:unrelated': { label: 'Prune me' } } };
  assert.equal((await send(app.collection.POST, { method: 'POST', body: { id, ...base, graph } })).status, 201);
  const reopened = loadApp(db);
  const first = await (await send(reopened.detail.GET)).json();
  assert.deepEqual(first.document.nodeViews, { [tronNode]: { label: 'TRON treasury', note, pinned: true },
    [btcNode]: { label: 'BTC custody', note: 'BTC source', hidden: true } });
  assert.deepEqual(first.document.positions[tronNode], base.positions[tronNode]);
  assert.ok(reopened.buildCaseGraph(first.document).nodes.some(node => node.id === btcNode));
  assert.ok(reopened.buildCaseGraph(first.document).edges[0].transactions.length);
  const changed = await send(reopened.detail.PUT, { method: 'PUT', body: {
    ...base, baseVersion: 1, nodeViews: { [btcNode]: { label: '', pinned: true, hidden: false }, [tronNode]: { label: 'Updated label', hidden: false, note: '  changed  ' } },
  } });
  assert.equal(changed.status, 200);
  const latest = await changed.json();
  assert.deepEqual(latest.document.nodeViews[tronNode], { label: 'Updated label', note: 'changed' });
  assert.deepEqual(latest.document.nodeViews[btcNode], { pinned: true });
  assert.ok(Number.isFinite(latest.document.positions[btcNode].x));
  assert.deepEqual((await (await send(reopened.detail.GET, { version: 1 })).json()).document.nodeViews, first.document.nodeViews);
  assert.equal((await send(reopened.detail.PUT, { method: 'PUT', owner: 'bob', body: { ...base, baseVersion: 2 } })).status, 404);
  assert.deepEqual(historyCalls, []);
});

test('remembered views are validated and versioned while dossier evidence and legacy case updates are preserved', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const renderer = await import('@react-pdf/renderer');
  const app = loadApp(db, { historyCalls, renderer });
  const { captureCaseGraphView, captureGraphCamera, restoreGraphCamera, activeViewFilter, caseGraphViewsEqual } = app.graphView;
  const camera = captureGraphCamera({ x: 470, y: 92 }, 0.8, 800, 400);
  assert.deepEqual(restoreGraphCamera(camera, 320, 420), { zoom: 0.8, pan: { x: 230, y: 102 } });
  const point = Date.parse('2026-12-01T00:00:00Z');
  const filter = { asset: 'BTC', minimum: 11n, from: point, until: point + 86400000 };
  const firstView = captureCaseGraphView(camera, 'out', true, filter, new Set([`a:${btc}`]));
  assert.equal(firstView.labels, undefined);
  assert.equal(firstView.hiddenConnections, undefined);
  assert.equal(firstView.transfer.minimum, '0.00000011');
  assert.deepEqual(activeViewFilter(firstView), filter);
  const distantOverview = {...firstView, zoom:0.0001};
  assert.deepEqual(app.graphView.caseGraphView.parse(distantOverview), distantOverview);
  assert.equal(app.graphView.caseGraphView.safeParse({...firstView, zoom:0}).success,false);
  assert.equal(caseGraphViewsEqual(firstView, { ...firstView, center: { y: camera.center.y, x: camera.center.x } }), true);
  const base = { title: 'Remembered analysis', notes: '', addresses: [tron, btc], positions: {} };
  const create = view => send(app.collection.POST, { method: 'POST', body: { ...base, id,
    graph: { positions: {}, snapshotIds: [checkId], graphView: view } } });
  assert.equal((await create({ ...firstView, zoom: 100 })).status, 400);
  assert.equal((await create({ ...firstView, transfer: { ...firstView.transfer, through: '2026-11-30' } })).status, 400);
  assert.equal((await create({ ...firstView, labels:{ names:'other', scores:true, amounts:'hide' } })).status,400);
  const key = `USDT|a:${tron}|a:${party}`;
  assert.equal((await create({...firstView, hiddenConnections:[key,key]})).status,400);
  assert.equal((await create({...firstView, hiddenConnections:['invalid']})).status,400);
  assert.equal((await create(firstView)).status, 201);
  const secondView = captureCaseGraphView({ center: { x: 245, y: -15 }, zoom: camera.zoom },
    'out', false, filter, new Set([`a:${btc}`]), undefined, true, { names:'full', scores:false, networks:false, activity:false, monitoring:false, balances:false, categories:false, categoryIcons:false, amounts:'show' }, new Set([key]));
  // An explicit full graph is distinct from the ranked view in older versions.
  secondView.flowPreview = false;
  assert.equal(caseGraphViewsEqual(firstView, { ...firstView, flowPreview: false }), false);
  assert.equal(caseGraphViewsEqual({ ...firstView, flowPreview: true }, { ...firstView, flowPreview: false }), false);
  assert.deepEqual(secondView.hiddenConnections, [key]);
  assert.deepEqual(secondView.labels, {names:'full', scores:false, networks:false, activity:false, monitoring:false, balances:false, categories:false, categoryIcons:false, amounts:'show'});
  assert.equal(secondView.individualTransfers, true);
  assert.equal(firstView.individualTransfers, undefined);
  const edit = (version, view, owner) => send(app.detail.PUT, { method: 'PUT', owner, body: { ...base, baseVersion: version, graphView: view } });
  assert.equal((await edit(1, secondView, 'bob')).status, 404);
  assert.equal((await edit(1, secondView)).status, 200);
  assert.equal((await edit(2, undefined)).status, 200);
  assert.deepEqual((await (await send(app.detail.GET)).json()).document.graphView, secondView);
  assert.equal((await edit(3, null)).status, 200);
  assert.equal((await (await send(app.detail.GET)).json()).document.graphView, undefined);
  const old = await (await send(app.detail.GET, { version: 1 })).json();
  assert.deepEqual(old.document.graphView, firstView);
  const dossier = await (await app.dossier.GET(new Request(`https://wallet.example/api/cases/${id}/dossier?version=1&format=json`,
    { headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) })).json();
  assert.deepEqual(dossier.graphView, firstView);
  assert.ok(dossier.graph.edges.some(edge => edge.transactions?.length));
  assert.equal((await app.graphImport.parseGraphImport(JSON.stringify(dossier))).document.graphView.transfer.minimum, '0.00000011');
  const local = { ...old.document, graphView: null };
  const saved = { ...old.document, graphView: secondView };
  const merge = app.draftMerge.mergeCaseDraft(old.document, local, saved, { graphView: 'local' });
  assert.equal(merge.conflicts[0].field, 'graphView');
  assert.equal(merge.document.graphView, null);
  assert.deepEqual(historyCalls, []);
});

test('free graph annotations are validated, versioned, exported and imported independently of wallet evidence', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const renderer = await import('@react-pdf/renderer');
  const app = loadApp(db, { historyCalls, renderer });
  const first = { id: checkId, text: 'Start of the path', x: -58, y: 36 };
  const second = { id, text: '=Search on BTC next', x: 212, y: 230,
    transfer: { asset: 'BTC', from: btc, to: '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', txId: '4'.repeat(64) } };
  const base = { title: 'Annotation check', notes: '', addresses: [tron, btc], positions: {} };
  const create = annotations => send(app.collection.POST, { method: 'POST', body: { ...base, id,
    graph: { positions: {}, snapshotIds: [], annotations } } });
  assert.equal((await create([first, first])).status, 400);
  assert.equal((await create([{ ...second, transfer: { ...second.transfer, txId: 'invalid' } }])).status, 400);
  assert.equal((await create([{ ...first, x: -20_001 }])).status, 400);
  assert.equal((await create([{ ...first, text: ' '.repeat(4) }])).status, 400);
  assert.equal((await create([first, second])).status, 201);
  const edit = (baseVersion, annotations, owner) => send(app.detail.PUT,
    { method: 'PUT', owner, body: { ...base, baseVersion, annotations } });
  assert.equal((await edit(1, [], 'bob')).status, 404);
  const old = await (await send(app.detail.GET, { version: 1 })).json();
  assert.deepEqual(old.document.annotations, [first, second]);
  assert.equal(app.buildCaseGraph(old.document).nodes.length, 2);
  const moved = { ...first, x: 594, text: 'Path verified' };
  assert.equal((await edit(1, [moved])).status, 200);
  assert.equal((await edit(2, undefined)).status, 200);
  assert.deepEqual((await (await send(app.detail.GET)).json()).document.annotations, [moved]);
  assert.equal((await edit(3, [])).status, 200);
  assert.equal((await (await send(app.detail.GET)).json()).document.annotations, undefined);
  const exportVersion = format => app.dossier.GET(new Request(`https://wallet.example/api/cases/${id}/dossier?version=1&format=${format}`,
    { headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  const dossier = await (await exportVersion('json')).json();
  assert.deepEqual(dossier.annotations, [first, second]);
  assert.ok(dossier.graph.nodes.every(node => node.id.startsWith('a:')));
  const csv = await (await exportVersion('csv')).text();
  assert.match(csv, /graph_annotation/);
  assert.match(csv, /'=Search on BTC next/);
  assert.ok(csv.split('\n').some(row => row.includes('graph_annotation') && row.includes(second.transfer.txId) && row.includes(second.transfer.to)));
  assert.deepEqual((await app.graphImport.parseGraphImport(JSON.stringify(dossier))).document.annotations, [first, second]);
  assert.deepEqual(historyCalls, []);
});

test('analyst hypotheses survive case versions and exports without creating transaction evidence', async () => {
  for (const [from, to] of [[tron, party], [btc, '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy']]) {
    const historyCalls = [];
    const app = loadApp(mockDatabase(), { historyCalls, renderer: await import('@react-pdf/renderer') });
    const note = { id: checkId, text: 'Check this link', x: 20, y: 30, hypothesis: { from, to } };
    const base = { title: 'Hypothesis', notes: '', addresses: [from, to], positions: {} };
    const create = annotation => send(app.collection.POST, { method: 'POST', body: { ...base, id,
      graph: { positions: {}, snapshotIds: [], annotations: [annotation] } } });
    for (const target of [from, from === tron ? btc : tron, 'invalid']) {
      assert.equal((await create({ ...note, hypothesis: { from, to: target } })).status, 400);
    }
    assert.equal((await create({ ...note, transfer: { asset: 'BTC', from, to, txId: '1'.repeat(64) } })).status, 400);
    assert.equal((await create(note)).status, 201);
    const view = await (await send(app.detail.GET, { version: 1 })).json();
    assert.deepEqual(view.document.annotations, [note]);
    assert.equal(app.buildCaseGraph(view.document).edges.length, 0);
    const exported = format => app.dossier.GET(new Request(`https://wallet.example/api/cases/${id}/dossier?version=1&format=${format}`,
      { headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
    const packet = await (await exported('json')).json();
    assert.deepEqual((await app.graphImport.parseGraphImport(JSON.stringify(packet))).document.annotations, [note]);
    const csv = await (await exported('csv')).text();
    assert.ok(csv.split('\n').some(row => row.includes('graph_hypothesis') && row.includes(from) && row.includes(to)));
    assert.doesNotMatch(csv, /graph_edge|graph_transfer/);
    assert.deepEqual(historyCalls, []);
  }
});

test('printed case graph fits distant coordinates and distinguishes forward, reverse and missing hypotheses', async () => {
  const renderer = await import('@react-pdf/renderer');
  const { graphSvg } = loadApp(mockDatabase(), { renderer });
  const notes = [{ id, text: 'Verify', x: 100, y: 30, hypothesis: { from: tron, to: party } }];
  function draw(offset, annotations, addressList = [tron, party]) {
    const nodes = addressList.map((address, i) => ({ id: 'a:' + address, type: 'address', label: 'Node ' + i, risk: 'none', address,
      x: offset + 300 * i, y: -offset }));
    const elements = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || !node.props) return;
      if (typeof node.type === 'function') return visit(node.type(node.props));
      elements.push(node);
      visit(node.props.children);
    }
    visit(graphSvg({ graph: { nodes, edges: [], width: 10000, height: 10000 }, maxHeight: 620,
      annotations: annotations.map(note => ({ ...note, x: note.x + offset, y: note.y - offset })) }));
    return { curves: elements.filter(el => el.type === renderer.Path && el.props.strokeDasharray).map(el => el.props.d),
      centers: elements.filter(el => el.type === renderer.Circle && el.props.r === 11).map(el => el.props.cx) };
  }
  const drawing = draw(0, notes);
  assert.equal(drawing.curves.length, 1);
  assert.ok(drawing.centers[1] - drawing.centers[0] > 400);
  assert.deepEqual(draw(-15000, notes), drawing);
  assert.deepEqual(draw(15000, notes), drawing);
  const backward = draw(0, [{ ...notes[0], hypothesis: { from: party, to: tron } }]);
  assert.notDeepEqual(backward.curves, drawing.curves);
  assert.deepEqual(draw(0, [notes[0], { ...notes[0], id: checkId }]).curves, drawing.curves);
  assert.equal(draw(0, notes, [tron]).curves.length, 0);
  assert.equal(draw(0, []).curves.length, 0);
});

test('annotation text and movement reconcile independently, while deletion of a moved annotation requires a choice', () => {
  const { mergeCaseDraft } = loadApp(mockDatabase()).draftMerge;
  const note = { id, text: 'Initial note', x: 10, y: 20, transfer: { asset: 'USDT', from: tron, to: party, txId: '5'.repeat(64) } };
  const base = { title: 'Case', notes: '', addresses: [], snapshots: [], positions: {}, annotations: [note] };
  const edited = { ...base, annotations: [{ ...note, text: 'Review note' }] };
  const moved = { ...base, annotations: [{ ...note, x: 75 }] };
  const merge = mergeCaseDraft(base, edited, moved, {});
  assert.deepEqual(merge.conflicts, []);
  assert.deepEqual(merge.document.annotations, [{ ...note, text: 'Review note', x: 75 }]);
  const discard = mergeCaseDraft(base, { ...base, annotations: [] }, moved, { [`annotation:${id}`]: 'local' });
  assert.equal(discard.conflicts[0].field, 'annotation');
  assert.deepEqual(discard.document.annotations, []);
});

test('saved path highlights only exact direction, asset and transaction for TRON and BTC', () => {
  const { pathElements } = loadApp(mockDatabase());
  const hash = 'b'.repeat(64);
  for (const [chain, asset, from, to] of [['tron', 'USDT', tron, party], ['bitcoin', 'BTC', btc, '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy']]) {
    const edge = { kind: 'transfer', source: `a:${from}`, target: `a:${to}`, asset, transactions: [{ txId: hash }] };
    const graph = { edges: [{ ...edge, id: 'saved' }, { ...edge, id: 'wrongHash', transactions: [{ txId: 'c'.repeat(64) }] },
      { ...edge, id: 'reverse', source: edge.target, target: edge.source }, { ...edge, id: 'wrongAsset', asset: asset === 'BTC' ? 'USDT' : 'BTC' }] };
    const result = pathElements(graph, { chain, hops: [{ from, to, txId: hash.toUpperCase() }] });
    assert.deepEqual([...result.edges], ['saved']);
    assert.deepEqual([...result.nodes], [edge.source, edge.target]);
  }
});

test('undo and redo restore TRON and BTC draft evidence, position and labels together', () => {
  const { graphHistory } = loadApp(mockDatabase());
  const { caseGraphHistory, emptyGraphHistory, hasCaseDraftEdits } = graphHistory;
  const baseline = { title: 'Investigation', notes: '', addresses: [], snapshots: [], positions: {} };
  for (const [chain, address, peer, asset] of [['tron', tron, party, 'USDT'], ['bitcoin', btc, tron, 'BTC']]) {
    const node = `a:${address}`;
    const coordinates = { x: 80, y: 120 };
    const txId = 'f'.repeat(64);
    const evidence = [{ id: checkId, address, chain, checkedAt: stamp,
      graph: { nodes: [], edges: [{ kind: 'transfer', asset, source: node, target: `a:${peer}`, transactions: [{ txId, amount: 2 }] }] } }];
    let state = caseGraphHistory(emptyGraphHistory, { type: 'reset', document: baseline });
    const edit = (changes, addressText) => {
      state = caseGraphHistory(state, { type: 'edit', apply: before => ({
        document: { ...before.document, ...changes }, addressText: addressText ?? before.addressText,
      }) });
    };
    const step = type => { state = caseGraphHistory(state, { type }); };
    edit({ addresses: [{ chain, address }], snapshots: evidence }, address);
    assert.equal(state.past.length, 1);
    step('undo');
    assert.equal(hasCaseDraftEdits(state.draft, baseline), false);
    assert.equal(state.draft.document.snapshots.length, 0);
    step('redo');
    edit({ positions: { [node]: coordinates }, nodeViews: { [node]: { label: 'Deposit', note: 'Verify origin' } } });
    edit({ addresses: [], nodeViews: { [node]: { hidden: true } } }, '');
    state = caseGraphHistory(state, { type: 'caseText', field: 'notes', text: 'Analyst summary' });
    step('undo');
    assert.equal(state.draft.addressText, address);
    assert.equal(state.draft.document.snapshots, evidence);
    assert.equal(state.draft.document.snapshots[0].graph.edges[0].transactions[0].txId, txId);
    assert.deepEqual(state.draft.document.positions[node], coordinates);
    assert.deepEqual(state.draft.document.nodeViews[node], { label: 'Deposit', note: 'Verify origin' });
    assert.equal(state.draft.document.notes, 'Analyst summary');
    step('redo');
    assert.deepEqual(state.draft.document.addresses, []);
    assert.equal(state.draft.document.nodeViews[node].hidden, true);
  }
});

test('graph editor groups typing and clears the redo branch only after a new edit', () => {
  const { caseGraphHistory, emptyGraphHistory } = loadApp(mockDatabase()).graphHistory;
  const baseline = { title: 'Case', notes: '', addresses: [{ chain: 'tron', address: tron }], snapshots: [], positions: {} };
  const node = `a:${tron}`;
  let state = caseGraphHistory(emptyGraphHistory, { type: 'reset', document: baseline });
  const typeLabel = label => {
    state = caseGraphHistory(state, { type: 'edit', group: `${node}:label`, apply: before => ({
      ...before, document: { ...before.document, nodeViews: { [node]: { label } } },
    }) });
  };
  const step = type => { state = caseGraphHistory(state, { type }); };
  for (const label of ['O', 'Ol', 'Old']) typeLabel(label);
  step('endGroup');
  for (const label of ['N', 'Ne', 'New']) typeLabel(label);
  assert.equal(state.past.length, 2);
  step('undo');
  assert.equal(state.draft.document.nodeViews[node].label, 'Old');
  assert.equal(state.future.length, 1);
  const before = state;
  state = caseGraphHistory(state, { type: 'edit', apply: draft => ({ ...draft }) });
  assert.equal(state, before);
  typeLabel('Replacement');
  assert.equal(state.future.length, 0);
  step('redo');
  assert.equal(state.draft.document.nodeViews[node].label, 'Replacement');
  for (let i = 0; i < 55; i++) { step('endGroup'); typeLabel(String(i)); }
  assert.equal(state.past.length, 40);
  state = caseGraphHistory(state, { type: 'reset', document: state.draft.document });
  assert.equal(state.past.length, 0);
  assert.equal(state.future.length, 0);
});

test('rebasing graph edits combines independent fields and requires a choice for competing values', () => {
  const { mergeCaseDraft } = loadApp(mockDatabase()).draftMerge;
  const tronEntry = { chain: 'tron', address: tron };
  const btcEntry = { chain: 'bitcoin', address: btc };
  const node = `a:${tron}`;
  const base = { title: 'Case', notes: 'Start', addresses: [tronEntry], snapshots: [], positions: {} };
  const snapshot = { ...btcEntry, id: checkId, checkedAt: stamp, graph: { nodes: [], edges: [] } };
  const local = { ...base, title: 'Draft title', addresses: [tronEntry, btcEntry], snapshots: [snapshot],
    nodeViews: { [node]: { label: 'Draft label', note: 'Analyst note' } } };
  const saved = { ...base, title: 'Saved title', notes: 'Reviewer context', paths: [{ id, chain: 'tron', hops: [
    { from: tron, to: party, txId: 'f'.repeat(64), timestamp: Date.parse(stamp), amount: 2, amountUnits: '2000000' },
  ] }],
    positions: { [node]: { x: 44, y: 23 } }, nodeViews: { [node]: { label: 'Saved label', pinned: true } } };
  const result = mergeCaseDraft(base, local, saved, { title: 'local', [`label:${node}`]: 'saved' });
  assert.deepEqual(result.conflicts.map(item => [item.field, item.local, item.saved]),
    [['title', 'Draft title', 'Saved title'], ['label', 'Draft label', 'Saved label']]);
  assert.equal(result.document.title, 'Draft title');
  assert.equal(result.document.notes, 'Reviewer context');
  assert.equal(result.document.paths, saved.paths);
  assert.deepEqual(result.document.addresses, [tronEntry, btcEntry]);
  assert.equal(result.document.snapshots[0], snapshot);
  assert.deepEqual(result.document.positions[node], saved.positions[node]);
  assert.equal(result.document.nodeViews[node].label, 'Saved label');
  assert.equal(result.document.nodeViews[node].note, 'Analyst note');
  assert.equal(result.document.nodeViews[node].pinned, true);
  assert.equal(result.exceedsLimit, false);
  assert.equal(mergeCaseDraft(base, saved, saved, {}).document, saved);
});

test('rebasing requires consent before dropping edits to a removed node and keeps the chosen snapshot', () => {
  const { mergeCaseDraft } = loadApp(mockDatabase()).draftMerge;
  const entry = { chain: 'bitcoin', address: btc };
  const node = `a:${btc}`;
  const first = { ...entry, id, checkedAt: stamp, graph: { nodes: [], edges: [] } };
  const next = { ...first, id: checkId };
  const base = { title: 'BTC', notes: '', addresses: [entry], snapshots: [first], positions: {} };
  const local = { ...base, snapshots: [next], positions: { [node]: { x: 12, y: 24 } } };
  const saved = { ...base, addresses: [], snapshots: [], notes: 'Archived address' };
  const current = mergeCaseDraft(base, local, saved, { [`address:${btc}`]: 'saved' });
  assert.deepEqual(current.conflicts.map(item => item.field), ['address', 'missingNode']);
  assert.equal(current.document, saved);
  const keep = mergeCaseDraft(base, local, saved, { [`address:${btc}`]: 'local' });
  assert.deepEqual(keep.conflicts.map(item => item.field), ['address']);
  assert.equal(keep.document.snapshots[0], next);
  assert.deepEqual(keep.document.positions[node], local.positions[node]);
  assert.equal(keep.document.notes, saved.notes);
});

test('browser draft restores either network and keeps another tab from overwriting or deleting a draft', () => {
  const { browserDraft } = loadApp(mockDatabase());
  const disk = () => {
    const map = new Map();
    return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  };
  const ownerA = "alice";
  const ownerB = "bob";
  const scope = 'new:graph';
  const key = browserDraft.caseDraftStorageKey(ownerA, scope);
  const separate = browserDraft.caseDraftStorageKey(ownerB, scope);
  const browser = disk();
  const tab1 = disk();
  const tab2 = disk();
  const first = browserDraft.openBrowserCaseDraft(key, {tab:tab1,browser});
  const second = browserDraft.openBrowserCaseDraft(key, {tab:tab2,browser});
  const empty = {title:'',notes:'',addresses:[],snapshots:[],positions:{}};
  const note = 'TRON proof';
  const tronData = {...empty,title:'First',addresses:[{chain:'tron',address:tron}],nodeViews:{[`a:${tron}`]:{note,pinned:true}}};
  const btcData = {...empty,title:'Second',addresses:[{chain:'bitcoin',address:btc}],positions:{[`a:${btc}`]:{x:100,y:250}}};
  const pendingAddresses = [tron, party, btc].join(', ');
  const fields = {addressText:'',nextAddress:pendingAddresses,snapshotInput:'',naming:true};
  const savedA = browserDraft.captureCaseDraft(tronData,undefined,0,fields,id);
  const savedB = browserDraft.captureCaseDraft(btcData,undefined,0,fields,checkId);
  assert.equal(first.write(savedA),'browser');
  assert.equal(second.write(savedB),'tab');
  const reopenedA = browserDraft.openBrowserCaseDraft(key,{tab:disk(),browser});
  const reopenedB = browserDraft.openBrowserCaseDraft(key,{tab:tab2,browser});
  assert.equal(reopenedA.data.creationId,id);
  assert.equal(reopenedA.data.fields.nextAddress,pendingAddresses);
  assert.equal(reopenedB.data.creationId,checkId);
  assert.equal(browserDraft.restoreCaseDraft(empty,reopenedA.data).nodeViews[`a:${tron}`].note,note);
  assert.deepEqual(browserDraft.restoreCaseDraft(empty,reopenedB.data).positions,btcData.positions);
  reopenedB.clear();
  assert.equal(browserDraft.openBrowserCaseDraft(key,{tab:disk(),browser}).data.editable.title,'First');
  assert.equal(browserDraft.openBrowserCaseDraft(separate,{tab:tab1,browser}).data,undefined);
  const unavailable={getItem(){throw Error('denied')},setItem(){throw Error('denied')}};
  assert.equal(browserDraft.openBrowserCaseDraft(key,{tab:unavailable,browser:unavailable}).write(savedA),'unavailable');
});

test('retrying a graph creation keeps the first server version and rejects later edits under the same ID', async () => {
  const db=mockDatabase();
  const app=loadApp(db);
  const original={id,title:'Initial',addresses:[tron],graph:{positions:{},snapshotIds:[]}};
  const sendCreate=body=>send(app.collection.POST,{method:'POST',body});
  assert.equal((await sendCreate(original)).status,201);
  assert.equal((await sendCreate(original)).status,201);
  const changed=await sendCreate({...original,title:'Local edits after disconnect'});
  assert.equal(changed.status,409);
  assert.deepEqual(await changed.json(),{error:'already_created',id});
  assert.equal(db.versions.length,1);
  assert.equal(db.versions[0].document.title,'Initial');
});

test('saved version comparison follows stable evidence and directed transfers across TRON and BTC snapshots', () => {
  const { compareCaseVersions } = loadApp(mockDatabase()).versionChanges;
  for (const [chain, from, to, precision] of [['tron', tron, party, 6], ['bitcoin', btc, '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 8]]) {
    const asset = chain === 'tron' ? 'USDT' : 'BTC';
    const txId = 'a'.repeat(64);
    const tx = { txId, amount: 1, timestamp: Date.parse(stamp) };
    const nodes = [from, to].map(address => ({ id: 'a:'+address, address, type: 'wallet' }));
    const edge = { kind: 'transfer', source: nodes[0].id, target: nodes[1].id, asset, transactions: [tx] };
    const snapshot = { chain, address: from, checkedAt: stamp, id, graph: { nodes, edges: [edge] } };
    const original = { title: 'Case', notes: '', positions: {}, addresses: [{ chain, address: from }], snapshots: [snapshot] };
    const next = structuredClone(original);
    next.snapshots[0].graph.edges[0].transactions[0].amount += 10 ** -precision;
    next.addresses.push({ chain, address: to });
    next.snapshots.unshift({ ...structuredClone(snapshot), id: checkId });
    next.paths = [{ id, chain, savedAt: stamp, hops: [{ ...tx, from: to, to: from, checkedAt: stamp, reportId: id }] }];
    const changes = compareCaseVersions(original, next, 'en');
    assert.equal(changes.length, 5);
    const changedTx = changes.find(row => row.group === 'transfer' && row.before);
    assert.match(changedTx.before.detail, /1 (USDT|BTC)/);
    assert.ok(changedTx.after.detail.includes(chain === 'tron' ? '1.000001 USDT' : '1.00000001 BTC'));
    assert.equal(changedTx.after.link, '&tx='+txId+'#case-evidence');
    assert.equal(changes.filter(row => row.group === 'transfer' && !row.before).length, 1);
    assert.equal(changes.find(row => row.group === 'evidence').after.link, '#case-evidence-E1');
    assert.equal(changes.find(row => row.group === 'path').after.link, '#saved-path-'+id);
    assert.equal(changes.find(row => row.group === 'address').before.detail.includes('Counterparty'), true);
    const reordered = structuredClone(next);
    reordered.snapshots.reverse();
    reordered.positions = { [nodes[0].id]: { x: 3, y: 7 } };
    assert.deepEqual(compareCaseVersions(reordered, next, 'ru'), []);
    const reverse = compareCaseVersions(next, original, 'en');
    assert.equal(reverse.filter(row => !row.after).length, 3);
  }
});

test('case version comparison distinguishes analyst edits and opens the matching saved annotation', () => {
  const { compareCaseVersions } = loadApp(mockDatabase()).versionChanges;
  for (const [chain, address, lang] of [['tron', tron, 'ru'], ['bitcoin', btc, 'en']]) {
    const nid = 'a:' + address;
    const base = { title: 'Original', notes: '', addresses: [{ chain, address }], snapshots: [], positions: {},
      nodeViews: { [nid]: { label: 'Source', note: 'desk' } } };
    const note = { id, x: 12, y: -6, text: 'Check transfer', transfer: { asset: chain === 'tron' ? 'USDT' : 'BTC',
      from: address, to: address, txId: 'a'.repeat(64) } };
    const before = { ...base, annotations: [note] };
    const after = { ...base, title: 'Follow-up', notes: 'Recheck label',
      nodeViews: { [nid]: { label: 'desk', note: 'Source', hidden: true, pinned: true } },
      annotations: [{ ...note, y: 0, text: 'Verified', transfer: { ...note.transfer, txId: 'b'.repeat(64) } }] };
    const changes = compareCaseVersions(before, after, lang);
    assert.equal(changes.length, 4);
    const ann = changes.find(x => x.group === 'annotation');
    assert.ok(ann.before.detail.includes('Check transfer') && ann.after.detail.includes('b'.repeat(64)));
    assert.equal(ann.before.link, '&node=annotation%3A' + id + '#case-graph');
    assert.equal(ann.before.link, ann.after.link);
    const wallet = changes.find(x => x.group === 'address');
    assert.ok(wallet.after.detail.includes(lang === 'ru' ? 'Положение закреплено' : 'Position pinned'));
    assert.equal(wallet.before.link, '&address=' + address + '#case-graph');
    assert.deepEqual(compareCaseVersions(before, { ...before, nodeViews: { [nid]: { ...base.nodeViews[nid], hidden: false, pinned: false } } }, lang), []);
    assert.equal(compareCaseVersions(base, before, lang)[0].before, undefined);
    assert.equal(compareCaseVersions(before, base, lang)[0].after, undefined);
    for (const patch of [{ x: 13 }, { text: 'Edited' }, { transfer: undefined }]) {
      assert.equal(compareCaseVersions(before, { ...before, annotations: [{ ...note, ...patch }] }, lang).length, 1);
    }
  }
});

test('Travel Rule imports compatible device histories without replaying replies or replacing another branch', () => {
  const { travelDemo: demo, travelSync: sync } = loadApp(mockDatabase());
  const [tronId, btcId] = demo.demoTransferIds;
  const start = demo.initialDemoState();
  const left = sync.updateDemo(start, { type: 'reply', transfer: tronId, mode: 'mismatch' }, stamp);
  let right = sync.updateDemo(start, { type: 'reply', transfer: btcId, mode: 'self_hosted' }, stamp);
  const reference = demo.demoTransfers[btcId].recipient.reference;
  right = sync.updateDemo(right, { type: 'add', reference }, stamp);
  right = sync.updateDemo(right, { type: 'verify', reference, confirmed: true }, stamp);
  const joined = sync.importDemo(left, right);
  assert.deepEqual(joined.conflicts, []);
  assert.equal(demo.demoTransferProgress(joined.state, btcId).status, 'matched');
  assert.equal(demo.demoTransferProgress(joined.state, tronId).status, 'mismatch');
  assert.deepEqual(sync.importDemo(joined.state, right), joined);
  assert.deepEqual(sync.importDemo(joined.state, start), joined);
  const divergent = sync.updateDemo(start, { type: 'reply', transfer: tronId, mode: 'matching' }, stamp);
  assert.deepEqual(sync.importDemo(joined.state, divergent), { state: joined.state, conflicts: [tronId] });
  assert.deepEqual(start.history, {});
  assert.equal(sync.syncInput.safeParse({ type: 'import', revision: 0, state: { history: {}, wallets: [{reference:'user email',at:stamp,confirmed:true}] } }).success, false);
});

test('Travel Rule account stores only owned revisions and rejects a stale or replayed action', async () => {
  const item={id,owner_id:'alice',current_version:3,closed:false,archived:false};
  const rows = new Map();
  const db = { storageClient: () => ({ from(table) {
    if (table==='wallet_cases'||table==='wallet_case_versions') {
      const row=table==='wallet_cases'?item:{case_id:id,version:3,document:{notes:'unchanged'}};
      const filters={};
      return {select(){return this;},eq(k,v){filters[k]=v;return this;},
        async maybeSingle(){return {data:Object.entries(filters).every(([k,v])=>row[k]===v)?row:null};}};
    }
    assert.equal(table, 'wallet_demo_transfer_workspaces');
    const where = {}; let patch;
    return {
      select() { return this; }, eq(key,value) { where[key] = value; return this; },
      update(value) { patch = value; return this; },
      async insert(row) {
        if (rows.has(row.owner_id)) return { error:{ code:'23505' } };
        rows.set(row.owner_id, structuredClone(row)); return {};
      },
      async maybeSingle() {
        const current = rows.get(where.owner_id);
        if (!patch) return { data: current && structuredClone(current) };
        if (current?.revision !== where.revision) return { data:null };
        rows.set(where.owner_id, { ...current,...structuredClone(patch) }); return { data:{revision:patch.revision} };
      }
    };
  } }) };
  const {travelWorkspace: api,travelDemo:demo} = loadApp(db);
  const poll = (owner,revision) => api.GET(new Request('https://wallet.example/api/travel-rule/workspace',
    {headers:{authorization:owner,'X-Demo-Revision':String(revision)}}));
  assert.equal((await poll('alice',0)).status,204);
  assert.equal((await send(api.GET,{owner:null})).status,401);
  const act = (revision, action, owner='alice') => send(api.POST,{method:'POST',owner,body:{type:'edit',revision,action}});
  const advance = {type:'advance',transfer:demo.demoTransferIds[0],amount:'hour'};
  const race = await Promise.all([act(0,advance),act(0,advance)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal((await act(1,{type:'reply',transfer:demo.demoTransferIds[1],mode:'matching'})).status,200);
  const unchanged = await poll('alice',2);
  assert.equal(unchanged.status,204);
  assert.equal(await unchanged.text(),'');
  assert.match(unchanged.headers.get('cache-control'),/no-store/);
  assert.equal((await (await poll('alice',1)).json()).revision,2);
  assert.equal((await (await poll('bob',2)).json()).revision,0);
  const stale = await act(1,advance);
  assert.equal(stale.status,409);
  const {revision,state} = await stale.json();
  assert.equal(revision,2);
  assert.equal(demo.demoTransferProgress(state,advance.transfer).at,Date.parse(demo.demoTransfers[advance.transfer].createdAt)+3600000);
  assert.equal(demo.demoTransferProgress(state,demo.demoTransferIds[1]).status,'matched');
  assert.equal((await (await send(api.GET,{owner:'bob'})).json()).revision,0);
  assert.equal((await send(api.POST,{method:'POST',owner:'bob',body:{type:'edit',revision:2,action:advance,owner:'alice'}})).status,400);
  const target={caseId:id,version:3};
  const link={type:'link',transfer:advance.transfer,target};
  assert.equal((await act(0,link,'bob')).status,422);
  assert.equal((await act(2,{...link,target:{...target,version:2}})).status,422);
  for(const key of ['closed','archived']){
    item[key]=true; assert.equal((await act(2,link)).status,422); item[key]=false;
  }
  const linked=await (await act(2,link)).json();
  assert.deepEqual(linked.state.caseLinks[advance.transfer],target);
  assert.equal((await (await act(3,link)).json()).revision,3);
  const links=await api.GET(new Request('https://wallet.example/api/travel-rule/workspace?links=1',{headers:{authorization:'alice'}}));
  assert.deepEqual(await links.json(),{caseLinks:{[advance.transfer]:target}});
  const other=await act(3,{...link,transfer:demo.demoTransferIds[1]});
  assert.equal(other.status,200);
  const removed=await (await act(4,{type:'unlink',transfer:advance.transfer})).json();
  assert.deepEqual(removed.state.caseLinks,{[demo.demoTransferIds[1]]:target});
  assert.equal(item.current_version,3);
  const imported=await send(api.POST,{method:'POST',owner:'bob',body:{type:'import',revision:0,state:linked.state}});
  assert.equal((await imported.json()).state.caseLinks,undefined);
});

test('canvas search distinguishes address casing and keeps each transaction attached to its own link', () => {
  const { searchCanvas } = loadApp(mockDatabase());
  const bech32 = 'bc1qexample';
  const nodes = [tron, party, btc, bech32].map(address => ({ id: address, address, type: 'wallet', label: address }));
  nodes.push({ id: 'service', type: 'entity', label: 'Deposit office' });
  const hash = 'ab'.repeat(32);
  const edges = [party, btc].map(target => ({
    id: 'transfer-' + target, source: tron, target, kind: 'transfer', asset: 'USDT', transactions: [{ txId: hash }],
  }));
  const lookup = query => searchCanvas({ nodes, edges }, { [btc]: { label: 'Office' } },
    [{ id: 'note', text: 'The office contacted us' }], query);
  assert.deepEqual(lookup('office').map(x => x.id), [btc, 'service', 'annotation:note']);
  assert.deepEqual(lookup(' ' + tron + ' ').map(x => x.id), [tron]);
  assert.equal(lookup(tron.toLowerCase()).length, 0);
  assert.equal(lookup(btc.toLowerCase()).length, 0);
  assert.equal(lookup(bech32.toUpperCase())[0].id, bech32);
  for (const query of ['0x' + hash.toUpperCase(), hash.slice(0, 15)]) {
    assert.deepEqual(lookup(query).map(x => [x.txId, x.endpoints]), [[hash, [tron, party]], [hash, [tron, btc]]]);
  }
  assert.deepEqual(lookup('  '), []);
  assert.deepEqual(lookup('missing'), []);
});

test('graph balances come only from the checked address and retain zero, precision and snapshot time', () => {
  const { buildGraph, buildCaseGraph } = loadApp(mockDatabase());
  const base = { id: checkId, level: 'low', verdict: 'clean', score: 0, generatedAt: stamp, flags: [], counterparties: [], sources: [] };
  const tr = {...base, address: tron, chain: 'tron', facts: { trxBalance: 0, usdtBalance: 0.000001, btcBalance: 3 }};
  const bt = {...base, address: btc, chain: 'bitcoin', facts: { btcBalance: 0.00000001, trxBalance: 12 }};
  const doc = { addresses: [tr,bt].map(({address,chain}) => ({address,chain})), positions: {}, paths: [], snapshots:
    [tr,bt].map(r => ({address:r.address,chain:r.chain,id:r.id,checkedAt:stamp,graph:buildGraph(r)})) };
  const assessments = buildCaseGraph(doc).assessments;
  assert.deepEqual(assessments.find(a => a.address === tron).balances, [{asset:'TRX',amount:0},{asset:'USDT',amount:0.000001}]);
  assert.deepEqual(assessments.find(a => a.address === btc).balances, [{asset:'BTC',amount:0.00000001}]);
  assert.ok(assessments.every(a => a.generatedAt === stamp));
  for (const value of [NaN,Infinity,-1,null,undefined]) {
    assert.deepEqual(buildGraph({...bt,facts:{btcBalance:value, btcIn:20, btcOut:3}}).assessments[0].balances,[]);
  }
  const missing = {...tr,generatedAt:'2026-12-02T00:00:00Z',facts:{trxBalance:4}};
  assert.deepEqual(buildCaseGraph({...doc,deepChecks:[missing]}).assessments.find(a=>a.address===tron).balances,[{asset:'TRX',amount:4}]);
});

test('legacy balance lookup requires the owner, version and exact original address and time', async () => {
  const db = mockDatabase();
  const report = { id: checkId, address: tron, chain: 'tron', generatedAt: stamp, level: 'low', score: 4,
    verdict: 'clean', facts: { trxBalance: 5 }, flags: [], counterparties: [], sources: [] };
  const historyCalls = [];
  const app = loadApp(db, { checkReports: { [checkId]: report }, historyCalls });
  const create = await send(app.collection.POST, { method:'POST',body:{ id, title:'Prior graph', addresses:[tron],
    graph:{ positions:{},snapshotIds:[checkId] } } });
  assert.equal(create.status,201);
  const old = db.versions.find(row => row.case_id === id && row.version === 1).document;
  delete old.snapshots[0].graph.assessments[0].balances;
  const lookup = (owner, suffix='&version=1') => app.detail.GET(new Request('https://wallet.example/api/cases/'+id+'?include=balances'+suffix,
    {headers:{authorization:owner}}), {params:Promise.resolve({id})});
  assert.equal((await lookup('bob')).status,404);
  assert.equal((await lookup('alice','')).status,400);
  const response = await lookup('alice');
  assert.equal(response.status,200);
  const [source] = (await response.json()).balances;
  assert.deepEqual(source.assessment.balances,[{amount:5,asset:'TRX'}]);
  assert.equal(source.snapshotId,checkId);
  assert.equal(old.snapshots[0].graph.assessments[0].balances,undefined);
  old.snapshots[0].checkedAt = '2026-12-01T00:00:00Z';
  assert.deepEqual((await (await lookup('alice')).json()).balances,[]);
  old.snapshots[0].checkedAt = stamp;
  old.snapshots[0].address = party;
  assert.deepEqual((await (await lookup('alice')).json()).balances,[]);
  assert.deepEqual(historyCalls,[]);
});

test('category search resolves both languages to the observed address only once', () => {
  const { searchCanvas } = loadApp(mockDatabase());
  const graph = {
    nodes: [tron, btc].map(address => ({ id: 'a:' + address, address, label: address, type: 'wallet' })),
    edges: [], categoryObservations: [
      { address: tron, category: 'frozen' }, { address: tron, category: 'service' },
      { address: tron, category: 'frozen' }, { address: btc, category: 'service' },
    ],
  };
  for (const query of ['ЗАМОРОЗКА', 'freeze']) {
    const hits = searchCanvas(graph, undefined, [], query);
    assert.deepEqual(hits.map(hit => [hit.id, hit.categories]), [['a:' + tron, ['frozen']]]);
  }
  assert.equal(searchCanvas(graph, undefined, [], 'метка сервиса').length, 2);
  assert.equal(searchCanvas(graph, undefined, [], 'OFAC').length, 0);
});

test('snapshot search binds a partial hash to its asset and directed endpoints when projection IDs change', () => {
  const {searchCanvas, canvasMatchIndex} = loadApp(mockDatabase());
  const hash = 'c4'.repeat(32);
  const graph = {nodes:[btc,party,tron].map(address => ({id:address,address,label:address,type:'wallet'})), edges:[
    {id:'old0',source:btc,target:party,kind:'transfer',asset:'BTC',transactions:[{txId:hash}]},
    {id:'old1',source:party,target:btc,kind:'transfer',asset:'BTC',transactions:[{txId:hash}]},
    {id:'old2',source:tron,target:party,kind:'transfer',asset:'TRX',transactions:[{txId:hash}]},
  ]};
  const hits = searchCanvas(graph,undefined,[],hash.slice(1,14).toUpperCase());
  const projection = {nodes:graph.nodes,edges:[{...graph.edges[1],id:'old0'}, {...graph.edges[2],asset:'USDT'}]};
  assert.deepEqual(hits.map(item=>canvasMatchIndex(projection)(item)?.id),[undefined,'old0',undefined]);
});

test('radial arrangement is a stable single edit for visible unpinned peers, including incoming and outgoing transfers', () => {
  const { arrangeCounterparties } = loadApp(mockDatabase());
  const node = (id, x = 0, y = 0) => ({ id, x, y });
  const center = node('root');
  const fixed = node('pinned', 210, 0);
  const unrelated = node('other', -105, 182);
  const annotation = { id: 'annotation', x: -210, y: 0 };
  const peers = Array.from({ length: 26 }, (_, i) => node('peer-' + i));
  const edges = peers.map((p, i) => ({ source: i % 2 ? p.id : 'root', target: i % 2 ? 'root' : p.id, kind: 'transfer' }));
  const graph = { nodes: [center, ...peers, fixed, unrelated], edges: [...edges, edges[0],
    { source: 'root', target: 'root', kind: 'transfer' }, { source: 'root', target: 'pinned', kind: 'transfer' },
    { source: 'root', target: 'other', kind: 'entity' }] };
  const draft = { positions: {}, nodeViews: { pinned: { pinned: true } }, annotations: [annotation] };
  const result = arrangeCounterparties(graph, 'root', draft);
  assert.equal(result.status, 'arranged');
  const points = Object.values(result.positions);
  assert.deepEqual(Object.keys(result.positions).sort(), peers.map(n => n.id).sort());
  for (const [i, point] of points.entries()) {
    for (const obstacle of [center, fixed, unrelated, annotation, ...points.slice(i + 1)]) {
      assert.ok(Math.hypot(point.x - obstacle.x, point.y - obstacle.y) >= 94);
    }
  }
  const drawn = { ...graph, nodes: graph.nodes.map(n => ({ ...n, ...result.positions[n.id] })) };
  assert.equal(arrangeCounterparties(drawn, 'root', { ...draft, positions: result.positions }).status, 'unchanged');
  assert.deepEqual(arrangeCounterparties({ ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() }, 'root', draft), result);
  const filtered = arrangeCounterparties({ ...graph, edges: [edges[1]] }, 'root', draft);
  assert.deepEqual(Object.keys(filtered.positions), ['peer-1']);
});

test('radial arrangement respects case coordinate and position limits without partially moving the branch', () => {
  const { arrangeCounterparties } = loadApp(mockDatabase());
  const graph = { nodes: [{ id: 'root', x: 20000, y: -20000 }, { id: 'peer', x: 15, y: 5 }],
    edges: [{ source: 'root', target: 'peer', kind: 'transfer' }] };
  const positions = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['saved' + i, { x: i, y: i }]));
  assert.deepEqual(arrangeCounterparties(graph, 'root', { positions }), { status: 'limit' });
  delete positions.saved0;
  const result = arrangeCounterparties(graph, 'root', { positions });
  assert.equal(result.status, 'arranged');
  assert.ok(result.positions.peer.x <= 20000 && result.positions.peer.y >= -20000);
  assert.equal(arrangeCounterparties(graph, 'root', { positions, nodeViews: { peer: { pinned: true } } }).status, 'unchanged');
  assert.equal(arrangeCounterparties(graph, 'missing', { positions }).status, 'unchanged');
  assert.equal(Object.keys(positions).length, 299);
});

test('TRON receipt creates one owner-scoped version, reuses the saved source and rejects a conflicting event', async () => {
  const db = mockDatabase();
  const { default: bs58 } = require('bs58');
  const word = address => Buffer.from(bs58.decode(address)).subarray(1,21).toString('hex').padStart(64,'0');
  const txId = 'a'.repeat(64), another = 'c'.repeat(64);
  const log = {address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',
    topics:['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',word(party),word(tron)],
    data:'2'.padStart(64,'0')};
  let hits=0;
  const app=loadApp(db,{fetchSolidReceipt:async hash=>{
    hits++;
    return JSON.stringify({id:hash,receipt:{result:'SUCCESS'},blockNumber:77,blockTimeStamp:Date.parse(stamp),
      log:[{address:'other'},log]},null,2);
  }});
  await send(app.collection.POST,{method:'POST',body:{id,title:'Receipts'}});
  const base=(await (await send(app.detail.GET)).json()).document;
  const deep={id:checkId,chain:'tron',address:tron,evidence:[txId,another].map(hash=>({
    txId:hash,asset:'USDT',direction:'incoming',from:[party],to:[tron],amount:0.000002,
    amountUnits:hash===txId?'2':'3',timestamp:Date.parse(stamp),eventIndex:1,
  }))};
  await db.storageClient().rpc('commit_wallet_case',{p_owner:'alice',p_case:id,p_base:1,p_document:{...base,deepChecks:[deep]}});
  const attach=(baseVersion=2,hash=txId,owner='alice')=>app.receipts.POST(new Request('https://wallet.example/receipts',{
    method:'POST',headers:{authorization:owner},body:JSON.stringify({baseVersion,runId:checkId,txId:hash}),
  }),{params:Promise.resolve({id})});
  assert.equal((await attach(2,txId,'bob')).status,404);
  assert.equal((await attach(1)).status,409);
  assert.equal((await attach(2,'f'.repeat(64))).status,404);
  assert.equal(hits,0);
  assert.equal((await attach(2,another)).status,422);
  assert.equal(db.versions.length,2);
  assert.equal((await attach()).status,200);
  assert.equal((await attach()).status,200);
  assert.equal(hits,2);
  assert.equal(db.versions.length,3);
  assert.equal(db.versions[1].document.tronReceipts,undefined);
  const [saved]=db.versions[2].document.tronReceipts;
  assert.deepEqual(saved.indexes,[1]);
  assert.equal(JSON.parse(saved.raw).id,txId);
  assert.equal(saved.block,77);
  db.cases[0].closed=true;
  assert.equal((await attach(3,another)).status,409);
  assert.equal(hits,2);
});

test('disputed event review verifies the exact saved log and preserves immutable decisions without a new check', async () => {
  const db = mockDatabase(), txId = 'e'.repeat(64);
  const { default: bs58 } = require('bs58');
  const topic = address => Buffer.from(bs58.decode(address)).subarray(1,21).toString('hex').padStart(64,'0');
  const log = { address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',
    topics:['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(party),topic(tron)], data:'4'.padStart(64,'0') };
  let receipt = '{}', calls = 0;
  const app = loadApp(db, { fetchSolidReceipt: async () => { calls++; return receipt; } });
  await send(app.collection.POST, { method:'POST', body:{id,title:'Review'} });
  const base = (await (await send(app.detail.GET)).json()).document;
  const graph = { nodes:[], edges:[], width:500, height:350, tronTransferConflicts:[{ txId, eventIndex:1,
    observations:['4','6'].map(amountUnits => ({ source:'account_history',amountUnits,from:party,to:tron })) }] };
  await db.storageClient().rpc('commit_wallet_case',{p_owner:'alice',p_case:id,p_base:1,p_document:{
    ...base,snapshots:[{id:checkId,chain:'tron',address:tron,checkedAt:stamp,graph}]}});
  const review = (baseVersion, mode, extra={}, owner='alice') => send(app.transferReview.POST, {
    method:'POST',owner,body:{baseVersion,txId,eventIndex:1,mode,note:'Reason',...extra} });
  assert.equal((await review(2,'verify',{},'bob')).status,404);
  assert.equal((await review(2,'verify',{note:' '})).status,400);
  assert.equal((await review(2,'verify',{eventIndex:0})).status,404);
  assert.equal((await review(2,'follow_up')).status,200);
  assert.equal((await review(2,'follow_up')).status,200);
  assert.equal((await review(2,'verify')).status,409);
  assert.equal(calls,0);
  assert.equal((await review(3,'verify')).status,503);
  const solid = {id:txId,receipt:{result:'SUCCESS'},blockNumber:77,blockTimeStamp:Date.parse(stamp)};
  receipt = JSON.stringify({...solid,log:[log]});
  assert.equal((await review(3,'verify')).status,422);
  receipt = JSON.stringify({...solid,log:[{},log]});
  const saved = await review(3,'verify');
  assert.equal(saved.status,200);
  const [decision] = (await saved.json()).document.transferDecisions;
  assert.equal(decision.match.block,77);
  assert.equal(decision.match.observation.amountUnits,'4');
  assert.equal(decision.version,4);
  assert.equal(db.versions[3].document.eventReceiptSources[txId],receipt);
  assert.equal(decision.match.receiptHash,require('node:crypto').createHash('sha256').update(receipt).digest('hex'));
  assert.equal((await review(3,'verify')).status,200);
  assert.equal(db.versions.length,4);
  assert.equal((await (await send(app.detail.GET,{version:3})).json()).document.transferDecisions[0].mode,'follow_up');
  assert.equal((await review(4,'verify',{note:'Checked again from the saved source.'})).status,200);
  assert.equal((await review(5,'follow_up')).status,200);
  assert.deepEqual(db.versions.at(-1).document.eventReceiptSources,{});
  assert.equal(db.versions[3].document.eventReceiptSources[txId],receipt);
  db.cases[0].closed=true;
  assert.equal((await review(6,'follow_up')).status,409);
  assert.equal(calls,3);
});

test('batch receipt review saves mixed outcomes atomically and replays the requested historical version', async () => {
  const db = mockDatabase();
  const hashes = ['a', 'b', 'c', 'd', 'e'].map(c => c.repeat(64));
  const { default: bs58 } = require('bs58');
  const topicAddress = value => Buffer.from(bs58.decode(value)).subarray(1, 21).toString('hex').padStart(64, '0');
  const calls = [];
  let rateLimited = true;
  const app = loadApp(db, { fetchSolidReceipt: async (hash, signal) => {
    assert.ok(signal instanceof AbortSignal);
    calls.push(hash);
    if (rateLimited && hash === hashes[3]) throw new Error('TronGrid 429 /test');
    if (rateLimited && hash === hashes[2]) return '{}';
    return JSON.stringify({ id: hash, blockNumber: 5, blockTimeStamp: Date.parse(stamp), receipt: { result: 'SUCCESS' },
      log: [{ address: 'a614f803b6fd780986a42c78ec9c7f77e6ded13c',
        topics: ['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topicAddress(party), topicAddress(tron)],
        data: (hash === hashes[1] ? 'b' : '1').padStart(64, '0') }] });
  }});
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Batch' } });
  const { document } = await (await send(app.detail.GET)).json();
  const check = { id: checkId, chain: 'tron', address: tron, evidence: hashes.map(txId => ({
    txId, asset: 'USDT', from: [party], to: [tron], direction: 'incoming', timestamp: Date.parse(stamp),
    amountUnits: '1', amount: 0.000001, eventIndex: 0,
  })) };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 1, p_document: { ...document, deepChecks: [check] } });
  const op = crypto.randomUUID();
  const request = (txIds, baseVersion = 2, operationId = op, owner = 'alice') => app.receipts.POST(new Request('https://wallet.example/receipts', {
    method: 'POST', headers: { authorization: owner }, body: JSON.stringify({ runId: checkId, baseVersion, txIds, operationId }),
  }), { params: Promise.resolve({ id }) });
  assert.equal((await request(Array.from({ length: 9 }, (_, i) => i.toString(16).repeat(64)))).status, 400);
  assert.equal((await request([hashes[0], hashes[0]])).status, 400);
  assert.equal((await request([hashes[0], 'f'.repeat(64)])).status, 404);
  assert.equal((await request(hashes, 2, op, 'bob')).status, 404);
  assert.equal(calls.length, 0);
  const first = await (await request(hashes)).json();
  assert.deepEqual(first.batch.results.map(r => r.status), ['matched', 'mismatch', 'unavailable', 'unavailable', 'deferred']);
  assert.deepEqual(calls, hashes.slice(0, 4));
  assert.equal(db.versions.length, 3);
  assert.equal(db.versions[1].document.receiptReviews, undefined);
  assert.equal(db.versions[2].document.tronReceipts.length, 1);
  rateLimited = false;
  const retry = await (await request([hashes[0], ...hashes.slice(2)], 3, crypto.randomUUID())).json();
  assert.deepEqual(retry.batch.results.map(r => r.status), ['saved', 'matched', 'matched', 'matched']);
  assert.equal(retry.version, 4);
  assert.deepEqual(await (await request(hashes)).json(), first);
  assert.equal((await request(hashes.slice(1))).status, 409);
  assert.deepEqual(calls, [...hashes.slice(0, 4), ...hashes.slice(2)]);
});

test('saved TRON destinations preserve exact USDT and distinguish events sharing a transaction', () => {
  const { savedFundSources } = loadApp(mockDatabase()).fundSources;
  const tx = { txId: 'a'.repeat(64), asset: 'USDT', amount: 1, amountUnits: '1000001',
    attribution: 'direct', direction: 'outgoing', from: [tron], to: ['recipient'], eventIndex: 0 };
  const report = { address: tron, chain: 'tron', counterparties: [{ address: 'recipient', serviceLabels: ['Example'] }],
    evidence: [tx, tx, { ...tx, eventIndex: 1 }, { ...tx, eventIndex: 2, to: [] }, { ...tx, direction: 'incoming' }] };
  const view = savedFundSources(report, 'outgoing');
  assert.equal(view.total, 3000003n);
  assert.deepEqual(view.groups.map(g => [g.kind, g.units]), [['service', 2000002n], ['unattributed', 1000001n]]);
  assert.equal(view.groups[0].rows[0].transactions.get(tx.txId).units, 2000002n);
});

test('BTC destinations reconcile net debits, multiple outputs, joint spending and fee residuals', () => {
  const { savedFundSources } = loadApp(mockDatabase()).fundSources;
  const leg = (to, sats) => ({ from: btc, to, amount: sats / 1e8 });
  const tx = { txId: 'a'.repeat(64), asset: 'BTC', amount: 0.001, attribution: 'utxo', direction: 'outgoing',
    from: [btc], to: [btc, 'x', 'y'], transfers: [leg(btc, 4100), leg('x', 20000), leg('x', 20000), leg('y', 59500)] };
  const view = savedFundSources({ chain: 'bitcoin', address: btc,
    evidence: [tx, tx, { ...tx, txId: 'b'.repeat(64), from: [btc, 'joint'] },
      { ...tx, txId: 'c'.repeat(64), transfers: [leg('x', 110000)] },
      { ...tx, txId: 'd'.repeat(64), transfers: undefined }] }, 'outgoing');
  assert.equal(view.total, 400000n);
  assert.deepEqual(view.groups.flatMap(g => g.rows.map(r => [r.address, r.units])),
    [[null, 300500n], ['y', 59500n], ['x', 40000n]]);
  assert.equal(view.groups[0].rows[0].transactions.get(tx.txId).units, 500n);
  assert.deepEqual(savedFundSources({ address: btc, chain: 'bitcoin' }, 'outgoing').groups, []);
});

test('lost graph save acknowledgement and concurrent retries confirm the same owned version', async () => {
  for (const address of [tron, btc]) {
    const db = mockDatabase();
    const app = loadApp(db);
    await send(app.collection.POST, { method: 'POST', body: { id, title: 'Start', addresses: [address] } });
    const put = (body, owner) => send(app.detail.PUT, { method: 'PUT', body, owner });
    const edit = { baseVersion: 1, attemptId: checkId, title: 'Working graph', notes: 'Verified',
      addresses: [address], positions: { ['a:' + address]: { x: 410, y: 290 } } };
    const first = await Promise.all([put(edit), put(edit)]);
    assert.deepEqual(first.map(r => r.status), [200, 200]);
    assert.equal(db.versions.length, 2);
    const retry = await put({ ...edit, positions: { ['a:' + address]: { y: 290, x: 410 } } });
    assert.equal((await retry.json()).confirmedVersion, 2);
    assert.equal((await put({ ...edit, notes: 'Changed after timeout' })).status, 409);
    assert.equal((await put({ ...edit, attemptId: id })).status, 409);
    assert.equal((await put(edit, 'bob')).status, 404);
    assert.equal((await put({ ...edit, attemptId: undefined, baseVersion: 2, notes: 'Saved from another tab' })).status, 200);
    const later = await (await put(edit)).json();
    assert.equal(later.confirmedVersion, 2);
    assert.equal(later.version, 3);
    assert.equal(later.document.notes, 'Saved from another tab');
    assert.equal(db.versions.length, 3);
  }
});

test('graph library joins the displayed revision to its own timestamp and live review', async () => {
  const earlier = '2026-11-25T01:00:00Z';
  const later = '2026-11-29T10:00:00Z';
  const document = { title: 'Name at review', addresses: [{ address: btc, chain: 'bitcoin' }], positions: {}, snapshots: [], notes: '' };
  const db = mockDatabase({ graphVersionMatches: [{ id, title: document.title, current_version: 4, updated_at: earlier,
    matched_version: 2, matched_chains: ['bitcoin'], document }] });
  const app = loadApp(db);
  const query = () => app.graphLibrary.GET(new Request('https://wallet.example/api/graphs?q=' + btc, { headers: { authorization: 'alice' } })).then(r => r.json());
  const granted = { id: checkId, case_id: id, owner_id: 'alice', case_version: 2,
    revoked_at: null, status: 'approved', reviewer_email: 'private@example.test', decision_note: 'Private review' };
  db.reviews.push({ ...granted, case_version: 4 }, { ...granted, owner_id: 'bob' }, { ...granted, revoked_at: later }, granted);
  const [found] = (await query()).graphs;
  assert.equal(found.updated_at, earlier);
  assert.equal(found.title, document.title);
  assert.deepEqual(found.review, { id: checkId, status: 'approved' });
  granted.revoked_at = later;
  assert.equal((await query()).graphs[0].review, undefined);
});

test('review materials preserve typed graph and inbox search origins without external return URLs', () => {
  const links = loadApp(mockDatabase()).reviewInboxLinks;
  for (const status of ['all', 'pending', 'changes_requested']) {
    for (const graphs of [true, false]) {
      const filter = { q: 'BTC & TRON', status, page: 2 };
      const path = links.reviewDetailPath(id, links.reviewListOrigin(filter, graphs), '#review-graph');
      const location = links.reviewReturnLocation(Object.fromEntries(new URL(path, 'https://wallet.example').searchParams));
      assert.equal(location.path, links.reviewInboxPath(filter, graphs));
      assert.equal(new URL(path, 'https://wallet.example').hash, '#review-graph');
    }
  }
  assert.equal(links.reviewReturnLocation({ from:'graphs', mode:'transaction', page:'2', q:'abc' }).path,
    '/graphs?q=abc&mode=transaction&page=2');
  assert.equal(links.reviewReturnLocation({ from:'https://example.org/' }).path, '/review/case/inbox');
});

test('graph overview counts all owned nonarchived graphs, independently of the list page and search', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const now = Date.now();
  const seed = (i, age, owner = 'alice', archived = false) => ({
    id: String(i).padStart(3, '0'), title: 'Case ' + i, current_version: 1 + i,
    owner_id: owner, archived, updated_at: new Date(now - age).toISOString(),
  });
  const week = 7 * 86400000;
  for (let i = 0; i < 24; i++) db.cases.push(seed(i, i < 2 ? 3000 : week + 3000));
  db.cases.push(seed(24, week - 60000), seed(25, 0, 'bob'), seed(26, 0, 'alice', true));
  const get = (owner, query = '') => app.graphOverview.GET(new Request('https://wallet.example/api/graphs/overview' + query,
    { headers: owner ? { authorization: owner } : {} }));
  const reply = await get('alice', '?owner=bob&q=Missing&page=9');
  assert.equal(reply.status, 200);
  assert.match(reply.headers.get('Cache-Control'), /private.*no-store/);
  const { total, recent, latest } = await reply.json();
  assert.deepEqual([total, recent, latest.id, latest.current_version], [25, 3, '000', 1]);
  assert.deepEqual(Object.keys(latest).sort(), ['current_version','id','title','updated_at']);
  assert.deepEqual(await (await get('nobody')).json(), { total: 0, recent: 0, latest: null });
  assert.equal((await get()).status, 401);
});

test('graph expansion reuses retained evidence and allows another attempt after a provider error', () => {
  const { caseBranchAction } = loadApp(mockDatabase());
  for (const [chain, address] of [['tron', tron], ['bitcoin', btc]]) {
    const root = { chain, address };
    const empty = { addresses: [root], snapshots: [] };
    assert.equal(caseBranchAction(empty, address), 'load');
    assert.equal(caseBranchAction({ ...empty, snapshots: [root] }, address), undefined);
    assert.equal(caseBranchAction({ addresses: [], snapshots: [root] }, address), 'show');
    const report = { ...root, facts: { historyStatus: 'checked' } };
    assert.equal(caseBranchAction({ ...empty, deepChecks: [report] }, address), undefined);
    assert.equal(caseBranchAction({ addresses: [], snapshots: [], deepChecks: [report] }, address), 'show');
    const failed = { ...root, facts: { historyStatus: 'error' } };
    assert.equal(caseBranchAction({ ...empty, deepChecks: [failed] }, address), 'load');
    if (chain === 'tron') {
      const retained = { ...failed, nativeTrxHistory: { transfers: [{ txId: '1'.repeat(64) }] } };
      assert.equal(caseBranchAction({ ...empty, deepChecks: [retained] }, address), undefined);
    }
    failed.facts.indexedHistory = { updatedAt: stamp };
    assert.equal(caseBranchAction({ ...empty, deepChecks: [failed] }, address), undefined);
  }
});

test('case connection search uses distinct placed addresses on the same chain and skips saved checks', () => {
  const {caseAddressConnections} = loadApp(mockDatabase());
  const rows = [{address:tron,chain:'tron'},{address:party,chain:'tron'},{address:btc,chain:'bitcoin'}];
  const snapshots = [{address:tron},{address:'removed'}];
  const transfer = (from,to,kind='transfer') => ({ source:'a:'+from,target:'a:'+to,kind });
  const direct = transfer(party,tron);
  const graph = {edges:[direct,transfer(tron,tron),transfer(tron,btc),transfer(tron,'other'),transfer(party,tron,'owner')]};
  const query = deepChecks => caseAddressConnections({addresses:rows,snapshots,deepChecks},graph);
  assert.deepEqual(query([]), {connections:[direct],missing:[rows[1]],paired:2,capacity:11});
  assert.deepEqual(query([{address:party,facts:{historyStatus:'checked'}}]).missing,[]);
  assert.deepEqual(query([{address:party,facts:{historyStatus:'error'}}]).missing,[rows[1]]);
  assert.deepEqual(caseAddressConnections({addresses:[rows[0],rows[2]],snapshots:[]},graph).missing,[]);
});

test('risk parameters persist in the owner’s case version on TRON and BTC with immutable reports and retry protection', async () => {
  for (const address of [tron, btc]) {
    const db = mockDatabase();
    const app = loadApp(db);
    const chain = address === tron ? 'tron' : 'bitcoin';
    const initial = { title: 'Risk profile', notes: '', addresses: [{ address, chain }], snapshots: [], positions: {},
      deepChecks: [{ id: checkId, address, chain, score: 64, level: 'medium', verdict: 'review', flags: [], counterparties: [] }] };
    await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: initial });
    const riskProfile = { version: app.RISK_PREVIEW_VERSION, parameters: { ...app.DEFAULT_RISK_PROFILE, intermediary: 0.25, medium: 22 } };
    const input = { baseVersion: 1, attemptId: checkId, title: initial.title, notes: '', addresses: [address], positions: {}, riskProfile };
    const put = (body, owner = 'alice') => send(app.detail.PUT, { method: 'PUT', owner, body });
    assert.equal((await put(input, 'bob')).status, 404);
    for (const invalid of [{ ...riskProfile, version: 'unknown' }, { ...riskProfile, parameters: { ...riskProfile.parameters, high: 22 } }]) {
      assert.equal((await put({ ...input, riskProfile: invalid })).status, 400);
    }
    for (let i = 0; i < 2; i++) assert.equal((await put(input)).status, 200);
    const first = (await (await send(app.detail.GET, { version: 1 })).json()).document;
    const second = (await (await send(app.detail.GET, { version: 2 })).json()).document;
    assert.equal(first.riskProfile, undefined);
    assert.deepEqual(second.riskProfile, riskProfile);
    assert.deepEqual(first.deepChecks, second.deepChecks);
    const mine = { ...first, riskProfile: { ...riskProfile, parameters: { ...riskProfile.parameters, high: 82 } } };
    const conflicting = app.draftMerge.mergeCaseDraft(first, mine, second, {});
    assert.deepEqual(conflicting.conflicts.map(item => item.field), ['riskProfile']);
    assert.deepEqual(conflicting.document.riskProfile, second.riskProfile);
    const resolved = app.draftMerge.mergeCaseDraft(first, mine, second, { riskProfile: 'local' });
    assert.deepEqual(resolved.document.riskProfile, mine.riskProfile);
    const [change] = app.versionChanges.compareCaseVersions(first, second, 'ru');
    assert.equal(change.group, 'riskProfile');
    assert.equal(change.after.link, '#case-risk-profile');
    const legacy = { ...input };
    delete legacy.riskProfile;
    assert.equal((await put({ ...legacy, baseVersion: 2, notes: 'later edit' })).status, 200);
    assert.deepEqual((await (await send(app.detail.GET)).json()).document.riskProfile, riskProfile);
    assert.equal(db.versions.length, 3);
  }
});

test('three and four level preview methods keep their own cutoffs, round trip and validate on TRON and BTC', () => {
  const { DEFAULT_RISK_PROFILE, savedRiskProfile, previewCaseRisk, versionedRiskProfile, sameRiskParameters } = loadApp(mockDatabase());
  for (const chain of ['tron', 'bitcoin']) {
    const report = { chain, score: 90, level: 'high', flags: [] };
    const exposure = [{ kind: 'direct', address: 'peer', txIds: ['hash'], path: [], uid: 10 }];
    const levels = [[0, 'low'], [34, 'low'], [35, 'medium'], [69, 'medium'], [70, 'high'], [89, 'high'], [90, 'critical'], [100, 'critical']];
    for (const [score, expected] of levels) {
      const params = { ...DEFAULT_RISK_PROFILE, ofacWeight: score, critical: 90 };
      const both = versionedRiskProfile(params);
      assert.equal(both.version, 'case-risk-v2');
      const roundTrip = savedRiskProfile.parse(JSON.parse(JSON.stringify(both)));
      assert.deepEqual(roundTrip, both);
      assert.equal(previewCaseRisk(report, exposure, roundTrip.parameters).level, expected);
      const legacy = versionedRiskProfile({ ...params, critical: undefined });
      assert.equal(legacy.version, 'case-risk-v1');
      assert.equal(previewCaseRisk(report, exposure, legacy.parameters).level, expected === 'critical' ? 'high' : expected);
      assert.ok(!sameRiskParameters(params, legacy.parameters));
    }
    const body = { ...DEFAULT_RISK_PROFILE, critical: 90 };
    for (const invalid of [70, 69, 90.1, 101, null]) {
      const profile = { ...body, critical: invalid };
      assert.equal(savedRiskProfile.safeParse({ version: 'case-risk-v2', parameters: profile }).success, false);
      assert.equal(previewCaseRisk(report, exposure, profile), null);
    }
    assert.equal(savedRiskProfile.safeParse({ version: 'case-risk-v1', parameters: body }).success, false);
    assert.equal(savedRiskProfile.safeParse({ version: 'case-risk-v2', parameters: DEFAULT_RISK_PROFILE }).success, false);
    assert.equal(report.level, 'high');
  }
});

test('merged TRON case uses exact turnover across snapshots, indexed events and a repeated path hash', () => {
  const app = loadApp(mockDatabase());
  const floor = 9007199254740992n;
  const hash = 'a'.repeat(64), other = 'b'.repeat(64);
  const units = n => ({amountUnits: String(n), amount: Number(n) / 1e6});
  const event = (index, n) => ({txId: hash, ...units(n), indexedEvents: [{index, amountUnits: String(n)}], eventCount: 1});
  const snapshot = (id, total, txs) => ({id, graph: {nodes: [], edges: [{
    id:'flow', kind:'transfer', asset:'USDT', source:'a:from', target:'a:to',
    volumeUnits: String(total), volume: Number(total) / 1e6, transactions:txs }] }});
  const first = snapshot('first',floor,[event(0,floor)]);
  const overlap = snapshot('overlap',floor+1n,[{txId:hash.toUpperCase(), ...units(floor+1n)}]);
  const extra = snapshot('extra',7n,[event(1,5n),{txId:other,...units(2n)}]);
  const path = {chain:'tron',hops:[{from:'from',to:'to',txId:other.toUpperCase(),...units(2n)}]};
  for (const snapshots of [[first,overlap,extra],[extra,first,overlap],[overlap,extra,first]]) {
    const document = {addresses:[], positions:{}, snapshots, paths:[path]};
    const before = structuredClone(document);
    const edge = app.buildCaseGraph(document).edges[0];
    assert.equal(edge.volumeUnits,String(floor+7n));
    assert.equal(edge.transactions.length,2);
    const merged = edge.transactions.find(tx=>tx.txId.toLowerCase()===hash);
    assert.equal(merged.amountUnits,String(floor+5n));
    assert.equal(merged.indexedEvents.length,2);
    assert.deepEqual(document,before);
  }
  const totalOnly = snapshot('total',floor+100n,[]);
  for (const snapshots of [[totalOnly,first,extra],[first,extra,totalOnly]]) {
    assert.equal(app.buildCaseGraph({addresses:[], positions:{}, snapshots}).edges[0].volumeUnits,String(floor+100n));
  }
});

test('case merges BTC in satoshis per direction without recounting hashes or shrinking partial history', () => {
  const app = loadApp(mockDatabase());
  const tx = (hash, amount) => ({txId:hash.repeat(64), amount});
  const edge = {id:'flow', kind:'transfer',asset:'BTC',source:'a:from',target:'a:to',volume:0.00000002,
    volumeUnits:'2',transactions:[tx('a',0.00000002)]};
  const extra = {...edge,volume:0.00000003,volumeUnits:'3',transactions:[tx('b',0.00000003)]};
  const snapshots = [{graph:{nodes:[],edges:[edge]}},{graph:{nodes:[],edges:[extra,
    {...edge,source:'a:to',target:'a:from'}]}}];
  const paths=[{chain:'bitcoin',hops:[{from:'from',to:'to',txId:'B'.repeat(64),amount:0.00000003}]}];
  const [out,incoming]=app.buildCaseGraph({addresses:[], positions:{},snapshots,paths}).edges;
  assert.equal(out.volumeUnits,'5');assert.equal(out.volume,0.00000005);
  assert.equal(incoming.volumeUnits,'2');assert.equal(out.transactions.length,2);
  snapshots.push({graph:{nodes:[],edges:[{...edge,volumeUnits:undefined,volume:0.42,transactions:[]}]}});
  assert.equal(app.buildCaseGraph({addresses:[], positions:{},snapshots,paths}).edges[0].volumeUnits,'42000000');
});

test('graph path saves the selected evidence from two owned snapshots exactly once without rerunning a check', async () => {
  for (const [chain,asset] of [['tron','USDT'],['bitcoin','BTC']]) {
    const db = mockDatabase(), app = loadApp(db);
    const [start, via, end] = chain === 'tron' ? [tron,party,'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'] :
      [btc,'1BitcoinEaterAddressDontSendf59kuE','1CounterpartyXXXXXXXXXXXXXXXUWLpVr'];
    const addresses = [start,via,end], ids = [id,checkId];
    const hops = ids.map((_, i) => ({ from:addresses[i], to:addresses[i+1], txId:String(i+1).repeat(64),
      time:Date.parse(stamp)+i*1000, units:asset==='BTC'?'1':'1234567' }));
    const snapshots = hops.map((hop,i) => ({ id:ids[i], chain, address:hop.from, checkedAt:stamp, graph:{nodes:[],edges:[{
      id:'transfer', source:'a:'+hop.from,target:'a:'+hop.to,asset,kind:'transfer',transactions:[{txId:hop.txId,
        amount:asset==='BTC'?1e-8:1.234567,timestamp:hop.time,...(asset==='USDT'&&{amountUnits:hop.units})}],
    }]} }));
    const original = {title:'Routes',notes:'',addresses:[{chain,address:start}],positions:{},snapshots};
    db.cases.push({id,owner_id:'alice',title:original.title,current_version:1});
    db.versions.push({case_id:id,version:1,document:original,created_at:stamp});
    const body = {baseVersion:1,graphRoute:{asset,hops}};
    const post = (input,owner='alice') => send(app.paths.POST,{method:'POST',owner,body:input});
    assert.equal((await post(body,'bob')).status,404);
    for (const mutate of [{units:'2'},{time:hops[0].time+1},{txId:'f'.repeat(64)}]) {
      const modified = [{...hops[0],...mutate},hops[1]];
      assert.equal((await post({...body,graphRoute:{asset,hops:modified}})).status,404);
    }
    assert.equal((await post({...body,baseVersion:2})).status,409);
    const res=await post(body);assert.equal(res.status,200);
    const view=await res.json();assert.equal(view.version,2);
    const path=view.document.paths[0];
    assert.deepEqual(path.hops.map(h=>[h.txId,h.reportId,h.timestamp]),hops.map((h,i)=>[h.txId,ids[i],h.time]));
    assert.equal(path.chain,chain);
    assert.equal((await (await post(body)).json()).document.paths[0].id,path.id);
    assert.equal(db.versions.length,2);assert.equal(original.paths,undefined);
  }
});

test('first graph version verifies all requested paths atomically and retries the same creation', async () => {
  const end = 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb';
  const secondId = id;
  const hops = [[tron,party],[party,end]].map(([from,to],i) => ({
    from,to,txId:String(i+1).repeat(64),time:Date.parse(stamp)+1000*i,units:'1000001',
  }));
  const reports = Object.fromEntries(hops.map((leg,i) => {
    const reportId = i ? secondId : checkId;
    return [reportId,{id:reportId,address:leg.from,chain:'tron',generatedAt:stamp,score:0,level:'low',flags:[],
      sources:[],facts:{historyStatus:'checked'},counterparties:[{address:leg.to,inUsdt:0,outUsdt:1.000001,flags:[]}],
      evidence:[{asset:'USDT',txId:leg.txId,timestamp:leg.time,amount:1.000001,amountUnits:leg.units,from:[leg.from],to:[leg.to],
        attribution:'direct',transfers:[{from:leg.from,to:leg.to,amount:1.000001}]}]}];
  }));
  const db=mockDatabase(),app=loadApp(db,{checkReports:reports});
  const route={asset:'USDT',hops};
  const body={id:'c4bd34cd-cd40-4507-973c-4f21adaf888d',title:'First version',addresses:[tron,party],graph:{positions:{},snapshotIds:[checkId,secondId],routes:[route,route]}};
  const post=input=>send(app.collection.POST,{method:'POST',body:input});
  const altered={...route,hops:[hops[0],{...hops[1],time:hops[1].time+1}]};
  assert.equal((await post({...body,graph:{...body.graph,routes:[route,altered]}})).status,404);
  assert.equal(db.versions.length,0);
  const res=await post(body);assert.equal(res.status,201,await res.text());
  assert.equal((await post(body)).status,201);
  assert.equal(db.versions.length,1);
  const paths=db.versions[0].document.paths;
  assert.equal(paths.length,1);
  assert.deepEqual(paths[0].hops.map(h=>[h.txId,h.reportId]),[[hops[0].txId,checkId],[hops[1].txId,secondId]]);
  assert.equal((await post({...body,graph:{...body.graph,routes:[]}})).status,409);
});

test('case edits keep pending routes through a rebase and commit layout and verified transfers in one version', async () => {
  const db = mockDatabase(), app = loadApp(db);
  const end = 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb';
  const hops = [[tron,party],[party,end]].map(([from,to],i) => ({
    from,to,txId:String(i+1).repeat(64),time:Date.parse(stamp)+1000*i,units:'1000001',
  }));
  const route = {asset:'USDT',hops};
  const base = { title:'Graph',notes:'',positions:{},addresses:[{chain:'tron',address:tron}],snapshots:[{
    chain:'tron',address:tron,id:checkId,checkedAt:stamp,graph:{ nodes:[tron,party,end].map(address=>({
      id:'a:'+address,address,type:'wallet',label:address,x:0,y:0,risk:'none',
    })),edges:hops.map((hop,i)=>({id:'leg'+i,kind:'transfer',asset:'USDT',source:'a:'+hop.from,target:'a:'+hop.to,
      transactions:[{txId:hop.txId,timestamp:hop.time,amount:1.000001,amountUnits:hop.units}]})) },
  }] };
  db.cases.push({id,owner_id:'alice',title:base.title,current_version:1});
  db.versions.push({case_id:id,version:1,document:base,created_at:stamp});
  const position = {['a:'+tron]:{x:203,y:-105}};
  const local = {...base, positions:position,pendingRoutes:[route]};
  const put = body => send(app.detail.PUT,{method:'PUT',body});
  const edit = {baseVersion:1, title:base.title,notes:'other edit',addresses:[tron],positions:{}};
  assert.equal((await put(edit)).status,200);
  const combined = {...edit,routes:[route],positions:position,attemptId:checkId};
  assert.equal((await put(combined)).status,409);
  const latest = db.versions.at(-1).document;
  const merged = app.draftMerge.mergeCaseDraft(base,local,latest,{}).document;
  assert.deepEqual(merged.pendingRoutes,[route]);assert.deepEqual(merged.positions,position);assert.equal(merged.notes,'other edit');
  const retry = {...combined,baseVersion:2};
  const stale = {...route,hops:[{...hops[0],units:'1'},hops[1]]};
  assert.equal((await put({...retry,routes:[stale]})).status,404);assert.equal(db.versions.length,2);
  const saved = await (await put(retry)).json();assert.equal(saved.version,3);assert.deepEqual(saved.document.positions,position);
  assert.equal(saved.document.paths.length,1);assert.deepEqual(saved.document.paths[0].hops.map(h=>h.txId),hops.map(h=>h.txId));
  assert.equal(saved.document.notes,'other edit');assert.equal(saved.document.pendingRoutes,undefined);
  assert.equal((await (await put(retry)).json()).confirmedVersion,3);
  assert.equal(app.draftMerge.mergeCaseDraft(base,local,saved.document,{}).document.pendingRoutes,undefined);
  assert.equal(db.versions.length,3);assert.equal(latest.paths,undefined);assert.deepEqual(latest.positions,{});
});

test('an unconfirmed case edit survives reload with its original payload and keeps only later edits after confirmation', () => {
  const { browserDraft: drafts } = loadApp(mockDatabase());
  const base = { title:'Case', notes:'', addresses:[{ chain:'tron', address:tron }], snapshots:[], positions:{} };
  const fields = { addressText:tron, nextAddress:'', snapshotInput:'', naming:false };
  const first = drafts.captureCaseDraft({...base, notes:'first'}, base, 1, fields);
  const sent = drafts.submittedCaseEdit(first, id);
  const snapped = { ...base, notes:'first', addresses:[...base.addresses,{chain:'bitcoin',address:btc}] };
  const edited = drafts.captureCaseDraft({...base, notes:'second', positions:{selected:{x:1,y:2}}}, base, 1, fields);
  edited.submitted = sent;
  let value = null;
  const disk = { getItem:()=>value, setItem:(_key,row)=>{value=row;}, removeItem:()=>{value=null;} };
  drafts.openBrowserCaseDraft('case',{browser:disk}).write(edited);
  const restored = drafts.openBrowserCaseDraft('case',{browser:disk}).data;
  assert.deepEqual(JSON.parse(JSON.stringify(drafts.caseEditRequest(restored.submitted))),JSON.parse(JSON.stringify(drafts.caseEditRequest(sent))));
  const next = drafts.followingCaseDraft(restored, restored.submitted, snapped, 2);
  assert.equal(next.baseVersion,2);
  assert.equal(next.editable.notes,'second');
  assert.deepEqual(next.editable.positions,edited.editable.positions);
  assert.equal(next.fields.addressText,[tron,btc].join('\n'));
  assert.equal(next.submitted,undefined);
  assert.equal(drafts.followingCaseDraft(first,sent,snapped,2),undefined);
});

test('transaction mentions preserve the exact snapshot, both roles and owner across pages', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const app = loadApp(db, { historyCalls });
  for (const [chain, address] of [['tron', tron], ['bitcoin', btc]]) {
    const search = async page => (await app.addressHistory.GET(new Request(
      'https://wallet.example/api/address-history?' + new URLSearchParams({ address, page, source: 'transactions' }),
      { headers: { authorization: 'alice' } }))).json();
    const sender = chain === 'tron' ? {transfers:[{from:address,to:party}]} : {inputs:[{kind:'previous_output',address}]};
    const both = chain === 'tron' ? {transfers:[...sender.transfers,{from:party,to:address}]} : {...sender,outputs:[{address}]};
    const row = {owner_id:'alice',chain,observed_at:stamp,tx_id:'f'.repeat(64),result:{transaction:both}};
    db.transactionAnalyses.push({...row,id:'00',owner_id:'bob'}, {...row,id:'01',result:{transaction:{},screening:{address}}});
    for(let i=10;i<=40;i++)db.transactionAnalyses.push({...row,id:String(i),result:{transaction:i===10||i===40?both:sender}});
    const first=await search(0),second=await search(1);
    assert.equal(first.more,true);
    assert.equal(first.transactions.length,30);
    assert.equal(first.transactions[0].id,'10');
    assert.equal(first.transactions[1].roles.length,1);
    assert.deepEqual(first.transactions[0].roles,chain==='tron'?['sender','recipient']:['input','output']);
    assert.deepEqual(second.transactions,[{...first.transactions[0],id:'40'}]);
    assert.equal(second.more,false);
  }
  assert.deepEqual(historyCalls,[]);
});

test('Travel Rule cancellation and resend preserve TRON and BTC attempts, isolate late replies and reset deadlines', () => {
  const {travelDemo:demo,travelSync:sync} = loadApp(mockDatabase());
  for (const transfer of demo.demoTransferIds) {
    let state=demo.initialDemoState();
    const act=action=>state=sync.updateDemo(state,{...action,transfer},'2026-12-03T00:00:00Z');
    const current=()=>demo.demoTransferProgress(state,transfer);
    assert.equal(sync.demoAction.safeParse({type:'cancel',transfer,reason:'other'}).success,false);
    act({type:'reply',mode:'self_hosted'});
    const reference=demo.demoTransfers[transfer].recipient.reference;
    act({type:'add',reference});
    act({type:'cancel',reason:'incorrect'});
    const closed=state;
    assert.equal(current().status,'cancelled');
    assert.equal(act({type:'reply',mode:'matching'}),closed);
    assert.equal(act({type:'cancel',reason:'duplicate'}),closed);
    assert.equal(act({type:'advance',amount:'deadline'}),closed);
    act({type:'verify',reference,confirmed:true});
    assert.equal(current().status,'cancelled');
    act({type:'resend'});
    assert.equal(current().attempt,2);
    assert.equal(current().replyMode,undefined);
    assert.equal(current().remainingHours,24);
    for(let i=0;i<22;i++)act({type:'advance',amount:'hour'});
    assert.equal(current().remainingHours,2);
    act({type:'reply',mode:'mismatch'});
    act({type:'resend'});
    assert.equal(current().attempt,3);
    assert.equal(current().remainingHours,24);
    act({type:'advance',amount:'deadline'});
    assert.equal(current().status,'no_response');
    act({type:'resend'});
    act({type:'reply',mode:'matching'});
    const complete=state;
    assert.equal(act({type:'resend'}),complete);
    assert.equal(act({type:'cancel',reason:'withdrawn'}),complete);
    state=demo.readDemoState(JSON.stringify(complete));
    assert.equal(current().attempt,4);
    assert.equal(current().status,'matched');
    assert.equal(state.history[transfer][1].event.reason,'incorrect');
    assert.deepEqual(state.history[transfer].map(x=>x.event.type),['reply','cancel','resend','reply','resend','deadline','resend','reply']);
    const other=demo.demoTransferIds.find(id=>id!==transfer);
    assert.equal(demo.demoTransferProgress(state,other).attempt,1);
  }
});

test('Travel Rule directory isolates networks, unavailable providers, silence and overdue reviews', () => {
  const {travelDemo:demo,travelSync:sync}=loadApp(mockDatabase());
  for(const transfer of demo.demoTransferIds){
    let state=demo.initialDemoState();
    const act=action=>state=sync.updateDemo(state,{transfer,...action},'2026-12-03T00:00:00Z');
    const select=provider=>act({type:'vasp',provider});
    const progress=()=>demo.demoTransferProgress(state,transfer);
    const incompatible=transfer.includes('BTC')?'VASP-D04':'VASP-D05';
    const initial=state;
    assert.equal(select(incompatible),initial);
    assert.equal(sync.demoAction.safeParse({type:'vasp',provider:'invalid',transfer}).success,false);
    select(null);assert.equal(progress().status,'vasp_missing');
    select('VASP-D02');assert.equal(progress().status,'vasp_offline');
    const blocked=state;
    assert.equal(act({type:'reply',mode:'matching'}),blocked);
    assert.equal(act({type:'advance',amount:'deadline'}),blocked);
    assert.equal(act({type:'resend'}),blocked);
    const silent=select('VASP-D03');
    assert.equal(act({type:'reply',mode:'matching'}),silent);
    act({type:'advance',amount:'deadline'});
    state=demo.readDemoState(JSON.stringify(state));
    assert.equal(progress().status,'no_response');
    assert.equal(progress().provider,'VASP-D03');
    act({type:'resend'});
    assert.equal(progress().provider,undefined);
    select('VASP-D01');act({type:'reply',mode:'mismatch'});
    const review=state;assert.equal(select(null),review);
    act({type:'advance',amount:'deadline'});
    assert.equal(progress().status,'expired');
    assert.equal(progress().provider,'VASP-D01');
  }
});

test('Travel Rule snapshots deadlines and timeout handling for each attempt on both chains', () => {
  const {travelDemo:demo,travelSync:sync}=loadApp(mockDatabase());
  for(const hours of [0,169,1.5,"6"]) assert.equal(sync.demoAction.safeParse({type:"policy",policy:{hours,timeout:"hold"}}).success,false);
  for(const transfer of demo.demoTransferIds){
    let state=demo.initialDemoState();
    const act=action=>state=sync.updateDemo(state,sync.demoAction.parse(action),'2026-12-03T00:00:00Z');
    const progress=()=>demo.demoTransferProgress(state,transfer);
    act({type:"policy",policy:{hours:6,timeout:"hold"}});
    assert.equal(progress().remainingHours,24);
    act({type:"resend",transfer});
    act({type:"policy",policy:{hours:2,timeout:"record"}});
    state=demo.readDemoState(JSON.stringify(state));
    assert.equal(progress().remainingHours,6);
    act({type:"advance",transfer,amount:"deadline"});
    assert.equal(progress().status,"held");
    assert.equal(demo.transferHistory(state,transfer).at(-1).event.outcome,"no_response");
    const held=state;
    assert.equal(act({type:"reply",transfer,mode:"matching"}),held);
    act({type:"cancel",transfer,reason:"duplicate"});
    assert.equal(progress().status,"cancelled");
    act({type:"resend",transfer});
    assert.equal(progress().remainingHours,2);
    act({type:"advance",transfer,amount:"deadline"});
    assert.equal(progress().status,"no_response");
  }
});

test('demo inbound rules use exact asset units and the policy saved with each attempt', () => {
  const {travelDemo:demo,travelSync:sync}=loadApp(mockDatabase());
  for(const transfer of demo.demoTransferIds){
    const btc=transfer.includes('BTC');
    const key=btc?'minimumBTC':'minimumUSDT';
    let state=demo.initialDemoState();
    const act=action=>state=sync.updateDemo(state,sync.demoAction.parse(action),'2026-12-03T00:00:00Z');
    const rules=(minimum,nameMatch,inbound)=>act({type:'policy',policy:{hours:6,timeout:'hold',[key]:minimum,nameMatch,inbound}});
    const status=()=>demo.demoTransferProgress(state,transfer).status;
    rules(btc?'0.01500001':'250.000001','exact','manual');
    act({type:'resend',transfer});
    assert.equal(status(),'below_threshold');
    act({type:'approve',transfer});
    assert.equal(status(),'below_threshold');
    rules(btc?'0.015':'250','exact','auto');
    act({type:'restart',transfer});
    act({type:'reply',transfer,mode:'name_format'});
    assert.equal(status(),'mismatch');
    rules('0','normalized','manual');
    assert.equal(status(),'mismatch');
    act({type:'resend',transfer});
    act({type:'reply',transfer,mode:'mismatch'});
    assert.equal(status(),'mismatch');
    act({type:'reply',transfer,mode:'name_format'});
    state=demo.readDemoState(JSON.stringify(state));
    assert.equal(status(),'manual_review');
    act({type:'approve',transfer});
    assert.equal(status(),'matched');
  }
});

test('Wallet Book holder changes reset verification and removing an entry preserves transfer history', () => {
  const {travelDemo:demo,travelSync:sync}=loadApp(mockDatabase());
  for(const id of demo.demoTransferIds) {
    let state=demo.initialDemoState();
    const reference=demo.demoTransfers[id].recipient.reference;
    const act=action=>state=sync.updateDemo(state,sync.demoAction.parse(action),'2026-12-03T00:00:00Z');
    act({type:'add',reference});act({type:'verify',reference,confirmed:true});
    act({type:'holder',reference,holder:{kind:'organization',name:' Example Demo '}});
    const entry=()=>state.wallets.find(wallet=>wallet.reference===reference);
    assert.equal(entry().confirmed,false);
    assert.equal(entry().holder.name,'Example Demo');
    act({type:'verify',reference,confirmed:true});
    act({type:'holder',reference,holder:{kind:'organization',name:'Example Demo'}});
    assert.equal(entry().confirmed,true);
    act({type:'reply',transfer:id,mode:'self_hosted'});
    act({type:'remove_wallet',reference});
    assert.equal(entry(),undefined);
    assert.equal(demo.demoTransferProgress(state,id).status,'matched');
    act({type:'add',reference});
    assert.equal(entry().confirmed,false);
    assert.equal(entry().holder,undefined);
  }
});

test('manual Wallet Book registration checks network and checksum, deduplicates and retains owner edits', async () => {
  const {travelDemo:demo,travelSync:sync,travelWorkspace:api}=loadApp(mockDatabase());
  for(const [chain,address] of [['tron','TWghcrYS13927Lf45hsKCRAdj3MrJaS2tH'],['bitcoin','1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa']]){
    const action={type:'register_wallet',location:{chain,address},holder:{kind:'person',name:'Demo'}};
    const post=location=>send(api.POST,{method:'POST',owner:'alice',body:{type:'edit',revision:0,action:{...action,location}}});
    assert.equal((await post({chain,address:address.slice(0,-1)+'X'})).status,400);
    assert.equal((await post({chain:chain==='tron'?'bitcoin':'tron',address})).status,400);
    let state=demo.initialDemoState();
    const act=a=>state=sync.updateDemo(state,sync.demoAction.parse(a),'2026-12-03T00:00:00Z');
    const once=act(action);
    assert.equal(act({...action,holder:{kind:'organization',name:'Different'}}),once);
    assert.equal(state.wallets.at(-1).holder.name,'Demo');
    act({type:'verify',reference:address,confirmed:true});
    state=demo.readDemoState(JSON.stringify(state));
    assert.equal(state.wallets.at(-1).confirmed,true);
    act({type:'holder',reference:address,holder:{name:'Updated',kind:'organization'}});
    assert.equal(state.wallets.at(-1).confirmed,false);
    act({type:'remove_wallet',reference:address});
    assert.equal(state.wallets.some(entry=>entry.reference===address),false);
  }
});

test('manual approval of a self-hosted wallet requires current verification at decision time', () => {
  const {travelDemo:demo,travelSync:sync}=loadApp(mockDatabase());
  for(const transfer of demo.demoTransferIds) {
    const reference=demo.demoTransfers[transfer].recipient.reference;
    for(const invalidate of [{type:'remove_wallet',reference},{type:'verify',reference,confirmed:false},
      {type:'holder',reference,holder:{name:'Changed',kind:'person'}}]) {
      let state=demo.initialDemoState();
      const act=action=>state=sync.updateDemo(state,sync.demoAction.parse(action),'2026-12-03T00:00:00Z');
      const status=()=>demo.demoTransferProgress(state,transfer).status;
      act({type:'policy',policy:{hours:24,timeout:'record',inbound:'manual'}});
      act({type:'resend',transfer});act({type:'add',reference});act({type:'verify',reference,confirmed:true});
      act({type:'reply',transfer,mode:'self_hosted'});assert.equal(status(),'manual_review');
      act(invalidate);act({type:'approve',transfer});assert.equal(status(),'wallet_review');
      act({type:'add',reference});act({type:'verify',reference,confirmed:true});
      assert.equal(status(),'manual_review');
      act({type:'approve',transfer});assert.equal(status(),'matched');
    }
  }
});

test('saved tier weights round-trip independently of the original snapshot and keep informational labels at zero', () => {
  const { DEFAULT_RISK_PROFILE, savedRiskProfile, previewCaseRisk, versionedRiskProfile, sameRiskParameters, caseRiskExposure } = loadApp(mockDatabase());
  const tiers = { high: 65, medium: 40, low: 10 };
  const profile = { ...DEFAULT_RISK_PROFILE, ofacWeight: 85, tiers, critical: 90 };
  const method = versionedRiskProfile(profile);
  assert.equal(method.version, 'case-risk-v3');
  assert.deepEqual(savedRiskProfile.parse(JSON.parse(JSON.stringify(method))).parameters, profile);
  assert.equal(sameRiskParameters(profile, {...profile, tiers: {...tiers, low: 11}}), false);
  for (const chain of ['tron', 'bitcoin']) {
    const flag = (code, severity) => ({code,severity,params:{}});
    const report = {chain, address:'root', facts:{}, flags:[flag('OFAC_SDN_MATCH','high'),flag('NEW_ADDRESS','medium'),flag('SERVICE_MATCH','info')],score:97};
    const snapshot = structuredClone(report);
    const result = previewCaseRisk(report, caseRiskExposure(undefined,report), profile);
    assert.deepEqual(result.factors.map(row => row.points), [85,40,0]);
    assert.equal(result.score,91);
    assert.equal(result.level,'critical');
    assert.equal(previewCaseRisk(report,[],DEFAULT_RISK_PROFILE).score,97);
    assert.deepEqual(snapshot, report);
    for (const invalid of [{high:86,medium:40,low:10},{high:65,medium:66,low:10},{high:65,medium:40,low:-1}]) {
      assert.equal(previewCaseRisk(report,[],{...profile,tiers:invalid}),null);
      assert.equal(savedRiskProfile.safeParse({...method,parameters:{...profile,tiers:invalid}}).success,false);
    }
    const retained={...report,flags:[flag('OFAC_COUNTERPARTY','high')]};
    assert.equal(previewCaseRisk(retained,[],profile).retainedWeight,90);
  }
});

test('multi-intermediary exposure uses chronological saved transfers in one asset on both networks', () => {
  const { caseRiskExposure, previewCaseRisk, DEFAULT_RISK_PROFILE, savedRiskProfile, versionedRiskProfile } = loadApp(mockDatabase());
  const profile = { ...DEFAULT_RISK_PROFILE, ofacWeight:80, tiers:{high:70,medium:40,low:15}, extended:0.15 };
  assert.equal(savedRiskProfile.safeParse(versionedRiskProfile(profile)).success,true);
  assert.equal(previewCaseRisk({flags:[]},[],{...profile,extended:1}),null);
  for (const chain of ['tron','bitcoin']) {
    const asset = chain === 'tron' ? 'USDT' : 'BTC';
    const root = {chain,address:'root',facts:{historyStatus:'checked'},flags:[]};
    const listed = {...root,address:'listed',flags:[{code:'OFAC_SDN_MATCH',evidence:[{kind:'ofac',address:'listed',uid:7}]}]};
    for (const incoming of [false,true]) {
      const sequence = incoming ? ['listed','b','a','root'] : ['root','a','b','listed'];
      const paths = sequence.slice(1).map((to,i)=>({chain,criteria:{asset},hops:[{
        from:sequence[i],to,amount:1,timestamp:(i+1)*100,txId:'hash'+i
      }]}));
      const doc = {addresses:[root,listed],deepChecks:[root,listed],paths:[...paths].reverse()};
      const get = paths => caseRiskExposure({...doc,paths}, root, true);
      const [result] = get(doc.paths);
      assert.deepEqual(result,{kind:'extended',asset,address:'listed',uid:7,path:sequence,txIds:['hash0','hash1','hash2']});
      assert.deepEqual(caseRiskExposure(doc,root),[]);
      assert.equal(previewCaseRisk(root,[result],profile).score,12);
      assert.equal(previewCaseRisk(root,[result],DEFAULT_RISK_PROFILE).score,0);
      for (const change of [{timestamp:null},{timestamp:100},{timestamp:400},{amount:0},{txId:'hash0'}]) {
        const edited=structuredClone(paths);Object.assign(edited[1].hops[0],change);
        assert.deepEqual(get(edited),[]);
      }
      const mixed=structuredClone(paths);mixed[1].criteria.asset=chain==='tron'?'TRX':'USDT';
      assert.deepEqual(get(mixed),[]);
      assert.deepEqual(caseRiskExposure({...doc,deepChecks:[root]},root,true),[]);
    }
  }
});

test('case transfer USD quotes validate provenance, round in base units and survive version and import', async () => {
  const historyCalls = [];
  const app = loadApp(mockDatabase(), { historyCalls, renderer: await import('@react-pdf/renderer') });
  const base = { title: 'USD quote', notes: '', addresses: [tron, btc], positions: {} };
  const quote = { rate: '30500.123456789', units: '12345678', source: 'https://example.com/archive',
    transferAt: '2026-12-01T12:00:00.000Z', asOf: '2026-12-01T10:55:00.000Z' };
  assert.equal(app.valuation.transferUsdLabel('USDT', { ...quote, units: '1', rate: '1' }, true), '< 0,01 USD');
  const note = { id: checkId, text: 'BTC valuation', x: 40, y: 80, transfer: { asset: 'BTC', from: btc, to: '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', txId: 'a'.repeat(64) }, usdQuote: quote };
  for (const change of [{ rate: '0.0' }, { rate: '1e3' }, { asOf: '2026-12-01T12:00:01Z' }, { asOf: '2026-11-30T23:59:59Z' },
    { source: 'javascript:alert(1)' }, { source: 'https://private:pass@example.com' }, { units: '-1' }]) {
    assert.equal(app.valuation.transferUsdQuote.safeParse({ ...quote, ...change }).success, false);
  }
  assert.equal(app.valuation.transferUsdAmount('BTC', quote), '3765.45');
  assert.equal(app.valuation.transferUsdAmount('TRX', { ...quote, units: '1000000', rate: '1.005' }), '1.01');
  assert.equal(app.valuation.transferUsdAmount('USDT', { ...quote, units: '1000000000000000000000000', rate: '0.9876' }), '987600000000000000.00');
  assert.equal((await send(app.collection.POST, { method: 'POST', body: { ...base, id, graph: { positions: {}, snapshotIds: [], annotations: [note] } } })).status, 201);
  const edit = { ...note, usdQuote: { ...quote, rate: '2.34' } };
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...base, baseVersion: 1, annotations: [edit] } })).status, 200);
  for (const [i, expected] of [note, edit].entries()) {
    const view = await (await send(app.detail.GET, { version: i+1 })).json();
    assert.deepEqual(view.document.annotations, [expected]);
    const packet = await (await app.dossier.GET(new Request('https://wallet.example/api/cases/'+id+'/dossier?version='+(i+1)+'&format=json',
      { headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) })).json();
    assert.deepEqual((await app.graphImport.parseGraphImport(JSON.stringify(packet))).document.annotations, [expected]);
  }
  assert.deepEqual(historyCalls, []);
});
