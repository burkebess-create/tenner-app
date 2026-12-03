-- When a list was created (2026-12-03)
--
-- Applied as: lists_created_at, then lists_created_at_is_write_once, then
--             lists_protect_created_at_use_current_role
--
-- lists had updated_at but never recorded a creation time, so the admin
-- Lists audit could show when a list last changed and not when it started.
--
-- EXISTING ROWS ARE LEFT NULL ON PURPOSE. There is no record of when the 238
-- current lists were made and no honest way to reconstruct one:
--   - list_change_events covers 83 of 238 and only starts 2026-08-18, while
--     the oldest list was already being updated on 2026-06-14
--   - updated_at is a LOWER bound at best; using it would claim a list made
--     in June was made in December because someone edited it then
-- A page meant to show engagement is worse than useless if its dates are
-- invented, so the column stays null for anything older and the UI prints
-- "not recorded".
--
-- Two things that were not obvious:
--
-- 1. This table's privileges are granted column by column, so a new column
--    is readable by nobody until granted. Getting this wrong is what broke
--    profile editing for six days in September.
--
-- 2. Granting SELECT was not enough to stop a client WRITING it.
--    information_schema.column_privileges listed UPDATE on all 12 columns,
--    which reads like a column-by-column grant but is a TABLE-level grant
--    enumerated per column - so it covers every column added later. Proved
--    as `authenticated`: an UPDATE moved created_at five days into the
--    future. A column-level revoke does not override a table-level grant,
--    and revoking table UPDATE to re-grant eleven columns would make the
--    NEXT new column silently unwritable - the same trap in reverse.
--    Hence a trigger, which does not care how the privilege was granted.
--
-- Verified as `authenticated`, in a transaction aborted by RAISE:
--   client backdating on INSERT : ignored, stamped now
--   client rewriting on UPDATE  : ignored, unchanged
--   survives an ordinary edit   : true
--   server-side correction      : allowed
--   existing rows still null    : 238

alter table public.lists add column if not exists created_at timestamptz;
alter table public.lists alter column created_at set default now();

comment on column public.lists.created_at is
  'When the list was first saved. NULL for rows that existed before 2026-12-03: '
  'no creation time was recorded then and it cannot be reconstructed.';

grant select (created_at) on public.lists to anon, authenticated;

-- SECURITY INVOKER (the default) on purpose: current_user is then the role
-- PostgREST switched to for the request, which the client cannot influence.
-- An earlier version tested auth.role(), which reads request.jwt.claims -
-- absent outside a real request, and wrong under SECURITY DEFINER, where
-- current_user is the function owner rather than the caller.
create or replace function public.lists_protect_created_at()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;                       -- a deliberate server-side change
  end if;
  if tg_op = 'INSERT' then
    new.created_at := now();          -- never a client-supplied, backdated value
  else
    new.created_at := old.created_at; -- history is not editable
  end if;
  return new;
end $$;

drop trigger if exists lists_protect_created_at on public.lists;
create trigger lists_protect_created_at
  before insert or update on public.lists
  for each row execute function public.lists_protect_created_at();
