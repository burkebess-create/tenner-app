// Every auth call must be able to carry a captcha token.
//
// Two accounts were created on 2026-12-20 by posting straight to
// /auth/v1/signup with the publishable key, which is public by design. The
// app's Turnstile check never ran, because the app never ran. The only place
// a captcha can stop that is Supabase's own auth endpoint — and Supabase
// only enforces it if the client sends options.captchaToken.
//
// Supabase applies captcha protection to sign-in, magic link and password
// reset as well as sign-up, so all four have to carry it. Shipping the token
// on signup alone would take out login for everyone the moment the setting
// is switched on, which is the failure this file exists to prevent.
import { launch } from './_browser.mjs';
const browser = await launch();
const fails = [];
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails.push(m); };

const page = await browser.newPage({ viewport: { width: 430, height: 950 } });
await page.goto('http://localhost:8899/?skipIntro=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.authCaptchaOptions === 'function', { timeout: 20000 });

// ── the token rides along, and only when there is one ───────────────────
let r = await page.evaluate(() => {
  const out = {};
  window._turnstileToken = 'tok-abc';
  out.withToken = window.authCaptchaOptions({ emailRedirectTo: 'x' });
  window._turnstileToken = null;
  out.withoutToken = window.authCaptchaOptions({ emailRedirectTo: 'x' });
  out.bare = window.authCaptchaOptions();
  return out;
});
ok(r.withToken.captchaToken === 'tok-abc', `the token is attached (${r.withToken.captchaToken})`);
ok(r.withToken.emailRedirectTo === 'x', 'without dropping the caller\u2019s own options');
ok(!('captchaToken' in r.withoutToken),
  `no token means no empty field, which Supabase would reject (${JSON.stringify(r.withoutToken)})`);
ok(typeof r.bare === 'object', 'and it works with no options at all');

// ── all four auth calls ─────────────────────────────────────────────────
async function captureAuth(tab, fn) {
  return await page.evaluate(async ({ t, f }) => {
    window.calls = [];
    const rec = (name) => async (...args) => { window.calls.push({ name, args }); 
      return { data: { user: null, session: null }, error: { message: 'stubbed' } }; };
    window.sbClient = {
      auth: {
        signUp: rec('signUp'),
        signInWithPassword: rec('signInWithPassword'),
        signInWithOtp: rec('signInWithOtp'),
        resetPasswordForEmail: rec('resetPasswordForEmail'),
      },
      functions: { invoke: async (n) => { window.calls.push({ name: 'fn:' + n, args: [] });
        return { data: { success: true }, error: null }; } },
      rpc: async () => ({ data: null, error: null }),
    };
    window.trackEvent = () => {};
    window.passwordRejectionReason = async () => null;
    window._turnstileToken = 'tok-abc';
    window.TURNSTILE_SITE_KEY = '0xTEST';
    window.currentAuthTab = t;
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
    set('auth-email', 'someone@example.org');
    set('auth-password', 'Sufficiently-Long-Pw-1');
    try { await window[f](); } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
    return window.calls;
  }, { t: tab, f: fn });
}

const cases = [
  ['signup', 'submitAuth', 'signUp'],
  ['login',  'submitAuth', 'signInWithPassword'],
  ['magic',  'submitAuth', 'signInWithOtp'],
];
for (const [tab, fn, expected] of cases) {
  const calls = await captureAuth(tab, fn);
  const call = calls.find(c => c.name === expected);
  ok(!!call, `${tab}: calls ${expected} (${JSON.stringify(calls.map(c => c.name))})`);
  if (call) {
    // signUp/signInWithOtp take one object; signInWithPassword too.
    const opts = (call.args[0] || {}).options || {};
    ok(opts.captchaToken === 'tok-abc',
      `${tab}: and carries the captcha token (${JSON.stringify(opts.captchaToken)})`);
  }
  // The token is single-use. Spending it on our own verifier means the one
  // Supabase performs fails with timeout-or-duplicate.
  ok(!calls.some(c => c.name === 'fn:verify-turnstile'),
    `${tab}: does not spend the token on verify-turnstile as well`);
}

const resetCalls = await page.evaluate(async () => {
  window.calls = [];
  window.sbClient = { auth: { resetPasswordForEmail: async (...a) => {
    window.calls.push({ name: 'resetPasswordForEmail', args: a });
    return { data: {}, error: null }; } }, rpc: async () => ({ data: null, error: null }) };
  window.trackEvent = () => {};
  window._turnstileToken = 'tok-abc';
  window.TURNSTILE_SITE_KEY = '0xTEST';
  const e = document.getElementById('auth-email'); if (e) e.value = 'someone@example.org';
  try { await window.startPasswordReset(); } catch (err) {}
  await new Promise(r => setTimeout(r, 150));
  return window.calls;
});
const rp = resetCalls.find(c => c.name === 'resetPasswordForEmail');
ok(!!rp, `password reset calls resetPasswordForEmail (${JSON.stringify(resetCalls.map(c => c.name))})`);
ok(rp && (rp.args[1] || {}).captchaToken === 'tok-abc',
  `and carries the token (${JSON.stringify(rp && rp.args[1])})`);
ok(rp && (rp.args[1] || {}).redirectTo, 'without losing the redirect');

// ── the widget is on every tab, not just signup ─────────────────────────
const tabs = await page.evaluate(() => {
  window.TURNSTILE_SITE_KEY = '0xTEST';
  const seen = [];
  window.renderTurnstileWidget = () => seen.push('render');
  window.hideTurnstileWidget = () => seen.push('hide');
  ['login', 'signup', 'magic'].forEach(t => { seen.push('--' + t); try { window.authTab(t); } catch (e) {} });
  return seen;
});
for (const t of ['login', 'signup', 'magic']) {
  const after = tabs.slice(tabs.indexOf('--' + t) + 1,
    tabs.findIndex((x, i) => i > tabs.indexOf('--' + t) && x.startsWith('--')) === -1
      ? undefined
      : tabs.findIndex((x, i) => i > tabs.indexOf('--' + t) && x.startsWith('--')));
  ok(after.includes('render') && !after.includes('hide'),
    `the ${t} tab shows the captcha widget (${JSON.stringify(after)})`);
}

// ── a spent token must not be reused ────────────────────────────────────
const spent = await page.evaluate(async () => {
  let resets = 0;
  window.resetTurnstileWidget = () => { resets++; window._turnstileToken = null; };
  window.sbClient = { auth: { signInWithPassword: async () => ({ data: {}, error: { message: 'Invalid login credentials' } }) },
                      rpc: async () => ({ data: null, error: null }) };
  window.trackEvent = () => {};
  window.currentAuthTab = 'login';
  window.TURNSTILE_SITE_KEY = '0xTEST';
  window._turnstileToken = 'tok-abc';
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
  set('auth-email', 'someone@example.org'); set('auth-password', 'whatever-long-enough');
  try { await window.submitAuth(); } catch (e) {}
  await new Promise(r => setTimeout(r, 150));
  return { resets, tokenAfter: window._turnstileToken };
});
ok(spent.resets >= 1,
  `a failed sign-in resets the widget, since the token is now spent (${spent.resets})`);
ok(spent.tokenAfter === null,
  'so a retry asks for a fresh one rather than replaying a used token');

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
