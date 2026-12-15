/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const target = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => dependencies[name] ?? require(name), target, target.exports);
  return target.exports;
}
const demo = load('lib/onboarding/demo-review.ts');
const workflows = load('lib/onboarding/review-workflow.ts');
const take = (app, progress, action) => demo.applyDemoReview(app, progress, action, demo.actionReasons[action][0]);

test('KYC and KYB can accept new evidence before approval, and reopen a decision with that evidence', () => {
  for (const id of ['DEMO-KYC-102', 'DEMO-KYB-202']) {
    const app = demo.findDemoApplication(id);
    assert.equal(take(app, demo.initialReview, 'approve'), undefined);
    const opened = take(app, demo.initialReview, 'start');
    assert.equal(take(app, opened, 'approve'), undefined);
    assert.equal(demo.applyDemoReview(app, opened, 'request_info', 'checks_complete'), undefined);
    const waiting = take(app, opened, 'request_info');
    assert.equal(waiting.status, 'waiting');
    const replied = take(app, waiting, 'receive_demo');
    assert.equal(replied.evidence_received, true);
    assert.ok(demo.applicationChecks(app, true).every(check => check.state === 'pass'));
    const approved = take(app, replied, 'approve');
    assert.equal(approved.status, 'approved');
    assert.equal(take(app, approved, 'reject'), undefined);
    const reopened = take(app, approved, 'reopen');
    assert.deepEqual(reopened, { status: 'reviewing', evidence_received: true });
  }
});

test('a synthetic reply does not resolve conflicting identity or ownership details', () => {
  for (const id of ['DEMO-KYC-103', 'DEMO-KYB-203']) {
    const app = demo.findDemoApplication(id);
    const opened = take(app, demo.initialReview, 'start');
    const replied = take(app, take(app, opened, 'request_info'), 'receive_demo');
    assert.equal(take(app, replied, 'approve'), undefined);
    assert.equal(take(app, replied, 'request_info'), undefined);
    assert.equal(take(app, replied, 'reject').status, 'rejected');
  }
  assert.equal(demo.findDemoApplication('DEMO-KYC-103', 'kyb'), undefined);
  assert.equal(demo.findDemoApplication('__proto__'), undefined);
});

test('review API rejects outside data, guards owner state, and replays a committed decision idempotently', async () => {
  const rows = [];
  const versions = [];
  const db = {
    from() {
      const filters = new Map();
      return {
        select() { return this; }, eq(key, value) { filters.set(key, value); return this; }, order() { return this; },
        limit() { return this; }, async maybeSingle() {
          return { data: rows.findLast(row => [...filters].every(([key, value]) => row[key] === value)) ?? null };
        },
      };
    },
    async rpc(name, args) {
      if (name === 'latest_wallet_demo_reviews') return { data: rows.filter(row => row.owner_id === args.p_owner).slice(-1) };
      const { p_owner, p_application, p_id, p_expected, p_status, p_action, p_reason, p_evidence_received, p_workflow_version, p_steps, p_step } = args;
      rows.push({ owner_id: p_owner, application_id: p_application, id: p_id, revision: p_expected + 1,
        status: p_status, action: p_action, reason: p_reason, evidence_received: p_evidence_received,
        workflow_version: p_workflow_version, confirmed_steps: p_steps, step_id: p_step });
      return { data: 'saved' };
    },
  };
  const response = (payload, status = 200) => Response.json(payload, { status });
  const api = load('app/api/review/route.ts', {
    '@/lib/cases/server': {
      caseBody: req => req.json(), caseResponse: response,
      caseRequest: (req, action) => req.headers.has('authorization') ? action(req.headers.get('authorization')) : response({ error: 'sign_in' }, 401),
    },
    '@/lib/onboarding/demo-review': demo, '@/lib/storage/server': { storageClient: () => db },
    '@/lib/onboarding/review-workflow': workflows,
    '@/lib/onboarding/workflow-server': {
      readReviewWorkflows: async (owner, kind, version) => [
        versions.findLast(item => item.owner === owner && item.kind === kind && (version === undefined || version === item.version))
          ?? workflows.defaultReviewWorkflow(kind),
      ],
    },
  });
  const first = { application: 'DEMO-KYC-101', id: randomUUID(), expected: 0, action: 'start', reason: 'accepted_for_review' };
  const post = (payload, owner = 'analyst') => api.POST(new Request('https://example.test/api/review', {
    method: 'POST', headers: owner ? { authorization: owner } : {}, body: JSON.stringify(payload),
  }));
  assert.equal((await post(first, '')).status, 401);
  assert.equal((await post({ ...first, extra: 'ignored data' })).status, 400);
  assert.equal((await post({ ...first, application: 'DEMO-KYC-999' })).status, 400);
  assert.equal((await post({ ...first, action: 'approve', reason: 'checks_complete' })).status, 409);
  assert.equal((await post(first)).status, 200);
  versions.push({ owner: 'analyst', kind: 'kyc', version: 1, steps: ['address', 'identity', 'details'] });
  const approved = await post({ ...first, id: randomUUID(), expected: 1, action: 'approve', reason: 'checks_complete' });
  assert.equal((await approved.json()).event.status, 'approved');
  assert.equal((await (await post(first)).json()).event.revision, 1);
  assert.equal((await post({ ...first, id: randomUUID() })).status, 409);
  assert.equal(rows.length, 2);
  const second = { ...first, application: 'DEMO-KYC-102', id: randomUUID() };
  assert.equal((await post(second)).status, 409);
  assert.equal((await (await post({ ...second, workflowVersion: 1 })).json()).event.workflow_version, 1);
  versions.push({ owner: 'analyst', kind: 'kyc', version: 2, steps: ['details', 'identity', 'address'] });
  const ask = { ...second, id: randomUUID(), expected: 1, action: 'request_info', reason: 'missing_evidence' };
  assert.equal((await post({ ...ask, workflowVersion: 2 })).status, 409);
  assert.equal((await post({ ...ask, workflowVersion: 1 })).status, 200);
  const foreign = await api.GET(new Request('https://example.test/api/review', { headers: { authorization: 'foreign' } }));
  assert.deepEqual((await foreign.json()).current, []);
});

test('custom KYC and KYB workflows require ordered confirmations and retain evidence on reopen', () => {
  for (const [id, steps] of [
    ['DEMO-KYC-102', ['address', 'identity', 'details']],
    ['DEMO-KYB-202', ['ownership', 'registry', 'representative']],
  ]) {
    const app = demo.findDemoApplication(id);
    const workflow = { kind: app.kind, version: 3, steps };
    assert.equal(workflows.validWorkflowSteps(app.kind, steps), true);
    assert.equal(workflows.validWorkflowSteps(app.kind, [steps[0], steps[0], steps[2]]), false);
    const act = (progress, action, step) => demo.applyDemoReview(app, progress, action, demo.actionReasons[action][0], workflow, step);
    let progress = act(demo.initialReview, 'start');
    assert.equal(act(progress, 'confirm_step', steps[0]), undefined);
    progress = act(act(progress, 'request_info'), 'receive_demo');
    assert.equal(act(progress, 'confirm_step', steps[1]), undefined);
    for (const step of steps) {
      assert.equal(act(progress, 'approve'), undefined);
      assert.equal(demo.nextWorkflowStep(workflow, progress), step);
      progress = act(progress, 'confirm_step', step);
    }
    assert.equal(act(progress, 'approve')?.status, 'approved');
    assert.deepEqual(act(act(progress, 'approve'), 'reopen'), { status: 'reviewing', evidence_received: true, confirmed_steps: [] });
  }
});
