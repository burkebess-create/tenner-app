-- The anon analytics allowlist lost two of the events the app sends
-- (2026-12-03)
--
-- Applied as: anon_analytics_allowlist_covers_the_auth_funnel
--
-- anon_analytics_allowlist_with_rate_limit (2026-09-22) narrowed what an
-- unauthenticated client may write to three event names. Two of the events
-- the app fires before a session exists were not among them:
--
--   auth_submit    index.html, fired when Log in / Create account is tapped,
--                  BEFORE signInWithPassword runs, so the client is anon
--   signup_failed  fired when signUp returns an error, likewise anon
--
-- Both were refused on every attempt from that day. The data says so
-- exactly:
--
--   auth_submit     26 rows ever, last 2026-09-22  (the migration's own day)
--   signup_failed    0 rows ever
--   sign_in        4685 rows, last today
--
-- trackEvent() is fire-and-forget with two empty callbacks, so nothing
-- surfaced it. The only trace was one "HTTP 401" line per nightly QA run,
-- which recorded a URL and nothing else - see the same-day change to
-- qa/run.mjs, which now logs the method, the flow and the response body.
--
-- The cost was a hole in the auth funnel for ten weeks: how many people tap
-- submit versus how many get in, and why signups fail.
--
-- welcome_cta_click is kept although nothing fires it today. Removing a
-- permitted name the client might later send is how this bug happened; the
-- entry is inert and costs nothing.
--
-- Verified as anon, in a transaction aborted by RAISE so it rolled back:
--   welcome_view / auth_submit / signup_started / signup_failed : ACCEPTED
--   js_error (not a funnel event)                               : refused
--   a forged user_id                                            : refused
--   a 1-character session_id                                    : refused

drop policy if exists analytics_events_insert_anon on public.analytics_events;
create policy analytics_events_insert_anon on public.analytics_events
  for insert to anon
  with check (
    user_id is null
    and event = any (array[
      'welcome_view',
      'welcome_cta_click',
      'auth_submit',
      'signup_started',
      'signup_failed'
    ])
    and session_id is not null
    and length(session_id) between 6 and 64
  );
