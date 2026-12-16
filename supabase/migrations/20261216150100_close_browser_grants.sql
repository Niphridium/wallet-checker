-- No table, sequence or function may be used by a browser role (00-security.md, section 9). Three objects kept the
-- default grants Supabase gives in the public schema: two trigger functions and the sequence of assistant questions.
-- A trigger runs its function without the EXECUTE grant, and the server role keeps its own sequence grant.
begin;

revoke all on function public.enforce_wallet_monitor_limit() from public, anon, authenticated;
revoke all on function public.reject_report_update() from public, anon, authenticated;
revoke all on sequence public.wallet_assistant_questions_seq_seq from public, anon, authenticated;

commit;
