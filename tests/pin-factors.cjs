/* scripts/owner/pin-factors.mjs pins only the authenticators the owner names, and only when they are exactly the verified
   ones of the account (S1 review H-1; 00-security.md C-36, T-31, PT-31). A fixture plays the Supabase admin API. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const SCRIPT = path.join(__dirname, '..', 'scripts/owner/pin-factors.mjs');
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const MAIN = '00000000-0000-4000-8000-0000000000f1', BACKUP = '00000000-0000-4000-8000-0000000000f2';
const THIEF = '00000000-0000-4000-8000-0000000000f9', PENDING = '00000000-0000-4000-8000-0000000000f5';
const factor = (id, status = 'verified') => ({ id, status, factor_type: 'totp', friendly_name: `Wallet Checker ${id.slice(-2)}`,
  created_at: `2026-12-16T08:${id.slice(-2)}:00Z` });
const ownerAccount = { id: OWNER, email: 'Owner@Example.com', app_metadata: { provider: 'email', providers: ['email'] } };

/** Runs pinFactors against the fixture; every log line and every admin call goes into one ordered list. */
async function run(ids, { factors = [factor(MAIN), factor(BACKUP)], users = [ownerAccount], subset = false } = {}) {
  const { pinFactors } = await import(pathToFileURL(SCRIPT).href);
  const events = [];
  const admin = { auth: { admin: {
    listUsers: async () => ({ data: { users }, error: null }),
    mfa: { listFactors: async ({ userId }) => ({ data: { factors: userId === OWNER ? factors : [] }, error: null }) },
    updateUserById: async (id, attributes) => { events.push({ write: { id, attributes } }); return { data: {}, error: null }; },
  } } };
  const log = line => events.push({ log: line });
  try {
    return { pinned: await pinFactors(admin, { email: 'owner@example.com', ids, subset }, log), events };
  } catch (error) {
    return { error: error.message, events };
  }
}
const writes = events => events.filter(event => event.write).map(event => event.write);
const printed = events => events.filter(event => event.log).map(event => event.log).join('\n');

test('the exact verified list is pinned in any order, and only after the list was printed', async () => {
  const { pinned, events, error } = await run([BACKUP, MAIN], { factors: [factor(MAIN), factor(BACKUP), factor(PENDING, 'unverified')] });
  assert.equal(error, undefined);
  assert.deepEqual(pinned, [MAIN, BACKUP]);
  assert.deepEqual(writes(events), [{ id: OWNER, attributes: { app_metadata: { provider: 'email', providers: ['email'], role: 'owner', factors: [MAIN, BACKUP] } } }]);
  const firstWrite = events.findIndex(event => event.write);
  for (const id of [MAIN, BACKUP, PENDING]) {
    const shown = events.findIndex(event => event.log?.includes(id));
    assert.ok(shown >= 0 && shown < firstWrite, `${id} is printed before anything is written`);
  }
  // Each line names the ID, the kind, the state, the date and the name; an unverified one is shown, never pinned.
  assert.match(printed(events), new RegExp(`${PENDING}  totp  unverified  added 2026-12-16T08:f5:00Z  Wallet Checker f5`));
});

test('a list that differs from the verified authenticators is refused, and nothing is written', async () => {
  for (const [ids, reason] of [
    [[MAIN], /did not name: 00000000-0000-4000-8000-0000000000f2/],
    [[MAIN, BACKUP, THIEF], /Not a verified authenticator of this account: 00000000-0000-4000-8000-0000000000f9/],
    [[MAIN, PENDING], /Not a verified authenticator/],
    [[MAIN, MAIN, BACKUP], /given twice/],
    [[], /Name the authenticators to pin/],
  ]) {
    const { error, events } = await run(ids, { factors: [factor(MAIN), factor(BACKUP), factor(PENDING, 'unverified')] });
    assert.match(error ?? '', reason, JSON.stringify(ids));
    assert.deepEqual(writes(events), [], JSON.stringify(ids));
    assert.match(printed(events), new RegExp(`${MAIN}[^\\n]*\\n[^\\n]*${BACKUP}`), 'the list is printed also when refused');
  }
});

test('an extra authenticator on the account blocks pinning: one added with a stolen session is never pinned silently (T-31)', async () => {
  const thief = { factors: [factor(MAIN), factor(BACKUP), factor(THIEF)] };
  const { error, events } = await run([MAIN, BACKUP], thief);
  assert.match(error, /did not name: 00000000-0000-4000-8000-0000000000f9/);
  assert.match(error, /do not pin: remove it in Supabase/);
  assert.deepEqual(writes(events), []);
  assert.match(printed(events), new RegExp(THIEF), 'the unknown authenticator is shown to the owner');
  // The owner took over the thief's authenticator list: still refused, so an earlier pin stays in place.
  const replaced = await run([MAIN, BACKUP], { factors: [factor(THIEF)] });
  assert.match(replaced.error, /Not a verified authenticator/);
  assert.deepEqual(writes(replaced.events), []);
});

test('--subset pins some of the verified authenticators on purpose (PT-31), never an unknown one', async () => {
  const { pinned, events, error } = await run([MAIN], { subset: true });
  assert.equal(error, undefined);
  assert.deepEqual(pinned, [MAIN]);
  assert.deepEqual(writes(events).map(write => write.attributes.app_metadata.factors), [[MAIN]]);
  assert.match(printed(events), new RegExp(`Left out on purpose \\(--subset\\): ${BACKUP}`));
  for (const ids of [[THIEF], [MAIN, THIEF], []]) {
    const refused = await run(ids, { subset: true });
    assert.ok(refused.error, JSON.stringify(ids));
    assert.deepEqual(writes(refused.events), [], JSON.stringify(ids));
  }
});

test('another owner account, an unknown e-mail or no verified authenticator stops the script before any write', async () => {
  const second = { id: '00000000-0000-4000-8000-0000000000b2', email: 'other@example.com', app_metadata: { role: 'owner' } };
  for (const [options, reason] of [
    [{ users: [ownerAccount, second] }, /1 other account\(s\) have the owner role/],
    [{ users: [second] }, /No account with this email/],
    [{ factors: [factor(PENDING, 'unverified')] }, /No verified authenticator yet/],
  ]) {
    const { error, events } = await run([MAIN, BACKUP], options);
    assert.match(error ?? '', reason);
    assert.deepEqual(writes(events), []);
  }
});

test('from the command line: without its arguments or keys the script prints why, exits 1 and makes no request', () => {
  const env = { PATH: process.env.PATH };
  const bare = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /Usage: node --env-file=\.env\.local scripts\/owner\/pin-factors\.mjs <owner email> <factor id>\.\.\. \[--subset\]/);
  const noKeys = spawnSync(process.execPath, [SCRIPT, 'owner@example.com', MAIN, BACKUP], { env, encoding: 'utf8' });
  assert.equal(noKeys.status, 1);
  assert.match(noKeys.stderr, /Set SUPABASE_URL and SUPABASE_SECRET_KEY/);
});
