-- Which accounts the qa-session function may mint a login for (2026-12-20)
--
-- Applied as: qa_login_account_id
--
-- Supabase's captcha protection applies to sign-in as well as sign-up, and
-- the nightly QA suite signs in by driving the real login form. Turnstile is
-- built to stop automated browsers, so switching the setting on would blind
-- the suite that guards every flow. qa-session mints a one-time magic-link
-- token for a QA agent instead; this decides who it may do that for.
--
-- The eligibility rule lives in the database rather than inside the edge
-- function so that it is one statement, reviewable in migration history, and
-- cannot drift from what the database actually believes.
--
-- Three conditions, all required:
--   * profiles.is_internal
--   * not an admin
--   * the address matches admin+qa...@mytenner.com
--
-- The last two are not redundant. burkebess@hotmail.com is also flagged
-- internal and belongs to a real person, so is_internal on its own would let
-- a leaked QA secret mint a session for a human being's account. And an
-- internal account could be made an admin later, at which point a test
-- credential would quietly become an administrative one.
--
-- Verified against every internal and admin account:
--   admin+qa@mytenner.com    internal=true  admin=false -> eligible
--   admin+qa2@mytenner.com   internal=true  admin=false -> eligible
--   burkebess@gmail.com      internal=false admin=true  -> REFUSED
--   burkebess@hotmail.com    internal=true  admin=false -> REFUSED
--   admin+qa@mytenner.com.evil.com                      -> REFUSED
--   null                                                -> REFUSED
--   '  ADMIN+QA@MYTENNER.COM  '                         -> eligible (case and
--                                                          padding tolerated)

create or replace function public.qa_login_account_id(p_email text)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select u.id
    from auth.users u
    join profiles p on p.id = u.id
   where lower(u.email) = lower(btrim(p_email))
     and coalesce(p.is_internal, false) = true
     and not exists (select 1 from admins a where a.user_id = u.id)
     and lower(u.email) ~ '^admin\+qa[0-9]*@mytenner\.com$'
   limit 1;
$$;

revoke all on function public.qa_login_account_id(text) from public, anon, authenticated;
grant execute on function public.qa_login_account_id(text) to service_role;
