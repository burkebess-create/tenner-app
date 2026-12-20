import { login, captchaFreeLoginAvailable } from '../lib/login.mjs';
// Auth flow: land on s-auth, log in with password, confirm we reach s-home.
export default {
  name: 'auth',
  async run({ page, cfg, log, shot, assert }) {
    // ?skipIntro bypasses the first-visit redirect to about.html
    const url = cfg.url.replace(/\/?$/, '/') + '?skipIntro=1';
    log('goto', url);
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded' });
    log('http status', String(resp?.status()));
    log('final url', page.url());
    log('page title', await page.title());
    await shot('00-initial');

    try {
      await page.waitForSelector('#auth-email', { state: 'visible', timeout: 30000 });
    } catch (e) {
      // Dump a rich diagnostic so we can see what the browser actually got
      const diag = await page.evaluate(() => ({
        activeScreen: document.querySelector('.screen.active')?.id || null,
        hasFrame: !!document.querySelector('.frame'),
        frameCount: document.querySelectorAll('.frame').length,
        hasAuthEmail: !!document.querySelector('#auth-email'),
        authEmailDisplay: document.querySelector('#auth-email')
          ? window.getComputedStyle(document.querySelector('#auth-email')).display : 'N/A',
        sAuthDisplay: document.querySelector('#s-auth')
          ? window.getComputedStyle(document.querySelector('#s-auth')).display : 'N/A',
        bodyLen: document.body.innerHTML.length,
        bodyPreview: document.body.innerText.slice(0, 300).replace(/\s+/g, ' ').trim(),
        hasSupabase: typeof window.supabase !== 'undefined',
        userAgent: navigator.userAgent.slice(0, 80),
      }));
      log('DIAGNOSTIC', JSON.stringify(diag));
      throw e;
    }
    await shot('01-landing');

    log('select login tab');
    await page.click('#tab-login');

    // What the form itself must offer, checked whether or not we can finish
    // a login through it. With Supabase's captcha protection on, completing
    // one from an automated browser is not possible by design — Turnstile
    // exists to stop this — so these assertions are the form coverage that
    // survives. They are worth having either way: a login screen missing its
    // password field is a total outage, and nothing else here would notice.
    const form = await page.evaluate(() => ({
      email: !!document.querySelector('#auth-email'),
      password: !!document.querySelector('#auth-password'),
      submit: !!document.querySelector('#auth-submit'),
      tabs: ['tab-login', 'tab-signup'].filter(id => !!document.getElementById(id)).length,
      captchaSlot: !!document.querySelector('#turnstile-container'),
    }));
    await assert(form.email && form.password && form.submit,
      `the login form has its email, password and submit (${JSON.stringify(form)})`);
    await assert(form.tabs === 2, `both auth tabs are present (${form.tabs})`);
    await assert(form.captchaSlot, 'the captcha container is on the page');

    log('fill credentials');
    await page.fill('#auth-email', cfg.email);
    await page.fill('#auth-password', cfg.password);
    await shot('02-filled');

    // Captcha-free route when it is configured. Submitting the form would
    // fail on the captcha, not on anything about the app.
    if (captchaFreeLoginAvailable()) {
      log('submit', 'skipped — using the one-time token route instead');
      await login(page, cfg.url, cfg.email, cfg.password, log);
    } else {
      log('submit');
      await page.click('#auth-submit');
    }

    // Success = window.userId gets populated (works regardless of which
    // post-login screen the app routes to)
    await page.waitForFunction(() => !!window.userId, { timeout: 25000 })
      .catch(async () => {
        // Capture whatever the auth-error banner says for debugging
        const err = await page.locator('#auth-error').textContent().catch(() => '');
        const captchaHint = /captcha|human/i.test(err || '')
          ? ' — this looks like the captcha. Set QA_LOGIN_SECRET so the suite uses the token route.'
          : '';
        throw new Error(`login did not complete. auth-error text: "${(err || '').trim()}"${captchaHint}`);
      });

    const activeId = await page.evaluate(() => document.querySelector('.screen.active')?.id);
    log('post-login screen', activeId);
    await shot('03-post-login');

    if (activeId === 's-onboarding') {
      log('WARN: onboarding shown — QA account is fresh, skipping to home via go()');
      // Push through to home so downstream flows work
      await page.evaluate(() => window.go && window.go('s-home'));
      await page.waitForFunction(() => document.querySelector('#s-home')?.classList.contains('active'), { timeout: 8000 });
    }

    await assert(
      await page.evaluate(() => !!window.userId),
      'window.userId is populated after login'
    );
  },
};
