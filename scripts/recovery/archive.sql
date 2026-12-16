-- What an archive run would move out of the database (00-security.md, section 8). Read only: archive.py runs these
-- queries in a read-only transaction and prints the answer; nothing here changes a row. Moving rows to a file needs the
-- owner's consent first (README.md, question 3) and is not built yet.

-- name: cases
-- Whole cases that are closed and marked «в архиве»: all their versions and issued packages would go to the file. A case
-- that another case cites (`importedFrom`) or that still has a running collection stays.
select c.owner_id, c.id as case_id, c.disposition, c.updated_at,
  count(v.version) as versions,
  (select count(*) from public.wallet_case_packages p where p.case_id = c.id) as packages,
  coalesce(sum(pg_catalog.octet_length(v.document::text)), 0)
    + (select coalesce(sum(pg_catalog.octet_length(p.archive_base64)), 0) from public.wallet_case_packages p where p.case_id = c.id) as bytes
from public.wallet_cases c
join public.wallet_case_versions v on v.case_id = c.id
where c.status = 'closed' and c.archived
  and not exists (select 1 from public.wallet_case_versions o
    where o.case_id <> c.id and o.document->'importedFrom'->>'caseId' = c.id::text)
  and not exists (select 1 from public.wallet_deep_check_jobs j
    where j.case_id = c.id and j.state in ('queued', 'collect', 'analyze', 'save'))
group by c.owner_id, c.id, c.disposition, c.updated_at
order by c.owner_id, c.updated_at, c.id;

-- name: journal
-- Per owner: the start of the chain that could go to the file, up to the row before the first row about a case, a run,
-- a scheme, a personal list or a market file that stays in the database (a run reads its decision row to check its sums,
-- a market line its row `market.import`). The last row of that start would become the checkpoint (number and hash) that
-- verification starts from.
with movable as (
  select c.id::text as case_id from public.wallet_cases c
  where c.status = 'closed' and c.archived
    and not exists (select 1 from public.wallet_case_versions o
      where o.case_id <> c.id and o.document->'importedFrom'->>'caseId' = c.id::text)
    and not exists (select 1 from public.wallet_deep_check_jobs j
      where j.case_id = c.id and j.state in ('queued', 'collect', 'analyze', 'save'))
), movable_runs as (
  select r.run_id::text as run_id from public.flow_runs r
  group by r.run_id
  having max(r.created_at) < now() - interval '12 months'
    and not exists (select 1 from public.wallet_case_versions v where pg_catalog.jsonb_typeof(v.document->'evidence') = 'array'
      and v.document->'evidence' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'run', 'id', r.run_id::text)))
), batches as (
  select b.id::text as batch_id from public.market_batches b
  where not exists (select 1 from public.core_signals s join public.core_tasks t on t.id = s.task_id
      where s.owner_id = b.owner_id and s.source = 'market' and t.case_id is not null
        and s.body::jsonb->'sourceRef'->>'id' = b.id::text)
    and not exists (select 1 from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id
      where c.owner_id = b.owner_id and pg_catalog.strpos(v.document::text, b.id::text) > 0)
), stop as (
  select l.owner_id, min(l.seq) as seq from public.core_audit_log l
  where (l.object_kind = 'case' and l.object_id not in (select m.case_id from movable m))
    or (l.object_kind = 'run' and l.object_id not in (select m.run_id from movable_runs m))
    or l.object_kind in ('flow', 'list')
    or (l.object_kind = 'batch' and l.object_id not in (select b.batch_id from batches b))
  group by l.owner_id
)
select l.owner_id, count(*) filter (where s.seq is null or l.seq < s.seq) as rows,
  max(l.seq) filter (where s.seq is null or l.seq < s.seq) as through_seq,
  coalesce(sum(pg_catalog.octet_length(l.detail) + 400) filter (where s.seq is null or l.seq < s.seq), 0) as bytes
from public.core_audit_log l
left join stop s on s.owner_id = l.owner_id
group by l.owner_id
order by l.owner_id;

-- name: runs
-- The part «Схемы: версии и запуски» (00-security.md, section 8): runs whose segments are all older than 12 months and
-- that no saved case version cites as evidence. Versions of schemes never go.
select r.owner_id, r.run_id, r.flow_id, r.n, min(r.created_at) as created_at, count(*) as segments,
  coalesce(sum(pg_catalog.octet_length(r.body)), 0) as bytes
from public.flow_runs r
group by r.owner_id, r.run_id, r.flow_id, r.n
having max(r.created_at) < now() - interval '12 months'
  and not exists (select 1 from public.wallet_case_versions v where pg_catalog.jsonb_typeof(v.document->'evidence') = 'array'
    and v.document->'evidence' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'run', 'id', r.run_id::text)))
order by r.owner_id, min(r.created_at), r.run_id;

-- name: market
-- Files of «Рынок: партии» (00-security.md, section 8) none of whose situations lies in a case: no signal of the file is in
-- a task tied to a case, and no version of a case names the file. Only the file would go: its signals and tasks stay in
-- «Входящие», and their link to the exact line would answer that the file is in the archive.
select b.owner_id, b.id as batch_id, b.received_at, b.items, pg_catalog.octet_length(b.body) as bytes
from public.market_batches b
where not exists (select 1 from public.core_signals s join public.core_tasks t on t.id = s.task_id
    where s.owner_id = b.owner_id and s.source = 'market' and t.case_id is not null
      and s.body::jsonb->'sourceRef'->>'id' = b.id::text)
  and not exists (select 1 from public.wallet_case_versions v join public.wallet_cases c on c.id = v.case_id
    where c.owner_id = b.owner_id and pg_catalog.strpos(v.document::text, b.id::text) > 0)
order by b.owner_id, b.received_at, b.id;
