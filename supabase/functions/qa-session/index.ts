// qa-session — mint a browser session for a QA agent account, without a captcha.
//
// WHY THIS EXISTS
//
// Enabling Supabase's captcha protection stops the bot signups that were
// hitting /auth/v1/signup directly, but it also applies to sign-in — and the
// nightly QA suite signs in by driving the real login form. Turnstile exists
// precisely to stop automated browsers, so switching the setting on without
// this would silently blind the suite that guards every flow.
//
// WHY NOT JUST PUT THE SERVICE-ROLE KEY IN CI
//
// That is the usual answer and it is a bad trade here. The service-role key
// bypasses every RLS policy in the database; anyone with write access to the
// repository, or any workflow that can read secrets, would hold the whole
// database. Fixing a security hole by creating a larger one is not a fix.
//
// Instead the service-role key stays inside Supabase, where it already is,
// and CI holds QA_LOGIN_SECRET — a secret whose entire power is "get a login
// link for a QA agent account". If it leaks, someone can log in as a test
// account that owns nothing.
//
// WHAT IT WILL AND WILL NOT DO
//
// The caller does not get to name an arbitrary account. Three conditions,
// all required, enforced by qa_login_account_id():
//   * profiles.is_internal is true
//   * the account is not an admin
//   * the address matches admin+qa…@mytenner.com
//
// The second and third matter: burkebess@hotmail.com is also flagged
// internal and is a real personal account, so is_internal alone would have
// let this mint a session for a human being. A QA agent added later must
// follow the same naming.
//
// It returns a one-time token hash, not a password and not a session. The
// caller exchanges it through the normal verifyOtp path, which Supabase does
// not captcha-protect.

// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Called from CI, not from a browser. No origin is allowed on purpose: there
// is no legitimate reason for a web page to reach this.
const JSON_HEADERS = { "Content-Type": "application/json" };

function deny(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), { status, headers: JSON_HEADERS });
}

// Compare without leaking how much of the secret matched through timing.
function constantTimeEquals(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  // Length is compared too, but only after the fixed-cost loop, so an early
  // return cannot reveal it.
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return deny(405, "POST only");

  const expected = Deno.env.get("QA_LOGIN_SECRET") ?? "";
  if (!expected) {
    // Fail closed. An unset secret must never mean "no check required".
    return deny(503, "QA_LOGIN_SECRET is not configured");
  }

  let body: any;
  try { body = await req.json(); } catch { return deny(400, "Expected a JSON body"); }

  const secret = typeof body?.secret === "string" ? body.secret : "";
  if (!constantTimeEquals(secret, expected)) return deny(403, "Not authorized");

  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email) return deny(400, "An email is required");

  // Checked here as well as in the database function below, so a change to
  // either can never silently widen what this accepts.
  if (!/^admin\+qa[0-9]*@mytenner\.com$/.test(email)) {
    return deny(403, "Not a QA agent account");
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // Confirm it really is an internal, non-admin account as it stands now,
  // rather than trusting the address pattern alone.
  const { data: userId, error: lookupError } = await admin.rpc("qa_login_account_id", {
    p_email: email,
  });
  if (lookupError) return deny(500, "Could not check the account");
  if (!userId) return deny(403, "Not an eligible QA account");

  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: { redirectTo: "https://mytenner.com/" },
  });
  if (error) return deny(500, error.message || "Could not generate a login link");

  return new Response(JSON.stringify({
    token_hash: data?.properties?.hashed_token ?? null,
    action_link: data?.properties?.action_link ?? null,
  }), { status: 200, headers: JSON_HEADERS });
});
