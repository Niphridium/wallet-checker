/* All migrations in order on an empty database (S1-1, run in PGlite). The database starts with the default grants
   Supabase gives in the public schema, so a table or function that forgets to revoke them is found here. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');

async function migrated() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema if not exists extensions; grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  for (const file of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8')).catch(error => { throw new Error(`${file}: ${error.message}`); });
  }
  return db;
}

test('after every migration the browser roles hold no right on any table, sequence or function', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const schemas = `n.nspname not in ('pg_catalog','information_schema','auth','extensions') and n.nspname not like 'pg_%'`;
  const tables = await db.query(`select n.nspname||'.'||c.relname||' '||r.role||' '||p.privilege as grant from pg_class c
    join pg_namespace n on n.oid=c.relnamespace cross join (values ('anon'),('authenticated')) r(role)
    cross join (values ('select'),('insert'),('update'),('delete'),('truncate'),('references'),('trigger')) p(privilege)
    where c.relkind in ('r','p','v','m','f') and ${schemas} and has_table_privilege(r.role, c.oid, p.privilege) order by 1`);
  assert.deepEqual(tables.rows.map(row => row.grant), []);
  const sequences = await db.query(`select n.nspname||'.'||c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join (values ('anon'),('authenticated')) r(role) where c.relkind='S' and ${schemas}
    and (has_sequence_privilege(r.role, c.oid, 'usage') or has_sequence_privilege(r.role, c.oid, 'select') or has_sequence_privilege(r.role, c.oid, 'update'))`);
  assert.deepEqual(sequences.rows, []);
  const functions = await db.query(`select n.nspname||'.'||p.proname||' '||r.role as grant from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    cross join (values ('anon'),('authenticated')) r(role) where ${schemas} and has_function_privilege(r.role, p.oid, 'execute') order by 1`);
  assert.deepEqual(functions.rows.map(row => row.grant), []);
  const count = (await db.query(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and ${schemas}`)).rows[0].n;
  assert.equal(count, 25, 'tables after all migrations');
  await db.close();
});

test('a named list takes wallet addresses only: an e-mail entry is refused (S1-7, C-41)', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = (await db.query(`insert into auth.users(email) values ('owner@fixture.invalid') returning id`)).rows[0].id;
  const list = (await db.query(`insert into public.wallet_named_lists(owner_id, name, category) values ($1, 'Fixture', 'blacklist') returning id`, [owner])).rows[0].id;
  const insert = (kind, value, chain) => db.query(`insert into public.wallet_named_entries(owner_id, list_id, kind, value, chain, reason)
    values ($1, $2, $3, $4, $5, 'Fixture')`, [owner, list, kind, value, chain]);
  await assert.rejects(insert('email', 'person@fixture.invalid', null), /wallet_named_entries_kind_check/);
  await assert.rejects(insert('phone', '+10000000000', null), /wallet_named_entries_kind_check/);
  await insert('wallet_address', 'TFixtureAddress1' + '1'.repeat(18), 'tron');
  assert.equal((await db.query('select count(*)::int as n from public.wallet_named_entries')).rows[0].n, 1);
  await db.close();
});

test('the trigger functions closed to the browser still guard reports and monitors', { timeout: 300_000 }, async () => {
  const db = await migrated();
  const owner = (await db.query(`insert into auth.users(email) values ('owner@fixture.invalid') returning id`)).rows[0].id;
  await db.exec('set role service_role');
  const report = (await db.query(`insert into public.wallet_reports(owner_id, chain, address, report, digest, generated_at)
    values ($1, 'tron', $2, '{}'::jsonb, $3, now()) returning id`, [owner, 'TFixtureAddress1' + '1'.repeat(18), 'c'.repeat(64)])).rows[0].id;
  // Since C1 the server role may not update a report at all (20261217020000_core_audit.sql); the trigger still refuses the table owner.
  await assert.rejects(db.query(`update public.wallet_reports set digest = $2 where id = $1`, [report, 'd'.repeat(64)]), { code: '42501' });
  await db.exec('reset role');
  await assert.rejects(db.query(`update public.wallet_reports set digest = $2 where id = $1`, [report, 'd'.repeat(64)]), /Saved report snapshots are immutable/);
  await db.exec('set role service_role');
  for (let n = 0; n < 5; n++) {
    await db.query(`insert into public.wallet_monitors(owner_id, chain, address, active) values ($1, 'tron', $2, true)`, [owner, `TFixtureMonitor${n}` + '1'.repeat(19)]);
  }
  await assert.rejects(db.query(`insert into public.wallet_monitors(owner_id, chain, address, active) values ($1, 'tron', $2, true)`,
    [owner, 'TFixtureMonitor9' + '1'.repeat(19)]), /Maximum 5 active monitors per user/);
  await db.exec('reset role');
  await db.close();
});
