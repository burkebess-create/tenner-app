// Tenner QA agent — drives the app in a real Chromium and writes a report.
// Usage: node run.mjs   (env: TENNER_URL, QA_EMAIL, QA_PASSWORD, FLOWS)
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { login } from './lib/login.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load qa/.env if present. Simple KEY=VALUE parser; quotes optional; # = comment.
// Values already set in the shell environment win.
(function loadEnv() {
  const p = join(__dirname, '.env');
  if (!existsSync(p)) return;
  for (const raw of readFileSync(p, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!(k in process.env)) process.env[k] = v;
  }
})();

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const SHOT_DIR = join(__dirname, 'screenshots', RUN_ID);
const REPORT_PATH = join(__dirname, 'reports', `${RUN_ID}.md`);
mkdirSync(SHOT_DIR, { recursive: true });
mkdirSync(dirname(REPORT_PATH), { recursive: true });

const CFG = {
  url: process.env.TENNER_URL || 'https://mytenner.com',
  email: process.env.QA_EMAIL,
  password: process.env.QA_PASSWORD,
  headed: !!process.env.HEADED,
  slowMo: process.env.SLOWMO ? Number(process.env.SLOWMO) : 0,
  only: (process.env.FLOWS || '').split(',').map(s => s.trim()).filter(Boolean),
  // Optional second account. Flows that need two users skip themselves when
  // it is absent, so the suite still runs for anyone without the secret.
  email2: process.env.QA_EMAIL_2,
  password2: process.env.QA_PASSWORD_2,
};

if (!CFG.email || !CFG.password) {
  console.error('Missing QA_EMAIL / QA_PASSWORD env. See qa/README.md.');
  process.exit(1);
}

// Auto-detect pre-installed Chromium in the managed env.
const launchOpts = { headless: !CFG.headed, slowMo: CFG.slowMo };
if (existsSync('/opt/pw-browsers/chromium')) {
  launchOpts.executablePath = '/opt/pw-browsers/chromium';
}

// 'handlers' and 'schema' run first: they are the cheap, broad sweeps that
// catch whole classes (uncompilable inline handlers, and reads broken by a
// grant or column change), so a failure there explains the rest.
const flowFiles = ['auth', 'schema', 'handlers', 'lists', 'profile', 'gift-page', 'comments', 'social'];
const flows = [];
for (const name of flowFiles) {
  const mod = await import(`./flows/${name}.mjs`);
  flows.push(mod.default);
}
const runList = CFG.only.length ? flows.filter(f => CFG.only.includes(f.name)) : flows;

const events = []; // { flow, step, status, note?, shot? }
function nowMs() { return Date.now(); }

let secondCtx = null;   // browser context for the optional second account
let secondPg = null;

async function main() {
  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await context.newPage();

  // Lazily open and log in a second account, in its own context so the two
  // sessions never share storage. Returns null when the secret is absent, and
  // the flows that need it skip rather than fail.
  async function openSecondAccount(flowLog) {
    if (!CFG.email2 || !CFG.password2) return null;
    if (secondPg) return secondPg;
    secondCtx = await browser.newContext({ viewport: { width: 430, height: 900 } });
    secondPg = await secondCtx.newPage();
    secondPg.on('pageerror', e => events.push({ flow: '(page2)', step: 'JS error', status: 'warn', note: String(e.message || e) }));
    await login(secondPg, CFG.url, CFG.email2, CFG.password2, flowLog);
    return secondPg;
  }
  globalThis.__openSecondAccount = openSecondAccount;
  let activeFlow = null;   // distinct from the report writer's own currentFlow
  page.on('pageerror', e => events.push({ flow: '(page)', step: 'JS error', status: 'warn', note: String(e.message || e) }));
  page.on('console', m => {
    if (m.type() === 'error') events.push({ flow: '(console)', step: 'error', status: 'warn', note: m.text().slice(0, 300) });
  });
  // Capture failing HTTP responses. This used to record the URL and nothing
  // else, which is why a nightly "HTTP 401 — .../analytics_events" sat in the
  // report for ten weeks without anyone being able to act on it. The answer
  // was in the response body all along: the anon analytics allowlist had
  // stopped accepting auth_submit, so every sign-in attempt lost its funnel
  // event. A warning you cannot diagnose is barely better than no warning.
  //
  // So: the method, the flow it happened in, and what the server actually
  // said. Supabase returns a JSON body with a code and a message.
  page.on('response', async r => {
    if (r.status() < 400) return;
    const req = r.request();
    let body = '';
    try {
      // text() can reject for a response whose body was never buffered, or
      // for one the page navigated away from; never let that kill the run.
      body = (await r.text()).replace(/\s+/g, ' ').trim().slice(0, 240);
    } catch (e) { body = '<body unavailable: ' + String(e.message || e).slice(0, 60) + '>'; }
    let sent = '';
    if (req.method() !== 'GET') {
      // Our own writes only: never log a payload to a third party, and never
      // an auth request, which carries the password.
      const url = req.url();
      if (/\/rest\/v1\//.test(url) && !/\/auth\/v1\//.test(url)) {
        try { sent = (req.postData() || '').replace(/\s+/g, ' ').slice(0, 200); } catch (e) {}
      }
    }
    events.push({
      flow: '(network)',
      step: `HTTP ${r.status()} ${req.method()}`,
      status: 'warn',
      note: `${r.url()}${activeFlow ? ` [during ${activeFlow}]` : ''}`
          + (body ? ` — said: ${body}` : '')
          + (sent ? ` — sent: ${sent}` : ''),
    });
  });

  const startedAt = nowMs();
  for (const flow of runList) {
    activeFlow = flow.name;   // so a network warning says where it happened
    const flowStart = nowMs();
    const ctx = makeCtx(page, flow.name);
    events.push({ flow: flow.name, step: '▶ start', status: 'info' });
    try {
      await flow.run({ ...ctx, cfg: CFG, openSecondAccount: (l) => openSecondAccount(l || ctx.log) });
      events.push({ flow: flow.name, step: '✓ done', status: 'pass', note: `${nowMs() - flowStart}ms` });
    } catch (e) {
      const shot = await safeShot(page, `${flow.name}-FAILED`);
      events.push({ flow: flow.name, step: '✗ failed', status: 'fail', note: String(e.message || e), shot });
    }
  }
  const dur = nowMs() - startedAt;
  if (secondCtx) await secondCtx.close().catch(() => {});
  await browser.close();
  writeReport(dur);
  const failures = events.filter(e => e.status === 'fail');
  console.log(`\nQA run ${RUN_ID}: ${events.length} events, ${failures.length} failed. Report: ${REPORT_PATH}`);
  // Print the failures to stdout. Without this the run says only "3 failed"
  // and the reason is locked inside the uploaded artifact, which means
  // downloading a zip to find out what broke.
  if (failures.length) {
    console.log('\n─── failures ───');
    for (const f of failures) console.log(`✗ [${f.flow}] ${f.step}${f.note ? ' — ' + f.note : ''}`);
  }
  // Warnings are where page errors and failing HTTP requests land; they do not
  // fail the run but they are usually the explanation for one that did.
  const warns = events.filter(e => e.status === 'warn');
  if (warns.length) {
    console.log(`\n─── warnings (${warns.length}) ───`);
    for (const w of warns.slice(0, 15)) console.log(`⚠ [${w.flow}] ${w.step}${w.note ? ' — ' + w.note : ''}`);
    if (warns.length > 15) console.log(`  …and ${warns.length - 15} more (see the report)`);
  }
  process.exit(failures.length ? 1 : 0);
}

function makeCtx(page, flowName) {
  return {
    page,
    log(step, note) { events.push({ flow: flowName, step, status: 'info', note }); },
    async shot(name) { return await safeShot(page, `${flowName}-${name}`); },
    async assert(cond, message) {
      if (!cond) throw new Error(`assert failed: ${message}`);
      events.push({ flow: flowName, step: `✓ ${message}`, status: 'pass' });
    },
    async expectText(selector, needle, timeoutMs = 5000) {
      const el = page.locator(selector).first();
      await el.waitFor({ timeout: timeoutMs });
      const txt = (await el.textContent()) || '';
      if (!txt.toLowerCase().includes(String(needle).toLowerCase())) {
        throw new Error(`expected "${needle}" in ${selector}, got "${txt.trim().slice(0, 120)}"`);
      }
      events.push({ flow: flowName, step: `✓ text: "${needle}"`, status: 'pass' });
    },
  };
}

async function safeShot(page, label) {
  try {
    const path = join(SHOT_DIR, `${label}.png`);
    await page.screenshot({ path, fullPage: false });
    return path;
  } catch { return null; }
}

function writeReport(durMs) {
  const rel = p => p ? p.replace(__dirname + '/', '') : '';
  const stats = events.reduce((a, e) => (a[e.status] = (a[e.status] || 0) + 1, a), {});
  let md = `# Tenner QA Report — ${RUN_ID}\n\n`;
  md += `**Target:** ${CFG.url}\n\n`;
  md += `**Duration:** ${(durMs / 1000).toFixed(1)}s\n\n`;
  md += `**Summary:** ${stats.pass || 0} pass · ${stats.fail || 0} fail · ${stats.warn || 0} warn · ${stats.info || 0} info\n\n`;
  md += `## Timeline\n\n`;
  let currentFlow = '';
  for (const e of events) {
    if (e.flow !== currentFlow) { md += `\n### ${e.flow}\n\n`; currentFlow = e.flow; }
    const icon = { pass: '✅', fail: '❌', warn: '⚠️', info: '·' }[e.status] || '·';
    md += `- ${icon} **${e.step}**${e.note ? ` — ${e.note}` : ''}`;
    if (e.shot) md += ` — [screenshot](${rel(e.shot)})`;
    md += `\n`;
  }
  writeFileSync(REPORT_PATH, md);
}

main().catch(e => { console.error(e); process.exit(2); });
