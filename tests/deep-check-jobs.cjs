/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

function load(file, imports) {
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const target = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => imports[name] ?? require(name), target, target.exports);
  return target.exports;
}

const caseId = '80700000-0000-4000-8000-000000000010';
const ids = ['80700000-0000-4000-8000-000000000011', '80700000-0000-4000-8000-000000000012'];
const runs = [{ runId: ids[0], address: 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm' },
  { runId: ids[1], address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }];

test('deep-check start persists both jobs before acknowledging and starts work after the response', async () => {
  const scheduled = [];
  const calls = [];
  const records = runs.map(run => ({ id: run.runId, address: run.address, state: 'queued' }));
  const errors = { foreign: 'not_found', outsider: 'sign_in' };
  const db = {
    async rpc(name, args) {
      calls.push([name, args]);
      return { data: args.p_owner === 'foreign' ? { error: errors.foreign } : { ids } };
    },
    from() { return { select() { return this; }, eq() { return this; }, async in() { return { data: records }; } }; },
  };
  const routes = load('app/api/cases/[id]/deep-check/jobs/route.ts', {
    '@/lib/cases/check-request': load('lib/cases/check-request.ts', {}),
    'next/server': { after: fn => scheduled.push(fn) },
    '@/lib/api/owner-route': {
      readJsonBody: request => request.json(), privateJson: (body, status = 200) => Response.json(body, { status }),
      ownerRoute: (request, _route, action) => request.headers.has('Authorization')
        ? action(request.headers.get('Authorization')) : Response.json({ error: errors.outsider }, { status: 401 }),
    },
    '@/lib/cases/deep-check-worker': { deepCheckJobFields: '*', processDeepChecks: ids => calls.push(['worker', ids]) },
    '@/lib/rate-limit': { LIMITS: {}, rateLimit: () => ({ ok: true }) },
    '@/lib/storage/server': { storageClient: () => db },
  });
  const start = (owner, items) => routes.POST(new Request('http://localhost', {
    method: 'POST', headers: owner ? { Authorization: owner } : {}, body: JSON.stringify({ runs: items }),
  }), { params: Promise.resolve({ id: caseId }) });
  assert.equal((await start('', runs)).status, 401);
  assert.equal((await start('foreign', runs)).status, 404);
  assert.equal((await start('owner', [runs[0], runs[0]])).status, 400);
  const callsBefore = calls.length;
  for (const change of [
    { period: { from: '2025-02-29', to: '2025-03-01' } },
    { period: { from: '2025-03-02', to: '2025-03-01' } },
    { period: { from: '2025-03-02', to: '9999-12-31' } },
    { asset: 'BTC' }, { asset: 'ETH' },
  ]) {
    const result = await start('owner', [{ ...runs[0], ...change }]);
    assert.equal(result.status, 400);
    assert.equal((await result.json()).error, change.period ? 'invalid_period' : 'invalid_asset');
  }
  assert.equal(calls.length, callsBefore);
  assert.equal(scheduled.length, 0);
  const response = await start('owner', runs);
  assert.equal(response.status, 202);
  assert.deepEqual((await response.json()).jobs, records);
  assert.deepEqual(calls.at(-1), ['enqueue_wallet_deep_checks', {
    p_owner: 'owner', p_case: caseId, p_runs: runs.map(run => ({ id: run.runId, address: run.address })),
  }]);
  assert.equal(scheduled.length, 1);
  await scheduled[0]();
  assert.deepEqual(calls.at(-1), ['worker', ids]);
});

test('worker records leased phases and persists one result per network, with an explicit unavailable failure', async () => {
  const calls = [], visited = [], claims = new Map(runs.map((run, index) => [run.runId, {
    id: run.runId, address: run.address, chain: index ? 'bitcoin' : 'tron', lease_id: 'lease-' + index, owner_id: 'owner', case_id: caseId,
  }]));
  const db = {
    async rpc(name, args) {
      calls.push([name, args]);
      if (name !== 'claim_wallet_deep_check') return { data: true };
      const job = claims.get(args.p_id);
      claims.delete(args.p_id);
      return { data: job };
    },
    from() { return { update(patch) { calls.push(['phase', patch.state]); return this; }, eq() { return this; }, async gt() { return {}; } }; },
  };
  const { processDeepChecks } = load('lib/cases/deep-check-worker.ts', {
    'server-only': {}, '@/lib/storage/server': { storageClient: () => db },
    '@/lib/cases/server': { readCase: async () => ({ document: { addresses: [
      { address: runs[0].address, chain: 'tron' }, { address: runs[1].address, chain: 'bitcoin' },
    ] } }) },
    '@/lib/risk/engine': { buildDeepReport: async (address, chain, onAnalyze) => {
      visited.push([address, chain]);
      onAnalyze();
      if (chain === 'bitcoin') throw new Error('provider');
      return { address, chain, complete: false };
    } },
  });
  await processDeepChecks([...ids, ...ids]);
  assert.deepEqual(visited, [[runs[0].address, 'tron'], [runs[1].address, 'bitcoin']]);
  assert.deepEqual(calls.filter(([type]) => type === 'phase').map(([, state]) => state), ['analyze', 'save', 'analyze']);
  assert.deepEqual(calls.filter(([type]) => type === 'finish_wallet_deep_check').map(([, args]) => args), [
    { p_id: ids[0], p_lease: 'lease-0', p_report: { address: runs[0].address, chain: 'tron', complete: false, id: ids[0] }, p_error: null },
    { p_id: ids[1], p_lease: 'lease-1', p_report: null, p_error: 'unavailable' },
  ]);
});

test('stopped history is read through the job and case of the signed-in owner', async () => {
  const records = [{ id: ids[0], case_id: caseId, owner_id: 'owner', state: 'stopped',
    checkpoint_rows: [{ txId: '1'.repeat(64), amountUnits: '123456', direction: 'incoming' }] }];
  let outcome = 'stopped';
  const calls = [];
  const routes = load('app/api/cases/[id]/deep-check/jobs/[runId]/route.ts', {
    '@/lib/api/owner-route': {
      privateJson: (body, status = 200) => Response.json(body, { status }),
      ownerRoute: (request, _route, action) => request.headers.has('Authorization')
        ? action(request.headers.get('Authorization')) : Response.json({}, { status: 401 }),
    },
    '@/lib/storage/server': { storageClient: () => ({
      async rpc(name, args) { calls.push([name, args]); return { data: outcome }; },
      from(table) {
        assert.equal(table, 'wallet_deep_check_jobs');
        let items = records;
        return {
          select(fields) { assert.equal(fields, 'checkpoint_rows'); return this; },
          eq(key, value) { items = items.filter(row => row[key] === value); return this; },
          async maybeSingle() { return { data: items[0] }; },
        };
      },
    }) },
  });
  const request = (method, owner, id = caseId, runId = ids[0]) => routes[method](new Request('http://localhost', {
    method, headers: owner ? { Authorization: owner } : {},
  }), { params: Promise.resolve({ id, runId }) });
  assert.equal((await request('PATCH', null)).status, 401);
  assert.equal((await request('PATCH', 'owner', caseId, 'invalid')).status, 404);
  assert.deepEqual(calls, []);
  assert.equal((await request('PATCH', 'owner')).status, 200);
  assert.deepEqual(calls[0], ['stop_wallet_deep_check', { p_owner: 'owner', p_case: caseId, p_id: ids[0] }]);
  outcome = 'already_finished';
  assert.equal((await request('PATCH', 'owner')).status, 409);
  assert.equal((await request('GET', 'foreign')).status, 404);
  assert.equal((await request('GET', 'owner', ids[1])).status, 404);
  assert.deepEqual((await (await request('GET', 'owner')).json()).rows, records[0].checkpoint_rows);
  records[0].state = 'collect';
  assert.equal((await request('GET', 'owner')).status, 404);
});

test('legacy stopped history is verified before a continued report can be committed', async () => {
  const original = { txId: '9'.repeat(64), amountUnits: '150001', direction: 'incoming', timestamp: 2000 };
  for (const scenario of ['verified', 'changed', 'shorter']) {
    const committed = [], pages = [];
    const db = {
      async rpc(name, args) {
        if (name === 'claim_wallet_deep_check') return { data: {
          id: ids[1], lease_id: 'lease', case_id: caseId, owner_id: 'owner', address: runs[0].address, chain: 'tron',
          resume_of: ids[0], history_cutoff: '2026-12-01T00:00:00Z', history_cursor: null, checkpoint_step: 2, checkpoint_rows: [original],
        } };
        if (name === 'save_wallet_history_page') pages.push(args.p_step);
        else if (name === 'finish_wallet_deep_check') committed.push(args);
        else assert.fail(name);
        return { data: true };
      },
      from() { return { update() { return this; }, eq() { return this; }, async gt() { return {}; } }; },
    };
    const { processDeepCheck } = load('lib/cases/deep-check-worker.ts', {
      'server-only': {}, '@/lib/storage/server': { storageClient: () => db },
      '@/lib/cases/server': { readCase: async () => ({ document: { addresses: [{ address: runs[0].address, chain: 'tron' }] } }) },
      '@/lib/risk/engine': { buildDeepReport: async (address, chain, analyze, record, scope) => {
        assert.equal(scope.resumed, true);
        await record(1, [], { chain, pageDigests: ['first'], hasNext: true });
        if (scenario !== 'shorter') await record(2, [{ ...original, amountUnits: scenario === 'changed' ? '150000' : original.amountUnits }],
          { chain, pageDigests: ['first','second'], hasNext: false });
        analyze();
        return { address, chain, complete: true };
      } },
    });
    await processDeepCheck(ids[1]);
    assert.equal(committed.length, 1);
    assert.deepEqual(pages, scenario === 'verified' ? [1,2] : [1]);
    if (scenario === 'verified') assert.equal(committed[0].p_report.id, ids[1]);
    else {
      assert.equal(committed[0].p_report, null);
      assert.equal(committed[0].p_error, 'history_changed');
    }
  }
});
