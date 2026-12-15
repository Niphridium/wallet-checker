-- Store the first completed export for each immutable case version and language.
create table public.wallet_case_packages (
  case_id uuid not null,
  version integer not null,
  lang text not null check (lang in ('ru', 'en')),
  archive_base64 text not null check (length(archive_base64) between 1 and 5592408),
  archive_sha256 text not null check (archive_sha256 ~ '^[0-9a-f]{64}$'),
  manifest_sha256 text not null check (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  primary key (case_id, version, lang),
  foreign key (case_id, version) references public.wallet_case_versions(case_id, version) on delete cascade
);
alter table public.wallet_case_packages enable row level security;
revoke all on public.wallet_case_packages from public, anon, authenticated, service_role;
grant select, insert on public.wallet_case_packages to service_role;
