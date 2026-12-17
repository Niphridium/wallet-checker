/* The case storage budget trigger, run in PGlite over every migration: it must refuse a save over 100 MiB with WC413. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');

async function database() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  // The parts of Supabase the migrations refer to.
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;`);
  for (const file of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  }
  return db;
}

test('case storage budget: versions stop at 100 MiB with WC413, packages too, other owners still save', { timeout: 300_000 }, async () => {
  const db = await database();
  const [a, b] = (await db.query(`insert into auth.users(email) values ('a@fixture.invalid'), ('b@fixture.invalid') returning id`)).rows.map(row => row.id);
  // Only the owner's 100 MiB is tested here: the shared caps of 20261217010000_core_budget.sql (the 400 MB mark, the part
  // of cases, 20 MiB of new versions a day) are raised the way PT-13 changes them. tests/core-budget.cjs tests those caps.
  await db.exec(`create or replace function public.core_space_caps() returns table(part text, cap bigint)
    language sql stable security invoker set search_path = '' as $$
      values ('database', 8::bigint << 30), ('reserve', 8::bigint << 30), ('guest_copies', 8::bigint << 30), ('cases', 8::bigint << 30),
        ('cases_day', 8::bigint << 30), ('audit', 8::bigint << 30), ('other', 8::bigint << 30)
    $$`);
  await db.exec('set role service_role');
  // Random text does not compress, so every save stores about 5 MiB.
  const document = () => JSON.stringify({ title: 'Budget', notes: randomBytes(3_900_000).toString('base64') });
  const caseA = randomUUID();
  let saved = 0, refused;
  while (saved < 40 && !refused) {
    try {
      assert.equal((await db.query(`select public.commit_wallet_case($1, 'owner', $2, $3, $4::jsonb) as v`, [a, caseA, saved, document()])).rows[0].v, saved + 1);
      saved++;
    } catch (error) {
      refused = error;
    }
  }
  assert.equal(refused?.code, 'WC413', `saved ${saved} versions without a refusal`);
  assert.equal(refused.message, 'case_storage_limit');
  assert.ok(saved >= 15, `refused after only ${saved} versions`);
  const { used } = (await db.query(`select sum(pg_column_size(document))::bigint as used from public.wallet_case_versions where case_id = $1`, [caseA])).rows[0];
  assert.ok(Number(used) <= 100 * 1024 * 1024, `stored ${used} bytes`);
  assert.equal((await db.query('select count(*)::int as n from public.wallet_case_versions where case_id = $1', [caseA])).rows[0].n, saved);

  const archive = randomBytes(4_000_000).toString('base64');
  const freeze = () => db.query(`insert into public.wallet_case_packages(case_id, version, lang, archive_base64, archive_sha256, manifest_sha256)
    values ($1, $2, 'en', $3, $4, $4)`, [caseA, saved, archive, 'a'.repeat(64)]);
  // Since C1 the site stores no package (20261217070000); the trigger still holds whoever may insert one.
  await assert.rejects(freeze(), { code: '42501' });
  await db.exec('reset role');
  await assert.rejects(freeze(), { code: 'WC413', message: 'case_storage_limit' });
  await db.exec('set role service_role');

  assert.equal((await db.query(`select public.commit_wallet_case($1, 'owner', $2, 0, $3::jsonb) as v`, [b, randomUUID(), document()])).rows[0].v, 1);
  await db.close();
});
