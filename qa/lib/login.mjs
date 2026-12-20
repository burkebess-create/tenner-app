// Getting a QA agent signed in, with or without a captcha in the way.
//
// Two routes. The form is what a person uses and is what we would rather
// exercise; the token route exists because Supabase's captcha protection
// applies to sign-in, and Turnstile is built to stop exactly the kind of
// automated browser this suite runs. With the setting on, the form route
// cannot pass, so the suite would go permanently red for a reason that has
// nothing to do with the app.
//
// The token route asks the qa-session edge function for a one-time magic
// link hash and exchanges it in the page through verifyOtp, which Supabase
// does not captcha-protect. CI holds only QA_LOGIN_SECRET, whose whole power
// is "get a login link for a QA agent account" — the service-role key stays
// inside Supabase. See supabase/functions/qa-session/index.ts.
//
// Which route runs is decided by whether that secret is configured, so the
// same code works before and after the captcha setting is switched on.

const FN_BASE = (process.env.SUPABASE_URL || 'https://bbjpvlmkhvggtwyvpzrq.supabase.co')
  .replace(/\/?$/, '') + '/functions/v1';

export function captchaFreeLoginAvailable() {
  return !!process.env.QA_LOGIN_SECRET;
}

async function fetchLoginToken(email, log) {
  const res = await fetch(`${FN_BASE}/qa-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.QA_LOGIN_SECRET, email }),
  });
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text); } catch { /* reported below with the status */ }
  if (!res.ok || !body.token_hash) {
    // Say which of the two it was. "login failed" with a 403 from here means
    // the secret or the account is wrong, not that the app is broken, and
    // those send you looking in completely different places.
    throw new Error(
      `qa-session refused a login token for ${email}: HTTP ${res.status} ${
        (body.error || text || '').slice(0, 160)}`);
  }
  log('qa-session', 'got a one-time login token');
  return body.token_hash;
}

async function loginViaToken(page, baseUrl, email, log) {
  const tokenHash = await fetchLoginToken(email, log);
  const url = baseUrl.replace(/\/?$/, '/') + '?skipIntro=1';
  log('goto', url);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // The page builds its own Supabase client on load; wait for it rather than
  // making a second one, so the session lands in the storage the app reads.
  await page.waitForFunction(() => !!window.sbClient, { timeout: 30000 });
  const result = await page.evaluate(async (hash) => {
    const r = await window.sbClient.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
    return r.error ? { error: r.error.message } : { ok: true };
  }, tokenHash);
  if (result.error) throw new Error(`verifyOtp failed for ${email}: ${result.error}`);
}

async function loginViaForm(page, baseUrl, email, password, log) {
  const url = baseUrl.replace(/\/?$/, '/') + '?skipIntro=1';
  log('goto', url);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth-email', { state: 'visible', timeout: 30000 });

  await page.click('#tab-login');
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', password);
  await page.click('#auth-submit');
}

export async function login(page, baseUrl, email, password, log = () => {}) {
  const viaToken = captchaFreeLoginAvailable();
  log('login route', viaToken ? 'one-time token (captcha-free)' : 'the login form');

  if (viaToken) await loginViaToken(page, baseUrl, email, log);
  else await loginViaForm(page, baseUrl, email, password, log);

  // Success = window.userId populated, regardless of which screen the app
  // routes to afterwards, and regardless of how we got here.
  await page.waitForFunction(() => !!window.userId, { timeout: 25000 })
    .catch(async () => {
      const err = await page.locator('#auth-error').textContent().catch(() => '');
      const hint = viaToken
        ? 'the token was accepted but the app never signed in'
        : `auth-error: "${(err || '').trim()}"`;
      // A captcha failure looks exactly like a wrong password from here, so
      // name the possibility rather than leaving someone to guess.
      const captchaHint = (!viaToken && /captcha/i.test(err || ''))
        ? ' — this looks like the captcha. Set QA_LOGIN_SECRET to use the token route.'
        : '';
      throw new Error(`login failed for ${email}. ${hint}${captchaHint}`);
    });

  const activeId = await page.evaluate(() => document.querySelector('.screen.active')?.id);
  if (activeId === 's-onboarding') {
    await page.evaluate(() => window.go && window.go('s-home'));
    await page.waitForFunction(() => document.querySelector('#s-home')?.classList.contains('active'), { timeout: 8000 });
  }
  // Let the initial loads (profile, friends, lists) settle.
  await page.waitForTimeout(1500);
  return await page.evaluate(() => window.userId);
}
